import logging
import os


def setup_logging(service_name: str) -> logging.Logger:
    level_name = os.getenv("LOG_LEVEL", "INFO").upper()
    level = getattr(logging, level_name, logging.INFO)
    logging.basicConfig(
        level=level,
        format=f"%(asctime)s [%(levelname)s] [{service_name}] %(name)s: %(message)s",
        force=True,
    )
    return logging.getLogger(service_name)
