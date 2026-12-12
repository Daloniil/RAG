import asyncio
import json
import uuid
from typing import Any

import aio_pika


async def call_rabbitmq_rpc(
    rabbitmq_url: str,
    routing_key: str,
    action: str,
    payload: dict[str, Any],
    timeout: float = 60.0,
) -> dict[str, Any]:
    """One-shot RabbitMQ RPC request/reply helper shared across Python services."""
    connection = await aio_pika.connect_robust(rabbitmq_url)
    async with connection:
        channel = await connection.channel()
        await channel.declare_queue(routing_key, durable=True)
        callback_queue = await channel.declare_queue(exclusive=True)

        correlation_id = str(uuid.uuid4())
        loop = asyncio.get_running_loop()
        future: asyncio.Future[dict[str, Any]] = loop.create_future()

        async def _on_msg(message: aio_pika.abc.AbstractIncomingMessage) -> None:
            if message.correlation_id == correlation_id and not future.done():
                future.set_result(json.loads(message.body.decode("utf-8")))

        await callback_queue.consume(_on_msg, no_ack=True)
        body = json.dumps({"action": action, "payload": payload}, ensure_ascii=False).encode("utf-8")
        await channel.default_exchange.publish(
            aio_pika.Message(
                body=body,
                content_type="application/json",
                correlation_id=correlation_id,
                reply_to=callback_queue.name,
            ),
            routing_key=routing_key,
        )
        return await asyncio.wait_for(future, timeout=timeout)
