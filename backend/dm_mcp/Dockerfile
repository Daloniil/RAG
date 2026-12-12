FROM python:3.12-slim

WORKDIR /app

COPY dm_mcp/pyproject.toml ./
RUN pip install --no-cache-dir .

COPY dm_mcp/app ./app
COPY shared/python ./shared

EXPOSE 8023
CMD ["python", "-m", "app.server"]
