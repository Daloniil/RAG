export function getPostgresUrl(): string {
  const raw =
    process.env.DATABASE_URL ||
    "postgresql://postgres:postgres@localhost:5439/ai_agent_db";
  return raw.replace("postgresql+asyncpg://", "postgresql://");
}
