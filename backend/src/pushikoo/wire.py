"""Protocol models not yet available in the released SDK 0.2 models."""

from typing import Annotated, Literal

from pushikoo_sdk import models as sdk
from pydantic import BaseModel, Field


class Message(sdk.Message):
    details: list[str] = Field(default_factory=list)


class Fetched(sdk.Fetched):
    message: Message


class FetchResponse(BaseModel):
    results: Annotated[list[Fetched | sdk.Gone | sdk.FetchError], Field(min_length=1)]


class Processed(sdk.Processed):
    message: Message


class PreviewText(BaseModel):
    type: Literal["text"]
    text: str


class PreviewImage(BaseModel):
    type: Literal["image"]
    uri: Annotated[
        sdk.URI,
        Field(
            pattern=r"^(?:https?://[^/?#\s]+[^\s]*|pushikoo://files/[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})$"
        ),
    ]
    alt: str = ""


class Pushed(BaseModel):
    result: Literal["ok"]
    preview: list[PreviewText | PreviewImage]


Gone = sdk.Gone
FetchError = sdk.FetchError
Dropped = sdk.Dropped
Error = sdk.Error
Ids = sdk.Ids
ProcessResponse = Processed | Dropped
