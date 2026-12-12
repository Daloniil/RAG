import os

TASK_SERVICE_URL = os.getenv("TASK_SERVICE_URL", "http://localhost:3002")
PORT = int(os.getenv("PORT", "8020"))
