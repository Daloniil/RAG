# AI Agent Lab (Microservices + LangGraph + Pinecone + LM Studio)

Учебный проект в продакшен-подобной микросервисной архитектуре:
- **PostgreSQL 16** — пользователи, JWT-авторизация, история чатов, трейсы и задачи.
- **RabbitMQ 3** — брокер сообщений между `api_gateway` и `agent_worker`.
- **`api_gateway` (FastAPI)** — регистрация, логин, выдача/проверка JWT access-токенов, RPC-вызовы в RabbitMQ.
- **`agent_worker` (Python + LangChain + LangGraph + Pydantic + Pinecone)** — граф агента с RAG, строгой Pydantic-валидацией тулов и изоляцией памяти в Pinecone по `namespace=user-{user_id}`.
- **`frontend` (React + TypeScript + Vite)** — чат + дашборд наблюдаемости (Execution Trace, Tools Registry, Pinecone Memory, Tasks).

---

## 1. Подготовка LM Studio
1. Открой LM Studio → **Discover** и скачай/загрузи:
   - чат-модель **Qwen** (с поддержкой tool calling, например `qwen2.5-7b-instruct`),
   - embedding-модель **`bge-m3`** (размерность `1024`).
2. Во вкладке **Developer (Local Server)** загрузи **обе модели** и нажми **Start Server** (`http://localhost:1234`).
3. Проверь значения `LM_STUDIO_CHAT_MODEL` и `LM_STUDIO_EMBED_MODEL` в `.env` (должны совпадать с идентификаторами моделей в LM Studio).

---

## 2. Запуск инфраструктуры (PostgreSQL + RabbitMQ)
```bash
docker compose up -d
```
- RabbitMQ Management UI: `http://localhost:15672` (`guest` / `guest`)
- PostgreSQL: `localhost:5432` (`postgres` / `postgres`, база `ai_agent_db`)

---

## 3. Запуск микросервисов локально (в отдельных терминалах)

### Терминал 1 — `api_gateway` (порт 8000)
```bash
cd backend/api_gateway
uv venv --python 3.12
source .venv/bin/activate
uv pip install -e .
uvicorn app.main:app --reload --port 8000
```

### Терминал 2 — `agent_worker`
```bash
cd backend/agent_worker
uv venv --python 3.12
source .venv/bin/activate
uv pip install -e .
python -m app.worker
```

### Терминал 3 — `frontend` (порт 5173)
```bash
cd frontend
npm install
npm run dev
```

Открой `http://localhost:5173`, зарегистрируй аккаунты (например, `ivan` и `petya`) и протестируй чат, RAG в Pinecone и трассировку тулов!
