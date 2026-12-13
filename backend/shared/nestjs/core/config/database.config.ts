export function getPostgresUrl(): string {
  const raw =
    process.env.DATABASE_URL ||
    "postgresql://postgres:postgres@localhost:5439/ai_agent_db";
  return raw.replace("postgresql+asyncpg://", "postgresql://");
}

export function getTypeOrmPostgresConfig(entities: Function[]) {
  const masterUrl = getPostgresUrl();
  const readUrls = [
    process.env.DATABASE_READ_URL_1,
    process.env.DATABASE_READ_URL_2,
    process.env.DATABASE_READ_URL,
  ]
    .filter((u): u is string => Boolean(u && u.trim()))
    .map((u) => u.trim().replace("postgresql+asyncpg://", "postgresql://"));

  if (readUrls.length > 0) {
    return {
      type: "postgres" as const,
      replication: {
        master: { url: masterUrl },
        slaves: readUrls.map((url) => ({ url })),
      },
      entities,
      synchronize: false,
    };
  }

  return {
    type: "postgres" as const,
    url: masterUrl,
    entities,
    synchronize: false,
  };
}
