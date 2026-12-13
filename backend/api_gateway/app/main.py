import random
import time
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware

from shared.logging_config import setup_logging

from app.clients import service_clients
from app.database import init_db
from app.rabbitmq import rpc_client
from app.redis_store import redis_store
from app.routers import (
    audio_router,
    auth_router,
    board_router,
    chats_router,
    dm_router,
    health_router,
    profile_router,
)

logger = setup_logging("api_gateway")


@asynccontextmanager
async def lifespan(_: FastAPI):
    logger.info("Starting API Gateway (init DB, Redis, RabbitMQ, HTTP clients)")
    await init_db()
    await redis_store.connect()
    await rpc_client.connect()
    await service_clients.startup()
    try:
        yield
    finally:
        await service_clients.shutdown()
        await rpc_client.close()
        await redis_store.close()


app = FastAPI(title="AI Rag Gateway", version="0.4.0", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://localhost:5173",
        "http://127.0.0.1:5173",
        "http://localhost:5179",
        "http://127.0.0.1:5179",
    ],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.middleware("http")
async def request_logging_middleware(request: Request, call_next):
    started = time.perf_counter()
    try:
        response = await call_next(request)
    except Exception:
        elapsed_ms = round((time.perf_counter() - started) * 1000, 1)
        logger.exception("Unhandled error %s %s (%.1fms)", request.method, request.url.path, elapsed_ms)
        raise

    elapsed_ms = round((time.perf_counter() - started) * 1000, 1)
    path = request.url.path
    if response.status_code >= 500:
        logger.error("%s %s -> %d (%.1fms)", request.method, path, response.status_code, elapsed_ms)
    elif response.status_code >= 400:
        logger.warning("%s %s -> %d (%.1fms)", request.method, path, response.status_code, elapsed_ms)
    elif path != "/api/health" and (elapsed_ms > 100.0 or random.random() < 0.05):
        logger.info("%s %s -> %d (%.1fms)", request.method, path, response.status_code, elapsed_ms)
    return response

app.include_router(health_router)
app.include_router(audio_router)
app.include_router(auth_router)
app.include_router(profile_router)
app.include_router(chats_router)
app.include_router(board_router)
app.include_router(dm_router)
