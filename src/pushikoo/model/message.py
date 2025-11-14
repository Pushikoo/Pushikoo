from pushikoo_interface import Struct
from pydantic import BaseModel


class MessageCreate(BaseModel):
    message_identifier: str
    getter_name: str
    ts: float
    content: Struct


class MessageUpdate(BaseModel):
    message_identifier: str | None = None
    getter_name: str | None = None
    ts: float | None = None
    content: Struct | None = None


class MessageListFilter(BaseModel):
    message_identifier: str | None = None
    getter_name: str | None = None
    ts: float | None = None
    content: Struct | None = None
    ts_from: float | None = None
    ts_to: float | None = None
    limit: int | None = None
    offset: int | None = None
    newest_first: bool = True


class Message(BaseModel):
    message_identifier: str
    getter_name: str
    ts: float
    content: Struct
