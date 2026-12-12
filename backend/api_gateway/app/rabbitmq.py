import asyncio
import json
import uuid
from typing import Any

import aio_pika
from aio_pika.abc import AbstractIncomingMessage

from app.config import settings


AGENT_QUEUE = "agent.requests"


class RabbitMQRPCClient:
    """Async RabbitMQ RPC client for communicating with the agent_worker microservice."""

    def __init__(self, url: str = settings.RABBITMQ_URL) -> None:
        self.url = url
        self.connection: aio_pika.abc.AbstractRobustConnection | None = None
        self.channel: aio_pika.abc.AbstractChannel | None = None
        self.callback_queue: aio_pika.abc.AbstractQueue | None = None
        self.futures: dict[str, asyncio.Future[dict[str, Any]]] = {}

    async def connect(self) -> None:
        self.connection = await aio_pika.connect_robust(self.url)
        self.channel = await self.connection.channel()
        await self.channel.declare_queue(AGENT_QUEUE, durable=True)
        self.callback_queue = await self.channel.declare_queue(exclusive=True)
        await self.callback_queue.consume(self._on_response, no_ack=True)

    async def close(self) -> None:
        if self.connection and not self.connection.is_closed:
            await self.connection.close()

    async def _on_response(self, message: AbstractIncomingMessage) -> None:
        corr_id = message.correlation_id
        if corr_id and corr_id in self.futures:
            future = self.futures.pop(corr_id)
            if not future.done():
                payload = json.loads(message.body.decode("utf-8"))
                future.set_result(payload)

    async def call(
        self,
        action: str,
        payload: dict[str, Any],
        timeout: float = 120.0,
        routing_key: str = AGENT_QUEUE,
    ) -> dict[str, Any]:
        if not self.channel or not self.callback_queue:
            raise RuntimeError("RabbitMQ RPC client is not connected")

        correlation_id = str(uuid.uuid4())
        loop = asyncio.get_running_loop()
        future: asyncio.Future[dict[str, Any]] = loop.create_future()
        self.futures[correlation_id] = future

        body = json.dumps({"action": action, "payload": payload}).encode("utf-8")
        await self.channel.default_exchange.publish(
            aio_pika.Message(
                body=body,
                content_type="application/json",
                correlation_id=correlation_id,
                reply_to=self.callback_queue.name,
            ),
            routing_key=routing_key,
        )

        try:
            return await asyncio.wait_for(future, timeout=timeout)
        except asyncio.TimeoutError:
            self.futures.pop(correlation_id, None)
            raise TimeoutError(f"Agent worker timed out on action '{action}'")

    async def publish_event(self, routing_key: str, payload: dict[str, Any]) -> None:
        if not self.channel:
            return
        await self.channel.declare_queue(routing_key, durable=True)
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        await self.channel.default_exchange.publish(
            aio_pika.Message(body=body, content_type="application/json"),
            routing_key=routing_key,
        )


rpc_client = RabbitMQRPCClient()
