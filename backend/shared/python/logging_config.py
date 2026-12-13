import atexit
import logging
import os
import queue
import sys
from logging.handlers import QueueHandler, QueueListener

_listener: QueueListener | None = None


class _NonBlockingQueueHandler(QueueHandler):
    """QueueHandler that drops low-severity logs when the queue is full so async loops never block."""

    def enqueue(self, record: logging.LogRecord) -> None:
        try:
            self.queue.put_nowait(record)
        except queue.Full:
            if record.levelno >= logging.WARNING:
                try:
                    self.queue.get_nowait()
                    self.queue.put_nowait(record)
                except queue.Empty:
                    pass


def setup_logging(service_name: str) -> logging.Logger:
    global _listener
    level_name = os.getenv("LOG_LEVEL", "INFO").upper()
    level = getattr(logging, level_name, logging.INFO)

    formatter = logging.Formatter(
        f"%(asctime)s [%(levelname)s] [{service_name}] %(name)s: %(message)s"
    )
    stream_handler = logging.StreamHandler(sys.stdout)
    stream_handler.setFormatter(formatter)
    stream_handler.setLevel(level)

    log_queue: queue.Queue[logging.LogRecord] = queue.Queue(maxsize=10000)
    queue_handler = _NonBlockingQueueHandler(log_queue)
    queue_handler.setLevel(level)

    root = logging.getLogger()
    root.setLevel(level)
    root.handlers.clear()
    root.addHandler(queue_handler)

    if _listener is not None:
        try:
            _listener.stop()
        except Exception:
            pass

    _listener = QueueListener(log_queue, stream_handler, respect_handler_level=True)
    _listener.start()
    atexit.register(_listener.stop)

    return logging.getLogger(service_name)
