// Bindings que solo existen en las pruebas (vitest.config.mts → miniflare).
declare namespace Cloudflare {
  interface Env {
    DB: D1Database;
    LEGACY_DB: D1Database;
    TEST_MIGRATIONS: import("cloudflare:test").D1Migration[];
    LEGACY_SQL: string[];
  }
}
