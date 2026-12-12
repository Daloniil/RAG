from app.routers.audio import router as audio_router
from app.routers.auth import router as auth_router
from app.routers.board import router as board_router
from app.routers.chats import router as chats_router
from app.routers.dm import router as dm_router
from app.routers.health import router as health_router
from app.routers.inspector import router as inspector_router
from app.routers.profile import router as profile_router

__all__ = [
    "audio_router",
    "auth_router",
    "board_router",
    "chats_router",
    "dm_router",
    "health_router",
    "inspector_router",
    "profile_router",
]
