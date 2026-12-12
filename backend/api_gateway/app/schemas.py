from datetime import datetime
from typing import Any, Literal
from pydantic import BaseModel, EmailStr, Field


class RegisterRequest(BaseModel):
    username: str = Field(min_length=2, max_length=64, pattern=r"^[a-zA-Z0-9_-]+$")
    email: EmailStr
    password: str = Field(min_length=6, max_length=128)


class LoginRequest(BaseModel):
    email: EmailStr
    password: str = Field(min_length=1, max_length=128)


class UserOut(BaseModel):
    id: int
    username: str
    email: str
    avatar_url: str | None = None
    position: str | None = None
    department: str | None = None
    bio: str | None = None
    created_at: datetime

    model_config = {"from_attributes": True}


class UpdateProfileRequest(BaseModel):
    username: str | None = Field(default=None, min_length=2, max_length=64, pattern=r"^[a-zA-Z0-9_-]+$")
    avatar_url: str | None = Field(default=None, max_length=300000)
    position: str | None = Field(default=None, max_length=120)
    department: str | None = Field(default=None, max_length=120)
    bio: str | None = Field(default=None, max_length=1000)


class UploadAvatarRequest(BaseModel):
    data_url: str = Field(min_length=20, max_length=3000000)


class TokenResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"
    user: UserOut


class CreateChatRequest(BaseModel):
    title: str = Field(default="Новый чат", min_length=1, max_length=100)
    type: Literal["normal", "ephemeral"] = "normal"


class ChatSessionOut(BaseModel):
    id: str
    title: str
    type: str = "normal"
    created_at: str
    updated_at: str


class AttachmentItem(BaseModel):
    url: str = Field(min_length=1, max_length=500)
    contentType: str = Field(min_length=1, max_length=64)
    sha256: str = Field(min_length=64, max_length=64)


class ChatRequest(BaseModel):
    message: str = Field(default="", max_length=4000)
    attachments: list[AttachmentItem] = Field(default_factory=list, max_length=10)
    reply_to_id: str | None = None


class EditMessageRequest(BaseModel):
    content: str = Field(min_length=1, max_length=4000)


class ReactionRequest(BaseModel):
    emoji: str = Field(min_length=1, max_length=16)


class ReplyPreviewOut(BaseModel):
    id: str
    role: str
    content: str


class ChatMessageOut(BaseModel):
    id: str
    chat_id: str
    role: str
    content: str
    attachments: list[AttachmentItem] = Field(default_factory=list)
    trace_json: list[dict[str, Any]] | None = None
    created_at: str
    edited_at: str | None = None
    reply_to: ReplyPreviewOut | None = None
    reactions: dict[str, list[int]] = Field(default_factory=dict)


class PaginatedMessagesOut(BaseModel):
    messages: list[ChatMessageOut]
    has_more: bool
    next_cursor: str | None = None
    total: int


class ChatResponse(BaseModel):
    chat: ChatSessionOut
    user_message: ChatMessageOut
    assistant_message: ChatMessageOut
    profile_updated: bool = False
    trace: list[dict[str, Any]]


class TaskOut(BaseModel):
    id: int
    title: str
    priority: str
    due_date: str
    status: str
    created_at: datetime

    model_config = {"from_attributes": True}
