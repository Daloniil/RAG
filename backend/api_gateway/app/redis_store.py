import redis.asyncio as aioredis

from app.config import settings


class RedisClient:
    """Manages Redis connection lifecycle for rate limiting and health checks."""

    def __init__(self, url: str = settings.REDIS_URL) -> None:
        self.url = url
        self.client: aioredis.Redis | None = None

    async def connect(self) -> None:
        self.client = aioredis.from_url(self.url, decode_responses=True)
        await self.client.ping()

    async def close(self) -> None:
        if self.client is not None:
            await self.client.aclose()

    async def ping(self) -> bool:
        if self.client is None:
            return False
        try:
            return bool(await self.client.ping())
        except Exception:
            return False


redis_store = RedisClient()
