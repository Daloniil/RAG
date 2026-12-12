FROM python:3.12-slim

WORKDIR /app

COPY profile_mcp/pyproject.toml ./
RUN pip install --no-cache-dir .

COPY profile_mcp/app ./app
COPY shared/python ./shared

EXPOSE 8022
CMD ["python", "-m", "app.server"]
