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

    DATABASE_URL: str = "postgresql+asyncpg://postgres:postgres@localhost:5439/ai_agent_db"
    DATABASE_READ_URL: str = ""
    RABBITMQ_URL: str = "amqp://guest:guest@localhost:5672/"
    REDIS_URL: str = "redis://localhost:6379/0"
    REDIS_CLUSTER_NODES: str = ""
    AUTH_DATABASE_URL: str = ""
    CHAT_SERVICE_URL: str = "http://localhost:3001"
    TASK_SERVICE_URL: str = "http://localhost:3002"
    PROFILE_SERVICE_URL: str = "http://localhost:3003"
    DM_SERVICE_URL: str = "http://localhost:3005"
    AUTH_SERVICE_URL: str = "http://localhost:3007"
    WHISPER_URL: str = "http://localhost:8005"
    JWT_SECRET_KEY: str = "dev-super-secret-jwt-key-change-in-prod-9f8e7d6c5b4a"
    JWT_ALGORITHM: str = "HS256"
    JWT_EXPIRE_MINUTES: int = 1440


settings = Settings()
