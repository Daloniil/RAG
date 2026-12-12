from pathlib import Path
from pydantic_settings import BaseSettings, SettingsConfigDict


_parents = Path(__file__).resolve().parents
ROOT_DIR = _parents[3] if len(_parents) > 3 else _parents[-1]
ROOT_ENV = ROOT_DIR / ".env"


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=str(ROOT_ENV),
        env_file_encoding="utf-8",
        extra="ignore",
    )

    DATABASE_URL: str = "postgresql+asyncpg://postgres:postgres@localhost:5439/ai_agent_db"
    RABBITMQ_URL: str = "amqp://guest:guest@localhost:5672/"

    LM_STUDIO_BASE_URL: str = "http://localhost:1234/v1"
    LM_STUDIO_EMBED_MODEL: str = "text-embedding-baai-bge-m3-568m"

    PINECONE_API_KEY: str
    PINECONE_INDEX_NAME: str = "ai-agent-memory"
    PINECONE_CLOUD: str = "aws"
    PINECONE_REGION: str = "us-east-1"
    PINECONE_DIMENSION: int = 1024

    DOCS_DIR: str = str(ROOT_DIR / "documents")
    DOCS_NAMESPACE: str = "company_docs"
    DOCS_SYNC_INTERVAL_SECONDS: int = 30


settings = Settings()
