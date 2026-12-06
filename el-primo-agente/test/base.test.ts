import { beforeAll, describe, expect, it } from "vitest";
import { env, exports } from "cloudflare:workers";

const TABLAS_LEGADO = ["agents", "leads", "messages", "events", "conversation_traces", "few_shots", "quotes"];

type Columna = { name: string; type: string; notnull: number; dflt_value: string | null; pk: number };

async function columnas(db: D1Database, tabla: string): Promise<Columna[]> {
  if (!/^[a-z_]+$/.test(tabla)) throw new Error(`tabla inválida: ${tabla}`);
  const r = await db.prepare(`PRAGMA table_info(${tabla})`).all<Columna>();
  return r.results.map(({ name, type, notnull, dflt_value, pk }) => ({ name, type, notnull, dflt_value, pk }));
}

async function indices(db: D1Database, tabla: string): Promise<string[]> {
  const r = await db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = ? AND name NOT LIKE 'sqlite_%' ORDER BY name")
    .bind(tabla)
    .all<{ name: string }>();
  return r.results.map((x) => x.name);
}

beforeAll(async () => {
  const ya = await env.LEGACY_DB
    .prepare("SELECT count(*) AS n FROM sqlite_master WHERE type = 'table' AND name = 'quotes'")
    .first<{ n: number }>();
  if (!ya || ya.n === 0) {
    for (const sentencia of env.LEGACY_SQL) await env.LEGACY_DB.prepare(sentencia).run();
  }
});

describe("línea base de migraciones", () => {
  it.each(TABLAS_LEGADO)("la tabla %s migrada empieza con las columnas del esquema heredado", async (tabla) => {
    const legado = await columnas(env.LEGACY_DB, tabla);
    const migrado = await columnas(env.DB, tabla);
    expect(legado.length).toBeGreaterThan(0);
    expect(migrado.slice(0, legado.length)).toEqual(legado);
  });

  it.each(TABLAS_LEGADO)("la tabla %s migrada conserva los índices heredados", async (tabla) => {
    const legado = await indices(env.LEGACY_DB, tabla);
    const migrado = await indices(env.DB, tabla);
    expect(migrado).toEqual(expect.arrayContaining(legado));
  });

  it("siembra el agente principal", async () => {
    const fila = await env.DB.prepare("SELECT id FROM agents WHERE id = 'el-primo-agente'").first<{ id: string }>();
    expect(fila?.id).toBe("el-primo-agente");
  });
});

describe("salud", () => {
  it("GET /health responde ok", async () => {
    const res = await exports.default.fetch("https://agente.prueba/health");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, service: "el-primo-agente" });
  });
});
