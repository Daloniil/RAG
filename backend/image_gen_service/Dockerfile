FROM python:3.12-slim

WORKDIR /app

COPY image_gen_service/pyproject.toml ./
RUN pip install --no-cache-dir .

COPY image_gen_service/app ./app
COPY shared/python ./shared

EXPOSE 3004
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "3004"]
