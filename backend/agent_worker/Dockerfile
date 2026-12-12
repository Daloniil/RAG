FROM python:3.12-slim

WORKDIR /app

COPY agent_worker/pyproject.toml ./
RUN pip install --no-cache-dir .

COPY agent_worker/app ./app
COPY shared/python ./shared

CMD ["python", "-m", "app.worker"]
