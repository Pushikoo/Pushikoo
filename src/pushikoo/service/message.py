from datetime import datetime
from sqlmodel import select
from sqlalchemy import delete
from pushikoo_interface import Detail, Struct, StructImage, StructText
from loguru import logger

from pushikoo.db import Message as MessageDB, get_session
from pushikoo.model.message import (
    Message,
    MessageCreate,
    MessageListFilter,
    MessageOrder,
    MessageUpdate,
)


class MessageService:
    @staticmethod
    def create(message_create: MessageCreate) -> Message:
        with get_session() as session:
            content = (
                message_create.content.model_dump()
                if hasattr(message_create.content, "model_dump")
                else message_create.content
            )
            session.add(
                MessageDB(
                    message_identifier=message_create.message_identifier,
                    getter_name=message_create.getter_name,
                    ts=message_create.ts,
                    content=content,
                )
            )
            session.commit()
        logger.info(
            f"Created message: {message_create.message_identifier} from {message_create.getter_name}"
        )
        return Message(
            message_identifier=message_create.message_identifier,
            getter_name=message_create.getter_name,
            ts=message_create.ts,
            content=message_create.content,
        )

    @staticmethod
    def list(filter: MessageListFilter) -> list[Message]:
        with get_session() as session:
            q = select(MessageDB)
            if filter:
                if filter.getter_name is not None:
                    q = q.where(MessageDB.getter_name == filter.getter_name)
                if filter.message_identifier is not None:
                    q = q.where(
                        MessageDB.message_identifier == filter.message_identifier
                    )
                if filter.ts_from is not None:
                    q = q.where(MessageDB.ts >= filter.ts_from)
                if filter.ts_to is not None:
                    q = q.where(MessageDB.ts <= filter.ts_to)
                if filter.order == MessageOrder.TS_ASC:
                    q = q.order_by(MessageDB.ts.asc())
                elif filter.order == MessageOrder.TS_DESC:
                    q = q.order_by(MessageDB.ts.desc())
                elif filter.order == MessageOrder.IDENTIFIER_ASC:
                    q = q.order_by(MessageDB.message_identifier.asc())
                elif filter.order == MessageOrder.IDENTIFIER_DESC:
                    q = q.order_by(MessageDB.message_identifier.desc())
                elif filter.order == MessageOrder.GETTER_NAME_ASC:
                    q = q.order_by(MessageDB.getter_name.asc(), MessageDB.ts.desc())
                elif filter.order == MessageOrder.GETTER_NAME_DESC:
                    q = q.order_by(MessageDB.getter_name.desc(), MessageDB.ts.desc())
                else:
                    q = q.order_by(MessageDB.ts.desc())
                if filter.offset is not None:
                    q = q.offset(filter.offset)
                if filter.limit is not None:
                    q = q.limit(filter.limit)

            rows = session.exec(q).all()
            return [
                Message(
                    message_identifier=m.message_identifier,
                    getter_name=m.getter_name,
                    ts=m.ts,
                    content=(
                        m.content
                        if isinstance(m.content, Struct)
                        else Struct(m.content)
                    ),
                )
                for m in rows
            ]

    @staticmethod
    def exists(getter_name: str, message_identifier: str) -> bool:
        with get_session() as session:
            q = (
                select(MessageDB.id)
                .where(
                    (MessageDB.message_identifier == message_identifier)
                    & (MessageDB.getter_name == getter_name)
                )
                .limit(1)
            )
            return session.exec(q).first() is not None

    @staticmethod
    def get(message_identifier: str, getter_name: str) -> Message:
        with get_session() as session:
            m = session.exec(
                select(MessageDB).where(
                    (MessageDB.message_identifier == message_identifier)
                    & (MessageDB.getter_name == getter_name)
                )
            ).one()
        return Message(
            message_identifier=m.message_identifier,
            getter_name=m.getter_name,
            ts=m.ts,
            content=(m.content if isinstance(m.content, Struct) else Struct(m.content)),
        )

    @staticmethod
    def delete(message_identifier: str, getter_name: str) -> None:
        with get_session() as session:
            message_record = session.exec(
                select(MessageDB).where(
                    (MessageDB.message_identifier == message_identifier)
                    & (MessageDB.getter_name == getter_name)
                )
            ).first()
            
            if not message_record:
                raise ValueError("Not found")
            
            session.delete(message_record)
            session.commit()
        logger.info(f"Deleted message: {message_identifier} from {getter_name}")

    @staticmethod
    def update(
        message_identifier: str, getter_name: str, message_update: MessageUpdate
    ) -> None:
        update_data = {}
        if message_update.message_identifier is not None:
            update_data["message_identifier"] = message_update.message_identifier
        if message_update.getter_name is not None:
            update_data["getter_name"] = message_update.getter_name
        if message_update.ts is not None:
            update_data["ts"] = message_update.ts
        if message_update.content is not None:
            update_data["content"] = (
                message_update.content.model_dump()
                if hasattr(message_update.content, "model_dump")
                else message_update.content
            )

        if update_data:
            with get_session() as session:
                obj = session.exec(
                    select(MessageDB).where(
                        (MessageDB.message_identifier == message_identifier)
                        & (MessageDB.getter_name == getter_name)
                    )
                ).one()
                for k, v in update_data.items():
                    setattr(obj, k, v)
                session.add(obj)
                session.commit()
            logger.info(f"Updated message: {message_identifier} from {getter_name}")

    class Template:
        @staticmethod
        def v1(detail: Detail) -> Struct:
            """
            This is the title.

            Content line 1.
            Content line 2.
            Content line n.

            Author · Time · detail_1 · ... · detail_n
            url_1
            ...
            url_n
            """

            detail_line = "\n"
            time_ = datetime.fromtimestamp(detail.ts).strftime("%H:%M")

            detail_line_first_line_component = [
                c for c in [detail.author_name, time_, *detail.detail] if c
            ]
            detail_line += " · ".join(detail_line_first_line_component)
            if detail.url:
                detail_line += "\n" + "\n".join(detail.url)

            result = Struct()
            title = detail.title
            content = detail.content
            if isinstance(content, Struct):
                if title:
                    result.append(StructText(text=f"{title}\n\n"))
                result.extend(content)
            elif isinstance(content, str):
                if title:
                    title = title + "\n\n"
                if not content.endswith("\n"):
                    content += "\n"
                result.append(StructText(text=f"{title}{content}"))

            for img in detail.image:
                if isinstance(img, str):
                    result.append(StructImage(source=img))
                else:
                    result.append(StructImage(**img))
            result.append(StructText(text=detail_line))
            return result
