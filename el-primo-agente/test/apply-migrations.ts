// Se ejecuta antes de cada archivo de prueba: aplica todo migrations/ a la D1 en memoria (idempotente).
import { applyD1Migrations } from "cloudflare:test";
import { env } from "cloudflare:workers";

await applyD1Migrations(env.DB, env.TEST_MIGRATIONS);
