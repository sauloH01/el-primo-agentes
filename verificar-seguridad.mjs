#!/usr/bin/env node
/**
 * verificar-seguridad.mjs — red de seguridad de los Workers de EL PRIMO.
 *
 * Uso:
 *   node verificar-seguridad.mjs            → revisa el código y luego prueba en vivo
 *   node verificar-seguridad.mjs --estatico → solo revisa el código (no hace peticiones)
 *
 * 1) Estático: lee src/index.ts de cada Worker y extrae TODAS las rutas.
 *    Cada ruta debe estar clasificada abajo (publica / protegida / omitir).
 *    Si alguien agrega una ruta nueva sin clasificarla, el script FALLA:
 *    así ninguna ruta queda abierta por olvido.
 * 2) En vivo: llama cada ruta SIN credenciales.
 *    - protegida → debe responder 401 o 403 (se rechaza antes de gastar nada)
 *    - publica   → debe responder 2xx
 *    - omitir    → pública a propósito pero con efectos (crea un lead); no se llama
 *
 * Sale con código 1 si algo falla. Correr después de cada `wrangler deploy`
 * (deploy-all.ps1 lo hace solo).
 */
import { readFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const RAIZ = dirname(fileURLToPath(import.meta.url));
const SUB = process.env.WORKERS_SUBDOMAIN ?? "saulohs16";
const SOLO_ESTATICO = process.argv.includes("--estatico");

const P = "publica", X = "protegida", O = "omitir";

/** ruta = clave tal como aparece en el código; prueba = petición concreta en vivo. */
const WORKERS = {
  "el-primo-agente": [
    { ruta: "/whatsapp/webhook", metodo: "POST", tipo: X },
    { ruta: "/landing-lead", metodo: "OPTIONS", tipo: P },
    { ruta: "/landing-lead", metodo: "POST", tipo: O, motivo: "formulario de la web: crea un lead" },
    { ruta: "/api/closer-event", metodo: "POST", tipo: X },
    { ruta: "/api/admin/", metodo: "GET", tipo: X, prueba: "/api/admin/leads" },
    { ruta: "/health", metodo: "GET", tipo: P },
    { ruta: "/", metodo: "GET", tipo: P },
  ],
  "el-primo-closer": [
    { ruta: "/webhook/message", metodo: "POST", tipo: X },
    { ruta: "/notificar", metodo: "POST", tipo: X },
    { ruta: "/admin/message", metodo: "POST", tipo: X },
    { ruta: "/admin/reset", metodo: "POST", tipo: X },
    { ruta: "/admin/pausar", metodo: "POST", tipo: X },
    { ruta: "/admin/reanudar", metodo: "POST", tipo: X },
    { ruta: "/admin/toque-manual", metodo: "POST", tipo: X },
    { ruta: "/admin/editar-toques", metodo: "POST", tipo: X },
    { ruta: "/estado/", metodo: "GET", tipo: X, prueba: "/estado/570000000000" },
  ],
  "el-primo-cotizador": [
    { ruta: "/", metodo: "GET", tipo: P },
    { ruta: "/health", metodo: "GET", tipo: P },
    { ruta: "/notificar", metodo: "POST", tipo: X },
    { ruta: "/cotizar", metodo: "POST", tipo: X },
    { ruta: "/leads", metodo: "GET", tipo: X },
    { ruta: "/preview", metodo: "POST", tipo: X },
    { ruta: "/docx", metodo: "POST", tipo: X },
  ],
  "el-primo-render": [
    { ruta: "/", metodo: "GET", tipo: P },
    { ruta: "/health", metodo: "GET", tipo: P },
    { ruta: "/generar", metodo: "POST", tipo: X },
    { ruta: "/render", metodo: "POST", tipo: X },
    { ruta: "/historial", metodo: "GET", tipo: X },
    { ruta: "/preview", metodo: "POST", tipo: X },
    { ruta: "/prompt-preview", metodo: "POST", tipo: X },
  ],
  "elprimo-lead-worker": [
    { ruta: "/lead", metodo: "POST", tipo: O, motivo: "formulario de la web: crea un lead" },
  ],
};

let fallos = 0;
const mal = (m) => { fallos++; console.log(`  FALLA  ${m}`); };
const bien = (m) => console.log(`  ok     ${m}`);

/* ---------- 1) Estático ---------- */
const RE_RUTAS = [
  /pathname\s*===\s*"([^"]+)"/g,
  /pathname\s*!==\s*"([^"]+)"/g,
  /pathname\.startsWith\(\s*"([^"]+)"\s*\)/g,
];
console.log("1) Rutas en el código");
for (const [worker, tabla] of Object.entries(WORKERS)) {
  const archivo = join(RAIZ, worker, "src", "index.ts");
  if (!existsSync(archivo)) { mal(`${worker}: no existe ${archivo}`); continue; }
  const src = readFileSync(archivo, "utf8");
  const enCodigo = new Set();
  for (const re of RE_RUTAS) for (const m of src.matchAll(re)) enCodigo.add(m[1]);
  const clasificadas = new Set(tabla.map((r) => r.ruta));
  for (const r of enCodigo) {
    if (!clasificadas.has(r)) mal(`${worker}: la ruta "${r}" está en el código pero no está clasificada en verificar-seguridad.mjs`);
  }
  for (const r of clasificadas) {
    if (!enCodigo.has(r)) mal(`${worker}: "${r}" está clasificada pero ya no está en el código (limpiar la tabla)`);
  }
  if ([...enCodigo].every((r) => clasificadas.has(r))) bien(`${worker}: ${enCodigo.size} rutas, todas clasificadas`);
}

/* ---------- 2) En vivo ---------- */
// Reintenta: justo después de un deploy, algunas ubicaciones aún sirven la versión anterior.
async function probarConEspera(url, metodo, esperado) {
  let s = 0;
  for (let i = 0; i < 4; i++) {
    try {
      const res = await fetch(url, { method: metodo, redirect: "manual", signal: AbortSignal.timeout(15000) });
      s = res.status;
    } catch { s = -1; }
    if (esperado(s)) return s;
    if (i < 3) await new Promise((r) => setTimeout(r, 5000));
  }
  return s;
}

if (!SOLO_ESTATICO) {
  console.log("\n2) Rutas en vivo (sin credenciales)");
  for (const [worker, tabla] of Object.entries(WORKERS)) {
    const base = `https://${worker}.${SUB}.workers.dev`;
    for (const r of tabla) {
      const path = r.prueba ?? r.ruta;
      const etiqueta = `${worker} ${r.metodo} ${path}`;
      if (r.tipo === O) { console.log(`  omite  ${etiqueta} (${r.motivo})`); continue; }
      const esperado = r.tipo === X ? (s) => s === 401 || s === 403 : (s) => s >= 200 && s < 300;
      const s = await probarConEspera(base + path, r.metodo, esperado);
      if (esperado(s)) bien(`${etiqueta} → ${s}`);
      else mal(`${etiqueta} → ${s} (se esperaba ${r.tipo === X ? "401/403" : "2xx"})`);
    }
  }
}

console.log(fallos ? `\n${fallos} fallo(s). NO dar por bueno el despliegue.` : "\nTodo bien.");
process.exit(fallos ? 1 : 0);
