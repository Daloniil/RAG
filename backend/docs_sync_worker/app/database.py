from app.config import settings
from shared.database import Base, IndexedDocument, create_db_session_factory

engine, AsyncSessionLocal = create_db_session_factory(settings.DATABASE_URL)


async def init_docs_db() -> None:
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
