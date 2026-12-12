import json
import logging
from typing import Any

import httpx

logger = logging.getLogger("mcp.http_client")


class ServiceHttpClient:
    """Reusable persistent async HTTP client for MCP tool calls to backend microservices."""

    def __init__(self, base_url: str, timeout: float = 15.0) -> None:
        self.base_url = base_url
        self.timeout = timeout
        self._client: httpx.AsyncClient | None = None

    def _get_client(self) -> httpx.AsyncClient:
        if self._client is None or self._client.is_closed:
            self._client = httpx.AsyncClient(base_url=self.base_url, timeout=self.timeout)
        return self._client

    async def request_text(
        self,
        method: str,
        path: str,
        *,
        params: dict[str, Any] | None = None,
        json_body: dict[str, Any] | None = None,
        headers: dict[str, str] | None = None,
    ) -> str:
        try:
            resp = await self._get_client().request(
                method,
                path,
                params=params,
                json=json_body,
                headers=headers,
            )
        except httpx.HTTPError as exc:
            logger.error("HTTP %s %s%s failed: %s", method, self.base_url, path, exc)
            return json.dumps({"error": f"Service unavailable: {exc}"}, ensure_ascii=False)

        if resp.status_code >= 500:
            logger.error("HTTP %s %s -> %d: %s", method, path, resp.status_code, resp.text[:200])
            return json.dumps(
                {"error": resp.text, "status_code": resp.status_code},
                ensure_ascii=False,
            )
        if resp.status_code >= 400:
            logger.warning("HTTP %s %s -> %d: %s", method, path, resp.status_code, resp.text[:200])
            return json.dumps(
                {"error": resp.text, "status_code": resp.status_code},
                ensure_ascii=False,
            )
        logger.debug("HTTP %s %s -> %d", method, path, resp.status_code)
        return resp.text
