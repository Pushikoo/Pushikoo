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


class Pushed(BaseModel):
    result: Literal["ok"]


Gone = sdk.Gone
FetchError = sdk.FetchError
Dropped = sdk.Dropped
Error = sdk.Error
Ids = sdk.Ids
ProcessResponse = Processed | Dropped
