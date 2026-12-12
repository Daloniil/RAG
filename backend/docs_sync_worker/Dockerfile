FROM python:3.12-slim

WORKDIR /app

COPY docs_sync_worker/pyproject.toml ./
RUN pip install --no-cache-dir .

COPY docs_sync_worker/app ./app
COPY shared/python ./shared

CMD ["python", "-m", "app.worker"]
