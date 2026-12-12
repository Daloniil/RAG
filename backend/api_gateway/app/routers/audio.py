import base64

import httpx
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from app.auth import get_current_user
from app.clients import service_clients
from app.database import User

router = APIRouter(prefix="/api/audio", tags=["audio"])


class TranscribeRequest(BaseModel):
    audio_base64: str = Field(..., min_length=8)
    content_type: str = Field(default="audio/webm", max_length=64)
    language: str | None = Field(default="ru", max_length=10)


@router.post("/transcriptions")
async def transcribe_audio(
    body: TranscribeRequest,
    _: User = Depends(get_current_user),
) -> dict[str, str]:
    if service_clients.whisper is None:
        raise HTTPException(status_code=503, detail="Whisper client not initialized")

    raw_b64 = body.audio_base64.split(",", 1)[-1].strip()
    try:
        audio_bytes = base64.b64decode(raw_b64, validate=True)
    except Exception as exc:
        raise HTTPException(status_code=400, detail="Invalid base64 audio payload") from exc

    if len(audio_bytes) > 20 * 1024 * 1024:
        raise HTTPException(status_code=400, detail="Audio file must be under 20MB")

    ctype = body.content_type.lower()
    if "wav" in ctype:
        ext = "wav"
    elif "ogg" in ctype:
        ext = "ogg"
    elif "mp4" in ctype or "m4a" in ctype:
        ext = "mp4"
    else:
        ext = "webm"
    form_data = {"language": body.language} if body.language else {}

    try:
        resp = await service_clients.whisper.post(
            "/v1/audio/transcriptions",
            files={"file": (f"voice.{ext}", audio_bytes, body.content_type)},
            data=form_data,
        )
    except httpx.HTTPError as exc:
        raise HTTPException(status_code=502, detail=f"Whisper service unavailable: {exc}") from exc

    if resp.status_code >= 400:
        raise HTTPException(status_code=resp.status_code, detail=resp.text)

    data = resp.json()
    return {"text": str(data.get("text", "")).strip()}
