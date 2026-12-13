import redis.asyncio as aioredis
from redis.asyncio.cluster import ClusterNode, RedisCluster

from app.config import settings


class RedisClient:
    """Manages L2 Redis Cluster (or single Redis fallback) connection lifecycle."""

    def __init__(
        self,
        url: str = settings.REDIS_URL,
        cluster_nodes: str = settings.REDIS_CLUSTER_NODES,
    ) -> None:
        self.url = url
        self.cluster_nodes = cluster_nodes
        self.client: aioredis.Redis | RedisCluster | None = None

    async def connect(self) -> None:
        nodes_raw = [n.strip() for n in self.cluster_nodes.split(",") if n.strip()]
        if nodes_raw:
            startup_nodes = []
            for item in nodes_raw:
                host, _, port_str = item.partition(":")
                startup_nodes.append(ClusterNode(host=host, port=int(port_str or 6379)))
            self.client = RedisCluster(
                startup_nodes=startup_nodes,
                decode_responses=True,
                read_from_replicas=True,
            )
            await self.client.ping()
            return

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
