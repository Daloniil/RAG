FROM python:3.12-slim

WORKDIR /app

COPY api_gateway/pyproject.toml ./
RUN pip install --no-cache-dir .

COPY api_gateway/app ./app
COPY shared/python ./shared

EXPOSE 8010
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8010", "--workers", "4"]
