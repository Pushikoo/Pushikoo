"""Host normalization (protocol/markdown.md §4): downloads, storage and reference checks."""

import asyncio
import logging
from urllib.parse import urlsplit
from uuid import UUID

from pushikoo_sdk import markdown as md
from sqlalchemy import select

from .downloads import DownloadFailure, fetch_image
from .files import store
from .models import File, FileBlob
from .normalization import format_once

log = logging.getLogger(__name__)


def file_ids(body):
    tokens = md.parser(inspect=True).parse(body)
    candidates = {
        t.attrs.get("src", t.attrs.get("href", "")).split("/")[-1]
        for t in md.walk(tokens)
        if t.type in ("link_open", "image")
    }
    return md.references(tokens, candidates, normalized=True)


def image_warning(failures):
    """Readable summary for a notice. Hosts only: image URLs can carry signatures."""
    reasons = list(dict.fromkeys(failures))
    more = " 等" if len(reasons) > 3 else ""
    return f"{len(failures)} 张图片下载失败，已改为链接：{'；'.join(reasons[:3])}{more}"


async def normalize(state, policy, call_id, payload, input_ids, strict):
    tokens = md.parser(inspect=True).parse(payload["body"])
    async with state.sessions() as db:
        allowed = input_ids | {
            str(i) for i in await db.scalars(select(File.id).where(File.call_id == call_id))
        }
        md.references(tokens, allowed)
        images = [t.attrs["src"] for t in md.walk(tokens) if t.type == "image"]
        local = {UUID(url.rsplit("/", 1)[1]) for url in images if url.startswith("pushikoo://")}
        if (
            local
            and set(
                await db.scalars(
                    select(File.id)
                    .join(FileBlob)
                    .where(File.id.in_(local), FileBlob.width.is_not(None))
                )
            )
            != local
        ):
            raise ValueError("Attachment used as image")
    results, failures = {}, []
    for url in images:
        if url in results or url.startswith("pushikoo://"):
            continue
        try:
            for attempt in range(3):
                try:
                    data = await fetch_image(url, policy, state.settings)
                    try:
                        key = await store(
                            state, call_id, urlsplit(url).path, "image/unknown", data, image=True
                        )
                    except ValueError as exc:
                        raise DownloadFailure("不是有效图片") from exc
                    break
                except DownloadFailure as exc:
                    if not exc.transient or attempt == 2:
                        raise
                    await asyncio.sleep(attempt + 1)
            results[url] = key
            allowed.add(key)
        except DownloadFailure as exc:
            reason = f"{urlsplit(url).hostname} {exc}"
            log.warning("Image unavailable call_id=%s: %s", call_id, reason)
            if strict:
                raise DownloadFailure(reason, transient=exc.transient) from exc
            results[url] = None
            failures.append(reason)
    body = await asyncio.to_thread(
        format_once,
        payload["body"],
        allowed=allowed,
        download=results.__getitem__,
        strict=strict,
    )
    refs = md.references(md.parser(inspect=True).parse(body), allowed, normalized=True)
    return {**payload, "body": body}, refs, failures
