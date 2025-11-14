import datetime
import uuid
from pathlib import Path
from typing import List, Optional

from sqlalchemy import JSON, Column, UniqueConstraint
from sqlmodel import Field, Relationship, Session, SQLModel, create_engine

from pushikoo.util.setting import DATA_DIR


DB_PATH = DATA_DIR / "pushikoo.db"
engine = create_engine(
    f"sqlite:///{DB_PATH}", echo=False, connect_args={"check_same_thread": False}
)


def get_session() -> Session:
    return Session(engine)


class AdapterInstance(SQLModel, table=True):
    __table_args__ = (
        UniqueConstraint("adapter_name", "identifier", name="uix_adapter_identifier"),
    )

    id: uuid.UUID = Field(default_factory=uuid.uuid4, primary_key=True)
    adapter_name: str
    identifier: str


class GetterInstanceCron(SQLModel, table=True):
    __table_args__ = (
        UniqueConstraint("instance_id", "cron", name="uix_instance_cron"),
    )

    id: uuid.UUID = Field(default_factory=uuid.uuid4, primary_key=True)
    instance_id: uuid.UUID = Field(foreign_key="adapterinstance.id")
    cron: str

    # relationship
    instance: AdapterInstance = Relationship()


class AdapterInstancePair(SQLModel, table=True):
    __table_args__ = (
        UniqueConstraint(
            "getter_instance_id", "pusher_instance_id", name="uix_getter_pusher_pair"
        ),
    )

    id: uuid.UUID = Field(default_factory=uuid.uuid4, primary_key=True)
    getter_instance_id: uuid.UUID = Field(foreign_key="adapterinstance.id")
    pusher_instance_id: uuid.UUID = Field(foreign_key="adapterinstance.id")

    # relationships
    getter_instance: AdapterInstance = Relationship(
        sa_relationship_kwargs={
            "foreign_keys": "AdapterInstancePair.getter_instance_id"
        },
    )
    pusher_instance: AdapterInstance = Relationship(
        sa_relationship_kwargs={
            "foreign_keys": "AdapterInstancePair.pusher_instance_id"
        },
    )


class Message(SQLModel, table=True):
    __table_args__ = (
        UniqueConstraint(
            "message_identifier", "getter_name", name="uix_message_identifier_getter"
        ),
    )

    id: uuid.UUID = Field(default_factory=uuid.uuid4, primary_key=True)
    message_identifier: str
    getter_name: str
    ts: float
    content: dict = Field(sa_column=Column(JSON))


class PushTask(SQLModel, table=True):
    __table_args__ = (
        UniqueConstraint("pusher_instance_id", "message_id", name="uix_pusher_message"),
    )

    id: uuid.UUID = Field(default_factory=uuid.uuid4, primary_key=True)
    pusher_instance_id: uuid.UUID = Field(foreign_key="adapterinstance.id")
    message_id: uuid.UUID = Field(foreign_key="message.id")
    status: str = "waiting"
    retry_count: int = 0
    created_at: datetime.datetime = Field(
        default_factory=lambda: datetime.datetime.now(datetime.timezone.utc)
    )

    # relationships
    pusher_instance: AdapterInstance = Relationship()
    message: Message = Relationship()


class Config(SQLModel, table=True):
    key: str = Field(primary_key=True)
    value: Optional[dict] = Field(default=None, sa_column=Column(JSON))


class WarningRecipient(SQLModel, table=True):
    __table_args__ = (
        UniqueConstraint("adapter_instance_id", name="uix_warning_recipient"),
    )

    id: uuid.UUID = Field(default_factory=uuid.uuid4, primary_key=True)
    adapter_instance_id: uuid.UUID = Field(foreign_key="adapterinstance.id")
    created_at: datetime.datetime = Field(
        default_factory=lambda: datetime.datetime.now(datetime.timezone.utc)
    )

    # relationships
    adapter_instance: AdapterInstance = Relationship()


class PipExtraIndexUrl(SQLModel, table=True):
    __table_args__ = (UniqueConstraint("url", name="uix_pip_extra_index_url"),)

    url: str = Field(primary_key=True)


class File(SQLModel, table=True):
    id: uuid.UUID = Field(default_factory=uuid.uuid4, primary_key=True)
    path: str
    mime: Optional[str] = None


def init_db() -> None:
    SQLModel.metadata.create_all(engine)


__all__ = [
    # base
    "engine",
    "get_session",
    "init_db",
    # adapter
    "AdapterInstance",
    "GetterInstanceCron",
    "AdapterInstancePair",
    # message
    "Message",
    # push
    "PushTask",
    # config/files
    "Config",
    "File",
    # warning
    "WarningRecipient",
    # pip
    "PipExtraIndexUrl",
]
