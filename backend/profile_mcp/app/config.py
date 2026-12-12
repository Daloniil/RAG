import os

PROFILE_SERVICE_URL = os.getenv("PROFILE_SERVICE_URL", "http://localhost:3003")
PORT = int(os.getenv("PORT", "8022"))
