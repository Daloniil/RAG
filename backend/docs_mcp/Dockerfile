FROM python:3.12-slim

WORKDIR /app

COPY docs_mcp/pyproject.toml ./
RUN pip install --no-cache-dir .

COPY docs_mcp/app ./app
COPY shared/python ./shared

EXPOSE 8021
CMD ["python", "-m", "app.server"]
