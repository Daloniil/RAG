FROM python:3.12-slim

WORKDIR /app

COPY task_mcp/pyproject.toml ./
RUN pip install --no-cache-dir .

COPY task_mcp/app ./app
COPY shared/python ./shared

EXPOSE 8020
CMD ["python", "-m", "app.server"]
