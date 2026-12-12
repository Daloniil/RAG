import logging
from typing import Any

import httpx
from fastapi import FastAPI, HTTPException
from pydantic import BaseModel, Field

from app.config import settings
from app.draw_things import check_draw_things_reachable, generate_via_draw_things
from shared.logging_config import setup_logging

logger = setup_logging("image_gen_service")

app = FastAPI(title="AI Rag Image Generation Service", version="0.1.0")


class GenerateRequest(BaseModel):
    prompt: str = Field(..., min_length=3, max_length=2000)
    count: int = Field(default=1, ge=1)
    negative_prompt: str | None = Field(default=None, max_length=1000)
    width: int | None = Field(default=None, ge=256, le=2048)
    height: int | None = Field(default=None, ge=256, le=2048)


@app.get("/health")
async def health() -> dict[str, str]:
    dt_ok = await check_draw_things_reachable()
    return {
        "status": "ok",
        "service": "image-gen-service",
        "draw_things": "connected" if dt_ok else "unreachable",
    }


@app.post("/generate")
async def generate_images(body: GenerateRequest) -> dict[str, Any]:
    if body.count > settings.MAX_IMAGES_PER_REQUEST:
        logger.warning("Rejected image generation request: count=%d exceeds max=%d", body.count, settings.MAX_IMAGES_PER_REQUEST)
        raise HTTPException(
            status_code=400,
            detail=f"Maximum {settings.MAX_IMAGES_PER_REQUEST} images can be generated per request",
        )
    logger.info("Generating %d image(s) via Draw Things", body.count)

    results: list[dict[str, Any]] = []
    async with httpx.AsyncClient(base_url=settings.PROFILE_SERVICE_URL, timeout=30.0) as profile_client:
        for i in range(body.count):
            try:
                data_url = await generate_via_draw_things(
                    prompt=body.prompt.strip(),
                    negative_prompt=body.negative_prompt,
                    width=body.width,
                    height=body.height,
                )
            except RuntimeError as exc:
                logger.error("Image generation #%d failed: %s", i + 1, exc)
                raise HTTPException(status_code=502, detail=str(exc)) from exc

            upload_resp = await profile_client.post("/media/upload", json={"data_url": data_url})
            if upload_resp.status_code >= 400:
                raise HTTPException(
                    status_code=502,
                    detail=f"Failed to store generated image in S3: {upload_resp.text}",
                )
            media = upload_resp.json()
            results.append(
                {
                    "url": media["url"],
                    "contentType": media["contentType"],
                    "sha256": media["sha256"],
                }
            )

    return {"images": results}
