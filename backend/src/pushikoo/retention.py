"""Images of old messages expire. The messages themselves stay readable and sendable."""

from collections import defaultdict
from datetime import timedelta

from markdown_it.token import Token
from pushikoo_sdk import markdown as md
from sqlalchemy import delete, select

from .models import File, FileBlob, FileRef, Message
from .normalization import format_once

IMAGE_RETENTION = timedelta(days=365)


def drop_images(body, expired):
    """Put words in place of the expired images and unlink links to them."""
    urls = {f"pushikoo://files/{key}" for key in expired}

    def prune(children):
        kept, links = [], []
        for child in children:
            if child.type == "image" and child.attrs["src"] in urls:
                child = Token("text", "", 0, content="（图片已过期）")
            elif child.type == "link_open":
                links.append(child.attrs["href"] in urls)
                if links[-1]:
                    continue
            elif child.type == "link_close" and links.pop():
                continue
            if child.children:
                child.children = prune(child.children)
            kept.append(child)
        return kept

    env = {}
    tokens = md.parser().parse(body, env)
    for token in tokens:
        if token.children:
            token.children = prune(token.children)
    return format_once(md.serialize(tokens, env))


async def expire_images(state, now):
    # Age is that of the message, so an old image sent again lives on with the new message.
    async with state.sessions.begin() as db:
        rows = list(
            await db.execute(
                select(FileRef.id, FileRef.file_id, Message)
                .join(Message, FileRef.message_id == Message.id)
                .join(File, FileRef.file_id == File.id)
                .join(FileBlob)
                .where(
                    Message.created_at < now - IMAGE_RETENTION,
                    FileBlob.width.is_not(None),
                )
                .order_by(Message.id)
                .limit(1000)
                .with_for_update(of=Message)
            )
        )
        expired = defaultdict(set)
        for _, file_id, message in rows:
            expired[message].add(file_id)
        for message, ids in expired.items():
            message.body = drop_images(message.body, ids)
        await db.execute(delete(FileRef).where(FileRef.id.in_([row.id for row in rows])))
