from typing import Any

import httpx
from fastapi import HTTPException

from app.config import settings


class ServiceClients:
    """Manages persistent async HTTP clients and unified error forwarding to downstream microservices."""

    def __init__(self) -> None:
        self.chat: httpx.AsyncClient | None = None
        self.task: httpx.AsyncClient | None = None
        self.profile: httpx.AsyncClient | None = None
        self.dm: httpx.AsyncClient | None = None
        self.auth: httpx.AsyncClient | None = None
        self.whisper: httpx.AsyncClient | None = None

    async def startup(self) -> None:
        limits = httpx.Limits(max_connections=500, max_keepalive_connections=200)
        self.chat = httpx.AsyncClient(base_url=settings.CHAT_SERVICE_URL, timeout=15.0, limits=limits)
        self.task = httpx.AsyncClient(base_url=settings.TASK_SERVICE_URL, timeout=15.0, limits=limits)
        self.profile = httpx.AsyncClient(base_url=settings.PROFILE_SERVICE_URL, timeout=15.0, limits=limits)
        self.dm = httpx.AsyncClient(base_url=settings.DM_SERVICE_URL, timeout=15.0, limits=limits)
        self.auth = httpx.AsyncClient(base_url=settings.AUTH_SERVICE_URL, timeout=15.0, limits=limits)
        self.whisper = httpx.AsyncClient(
            base_url=settings.WHISPER_URL,
            timeout=120.0,
            limits=httpx.Limits(max_connections=50, max_keepalive_connections=20),
        )

    async def shutdown(self) -> None:
        for client in (self.chat, self.task, self.profile, self.dm, self.auth, self.whisper):
            if client is not None:
                await client.aclose()

    async def request(
        self,
        client: httpx.AsyncClient | None,
        method: str,
        path: str,
        *,
        headers: dict[str, str] | None = None,
        json_body: dict[str, Any] | None = None,
        timeout: float | None = None,
    ) -> Any:
        if client is None:
            raise HTTPException(status_code=503, detail="Downstream service client not initialized")

        kwargs: dict[str, Any] = {"method": method, "url": path, "headers": headers, "json": json_body}
        if timeout is not None:
            kwargs["timeout"] = timeout

        try:
            resp = await client.request(**kwargs)
        except httpx.HTTPError as exc:
            raise HTTPException(status_code=502, detail=f"Downstream service unavailable: {exc}") from exc

        if resp.status_code >= 400:
            detail: Any = resp.reason_phrase
            if resp.text:
                try:
                    detail = resp.json().get("message", resp.text)
                except Exception:
                    detail = resp.text
            raise HTTPException(status_code=resp.status_code, detail=detail)
        return resp.json()

    async def ping(self, client: httpx.AsyncClient | None) -> bool:
        if client is None:
            return False
        try:
            resp = await client.get("/health", timeout=3.0)
            return resp.status_code == 200
        except Exception:
            return False


service_clients = ServiceClients()
