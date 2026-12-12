from pathlib import Path
from pydantic_settings import BaseSettings, SettingsConfigDict


_parents = Path(__file__).resolve().parents
ROOT_ENV = (_parents[3] if len(_parents) > 3 else _parents[-1]) / ".env"


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=str(ROOT_ENV),
        env_file_encoding="utf-8",
        extra="ignore",
    )

    DATABASE_URL: str = "postgresql+asyncpg://postgres:postgres@localhost:5432/ai_agent_db"
    RABBITMQ_URL: str = "amqp://guest:guest@localhost:5672/"
    CHAT_SERVICE_URL: str = "http://localhost:3001"
    IMAGE_GEN_SERVICE_URL: str = "http://localhost:3004"
    S3_FILER_URL: str = "http://localhost:8888"
    TASK_MCP_URL: str = "http://localhost:8020/mcp"
    DOCS_MCP_URL: str = "http://localhost:8021/mcp"
    PROFILE_MCP_URL: str = "http://localhost:8022/mcp"
    DM_MCP_URL: str = "http://localhost:8023/mcp"

    LM_STUDIO_BASE_URL: str = "http://localhost:1234/v1"
    LM_STUDIO_CHAT_MODEL: str = "qwen2.5-7b-instruct"
    LM_STUDIO_EMBED_MODEL: str = "text-embedding-bge-m3"
    LM_STUDIO_GUARD_MODEL: str = ""

    RAG_MIN_SCORE: float = 0.45
    HISTORY_TOKEN_BUDGET: int = 2400

    PINECONE_API_KEY: str
    PINECONE_INDEX_NAME: str = "ai-agent-memory"
    PINECONE_CLOUD: str = "aws"
    PINECONE_REGION: str = "us-east-1"
    PINECONE_DIMENSION: int = 1024
    DOCS_NAMESPACE: str = "company_docs"


settings = Settings()
