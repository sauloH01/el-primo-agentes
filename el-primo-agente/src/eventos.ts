// src/eventos.ts — POST /e: eventos propios de la web (tabla web_events). Retención 13 meses.
// Orden de validación (blueprint §5): Origin → tamaño → JSON → tipo → session_id.
import type { Env } from "./types";
import { cabecerasCors, origenPermitido } from "./seguridad";

export const TIPOS_EVENTO = [
  "page_view",
  "whatsapp_click",
  "form_start",
  "form_submit",
  "scroll_75",
  "web_vital",
  "cta_click",
] as const;

const MAX_CUERPO = 4096;
const MAX_DATOS = 2048;
const MAX_TEXTO = 512;
const SESION_VALIDA = /^[A-Za-z0-9-]{8,64}$/;
const CAMPOS_TEXTO = [
  "ruta",
  "referrer",
  "utm_source",
  "utm_medium",
  "utm_campaign",
  "utm_content",
  "utm_term",
  "gclid",
  "fbclid",
] as const;

function error(codigo: string, status: number, extra: Record<string, string> = {}): Response {
  return new Response(JSON.stringify({ error: codigo }), {
    status,
    headers: { "Content-Type": "application/json", ...extra },
  });
}

function texto(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const t = v.trim();
  return t ? t.slice(0, MAX_TEXTO) : null;
}

export async function manejarEvento(request: Request, env: Env): Promise<Response> {
  const origen = request.headers.get("Origin");
  if (!origenPermitido(origen)) return error("origen_no_permitido", 403);
  const cors = cabecerasCors(origen as string);

  // Origin se puede falsificar fuera del navegador: el límite por IP es la defensa real contra inundar la D1.
  if (env.LIMITE_EVENTOS) {
    const ip = request.headers.get("CF-Connecting-IP") ?? "sin-ip";
    const { success } = await env.LIMITE_EVENTOS.limit({ key: ip });
    if (!success) return error("demasiadas_peticiones", 429, cors);
  }

  const crudo = await request.arrayBuffer();
  if (crudo.byteLength > MAX_CUERPO) return error("demasiado_grande", 413, cors);

  let cuerpo: Record<string, unknown>;
  try {
    const v = JSON.parse(new TextDecoder().decode(crudo)) as unknown;
    if (!v || typeof v !== "object" || Array.isArray(v)) throw new Error("no es objeto");
    cuerpo = v as Record<string, unknown>;
  } catch {
    return error("tipo_invalido", 400, cors);
  }

  const tipo = cuerpo.tipo;
  if (typeof tipo !== "string" || !(TIPOS_EVENTO as readonly string[]).includes(tipo)) {
    return error("tipo_invalido", 400, cors);
  }
  const sesion = cuerpo.session_id;
  if (typeof sesion !== "string" || !SESION_VALIDA.test(sesion)) return error("sesion_invalida", 400, cors);

  let datos: string | null = null;
  if (cuerpo.datos !== undefined && cuerpo.datos !== null) {
    const s = JSON.stringify(cuerpo.datos);
    datos = new TextEncoder().encode(s).length > MAX_DATOS ? null : s;
  }

  const valores = CAMPOS_TEXTO.map((c) => texto(cuerpo[c]));
  await env.DB.prepare(
    `INSERT INTO web_events (visitor_id, session_id, tipo, ruta, referrer, utm_source, utm_medium, utm_campaign,
       utm_content, utm_term, gclid, fbclid, variante, datos_json)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(texto(cuerpo.visitor_id), sesion, tipo, ...valores, texto(cuerpo.variante), datos)
    .run();

  return new Response(null, { status: 204, headers: cors });
}

/** Preflight de /e: 204 con CORS si el origen está permitido; si no, 403. */
export function preflightEvento(request: Request): Response {
  const origen = request.headers.get("Origin");
  if (!origenPermitido(origen)) return error("origen_no_permitido", 403);
  return new Response(null, { status: 204, headers: cabecerasCors(origen as string) });
}

/** Borra los eventos de hace más de 13 meses. Devuelve las filas borradas. */
export async function purgarEventosViejos(db: D1Database): Promise<number> {
  const r = await db.prepare("DELETE FROM web_events WHERE creado_en < datetime('now','-13 months')").run();
  return r.meta.changes ?? 0;
}
