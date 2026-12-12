from pydantic_settings import BaseSettings


class Settings(BaseSettings):
    PORT: int = 3004
    DRAW_THINGS_URL: str = "http://host.docker.internal:7860"
    PROFILE_SERVICE_URL: str = "http://profile_service:3003"
    DEFAULT_NEGATIVE_PROMPT: str = (
        "text, letters, words, numbers, watermark, logo, signature, UI screenshot, readable signage"
    )
    DEFAULT_IMAGE_SIZE: int = 1024
    MAX_IMAGES_PER_REQUEST: int = 2


settings = Settings()
