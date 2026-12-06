// Vitest del Worker con @cloudflare/vitest-plugin: el Worker real corre en workerd con D1/KV/R2 en memoria.
// Es .mts a propósito: el package.json del Worker no tiene "type":"module" y el plugin es solo ESM;
// con .ts Vite lo cargaría con require y fallaría («This package is ESM only…»).
// Todos los secretos son de prueba y van en miniflare.bindings (sobrescriben .dev.vars, que nunca se lee a mano).
// LEGACY_DB + LEGACY_SQL permiten comparar el esquema heredado (src/schema.sql + src/migrate-00*.sql)
// con el que deja migrations/ (test/base.test.ts).
import { readFileSync } from "node:fs";
import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

const SQL_LEGADO = [
  "src/schema.sql",
  "src/migrate-001-media.sql",
  "src/migrate-002-notas.sql",
  "src/migrate-003-curator.sql",
  "src/migrate-004-source.sql",
  "src/migrate-005-quotes.sql",
];

/**
 * Sentencias del esquema heredado, sin comentarios `--`, partidas por `;`.
 * Se parte por `\r?\n`: el repo se clona con core.autocrlf=true (CRLF) y `.` no casa `\r`, así que
 * con `.split("\n")` los comentarios no se quitarían y D1 respondería «No SQL statements detected».
 */
function sentenciasLegado(): string[] {
  return SQL_LEGADO.flatMap((archivo) =>
    readFileSync(archivo, "utf8")
      .split(/\r?\n/)
      .map((linea) => linea.replace(/--.*$/, ""))
      .join("\n")
      .split(";")
      .map((s) => s.trim())
      .filter((s) => s.length > 0),
  );
}

const servicioFalso = () => new Response("ok");

export default defineConfig(async () => {
  const migraciones = await readD1Migrations("./migrations");
  return {
    plugins: [
      cloudflareTest({
        wrangler: { configPath: "./wrangler.jsonc" },
        miniflare: {
          d1Databases: { DB: "elprimo-crm-pruebas", LEGACY_DB: "elprimo-legado-pruebas" },
          serviceBindings: {
            COTIZADOR_SVC: servicioFalso,
            RENDER_SVC: servicioFalso,
            CLOSER_SVC: servicioFalso,
          },
          bindings: {
            TEST_MIGRATIONS: migraciones,
            LEGACY_SQL: sentenciasLegado(),
            ADMIN_API_TOKEN: "test-admin-token",
            OPENAI_API_KEY: "sk-prueba-no-real",
            WHATSAPP_ACCOUNT_SID: "ACtest",
            WHATSAPP_AUTH_TOKEN: "token-prueba-twilio",
            HUBSPOT_ACCESS_TOKEN: "",
            COTIZADOR_SECRET: "secreto-prueba-cotizador",
            RENDER_SECRET: "secreto-prueba-render",
            CLOSER_SECRET: "secreto-prueba-closer",
            SKIP_TWILIO_VALIDATION: "0",
            CONVERSIONS_ENABLED: "false",
            META_CAPI_TOKEN: "",
            META_PIXEL_ID: "",
            META_GRAPH_VERSION: "",
            GA4_API_SECRET: "",
            GA4_MEASUREMENT_ID: "",
          },
        },
      }),
    ],
    test: {
      setupFiles: ["./test/apply-migrations.ts"],
      include: ["test/**/*.test.ts"],
      exclude: ["**/node_modules/**", "**/blueprints/**"],
    },
  };
});
