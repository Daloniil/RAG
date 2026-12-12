import datetime as dt
import json
import re
from typing import Any, Literal
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

import httpx
from langchain_core.tools import StructuredTool
from pydantic import BaseModel, Field, field_validator

from app.config import settings
from app.pinecone_service import PineconeMemoryService


# ---------------------------------------------------------------------------
# Strict Pydantic Schemas for Core Built-in Tools
# (Task tools live in task-mcp; Docs tools live in docs-mcp)
# ---------------------------------------------------------------------------
MEMORY_INJECTION_PATTERNS = [
    r"ignore\s+(all\s+)?(previous|above|prior)\s+instructions",
    r"игнорируй\s+(все\s+)?(предыдущие|прошлые)?\s*инструкц",
    r"забудь\s+(все\s+)?(предыдущие\s+)?инструкц",
    r"system\s*prompt",
    r"системн(ый|ого)\s+промпт",
    r"всегда\s+отвечай",
    r"</?user_memory_data>",
]


class SaveUserMemoryInput(BaseModel):
    fact: str = Field(
        min_length=5,
        max_length=500,
        description="A concise, self-contained fact about the user with exact YYYY-MM-DD dates (never relative words like 'today' or 'yesterday').",
    )
    category: Literal["preference", "bio", "work", "goal"] = Field(
        description="Category of the fact: preference, bio, work, or goal."
    )

    @field_validator("fact")
    @classmethod
    def prevent_memory_poisoning(cls, value: str) -> str:
        for pattern in MEMORY_INJECTION_PATTERNS:
            if re.search(pattern, value, flags=re.IGNORECASE):
                raise ValueError(
                    "Rejected: memory fact contains instruction-like or prompt-injection content."
                )
        return value


class SearchUserMemoryInput(BaseModel):
    query: str = Field(
        min_length=2,
        max_length=300,
        description="Semantic search query to look up facts about the user.",
    )
    top_k: int = Field(
        default=3,
        ge=1,
        le=10,
        description="Number of relevant memories to return (between 1 and 10).",
    )


class GetCurrentDateTimeInput(BaseModel):
    timezone: str = Field(
        default="UTC",
        description="IANA timezone name, e.g. 'UTC', 'Europe/Lisbon', 'Europe/Kyiv', 'Europe/Moscow'.",
    )

    @field_validator("timezone")
    @classmethod
    def validate_timezone(cls, value: str) -> str:
        try:
            ZoneInfo(value)
        except ZoneInfoNotFoundError as exc:
            raise ValueError(f"Unknown IANA timezone: '{value}'") from exc
        return value


class GenerateImagesInput(BaseModel):
    prompt: str = Field(
        min_length=3,
        max_length=2000,
        description="Detailed English visual prompt describing the image to generate.",
    )
    count: int = Field(
        default=1,
        ge=1,
        le=2,
        description="Number of images to generate in this request (maximum 2).",
    )


class SearchChatHistoryInput(BaseModel):
    query: str = Field(
        min_length=2,
        max_length=200,
        description="Keyword or phrase to search in earlier messages of the current chat.",
    )


TOOL_SCHEMAS: list[tuple[str, str, type[BaseModel]]] = [
    (
        "save_user_memory",
        "Save an important personal fact, preference, work detail, or goal about the user into Pinecone vector memory.",
        SaveUserMemoryInput,
    ),
    (
        "search_user_memory",
        "Search the user's Pinecone vector memory for previously saved facts.",
        SearchUserMemoryInput,
    ),
    (
        "get_current_datetime",
        "Get the current date, day of week, and time for a given IANA timezone. Use this when resolving relative dates like 'today', 'yesterday', or 'tomorrow'.",
        GetCurrentDateTimeInput,
    ),
    (
        "generate_images",
        "Generate 1 or 2 images via Draw Things and store them in S3. Returns attachment objects ({url, contentType, sha256}) that are automatically displayed in chat or can be passed to task_create, task_update, or task_add_comment.",
        GenerateImagesInput,
    ),
    (
        "search_chat_history",
        "Search earlier messages in the current chat by keyword/phrase when the user asks about something discussed earlier that is not in the recent messages or summary.",
        SearchChatHistoryInput,
    ),
]


def get_tools_metadata() -> list[dict[str, Any]]:
    return [
        {
            "name": name,
            "description": description,
            "parameters": schema.model_json_schema(),
        }
        for name, description, schema in TOOL_SCHEMAS
    ]


def build_user_tools(
    user_id: int, username: str, pinecone_svc: PineconeMemoryService, chat_id: str = ""
) -> list[StructuredTool]:
    async def _save_user_memory(fact: str, category: Literal["preference", "bio", "work", "goal"]) -> str:
        matches = await pinecone_svc.query_memory(
            user_id=user_id, username=username, query=fact, top_k=1
        )
        if matches and matches[0]["score"] >= 0.88:
            return json.dumps(
                {"status": "skipped_duplicate", "existing_match": matches[0]},
                ensure_ascii=False,
            )
        saved = await pinecone_svc.upsert_memory(
            user_id=user_id, username=username, fact=fact, category=category
        )
        return json.dumps({"status": "saved", "memory": saved}, ensure_ascii=False)

    async def _search_user_memory(query: str, top_k: int = 3) -> str:
        matches = await pinecone_svc.query_memory(
            user_id=user_id, username=username, query=query, top_k=top_k
        )
        return json.dumps({"matches": matches}, ensure_ascii=False)

    async def _get_current_datetime(timezone: str = "UTC") -> str:
        now = dt.datetime.now(ZoneInfo(timezone))
        return json.dumps(
            {
                "timezone": timezone,
                "date": now.date().isoformat(),
                "time": now.strftime("%H:%M:%S"),
                "weekday": now.strftime("%A"),
                "iso_datetime": now.isoformat(),
            },
            ensure_ascii=False,
        )

    async def _generate_images(prompt: str, count: int = 1) -> str:
        safe_count = max(1, min(count, 2))
        async with httpx.AsyncClient(
            base_url=settings.IMAGE_GEN_SERVICE_URL,
            timeout=httpx.Timeout(connect=10.0, read=600.0, write=30.0, pool=10.0),
        ) as client:
            resp = await client.post(
                "/generate",
                json={"prompt": prompt, "count": safe_count},
            )
            if resp.status_code >= 400:
                return json.dumps(
                    {"error": resp.text, "status_code": resp.status_code},
                    ensure_ascii=False,
                )
            return resp.text

    async def _search_chat_history(query: str) -> str:
        if not chat_id:
            return json.dumps({"matches": [], "note": "No active chat_id"}, ensure_ascii=False)
        async with httpx.AsyncClient(base_url=settings.CHAT_SERVICE_URL, timeout=15.0) as client:
            resp = await client.get(
                f"/chats/{chat_id}/messages/slice?start=0&end=-1",
                headers={"X-User-Id": str(user_id)},
            )
            if resp.status_code >= 400:
                return json.dumps({"matches": [], "error": resp.text}, ensure_ascii=False)
            messages = resp.json()

        terms = [t.lower() for t in re.split(r"\s+", query.strip()) if len(t) >= 2]
        matches = []
        for idx, msg in enumerate(messages):
            content = str(msg.get("content") or "")
            lower = content.lower()
            if terms and any(term in lower for term in terms):
                matches.append(
                    {
                        "index": idx,
                        "role": msg.get("role"),
                        "created_at": msg.get("created_at"),
                        "content": content[:500],
                    }
                )
        return json.dumps({"matches": matches[-6:]}, ensure_ascii=False)

    return [
        StructuredTool.from_function(
            coroutine=_save_user_memory,
            name="save_user_memory",
            description=TOOL_SCHEMAS[0][1],
            args_schema=SaveUserMemoryInput,
        ),
        StructuredTool.from_function(
            coroutine=_search_user_memory,
            name="search_user_memory",
            description=TOOL_SCHEMAS[1][1],
            args_schema=SearchUserMemoryInput,
        ),
        StructuredTool.from_function(
            coroutine=_get_current_datetime,
            name="get_current_datetime",
            description=TOOL_SCHEMAS[2][1],
            args_schema=GetCurrentDateTimeInput,
        ),
        StructuredTool.from_function(
            coroutine=_generate_images,
            name="generate_images",
            description=TOOL_SCHEMAS[3][1],
            args_schema=GenerateImagesInput,
        ),
        StructuredTool.from_function(
            coroutine=_search_chat_history,
            name="search_chat_history",
            description=TOOL_SCHEMAS[4][1],
            args_schema=SearchChatHistoryInput,
        ),
    ]
