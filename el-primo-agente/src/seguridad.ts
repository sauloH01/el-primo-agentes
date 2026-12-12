// src/seguridad.ts — CORS por lista de orígenes e idempotencia del webhook de Twilio.

/** Orígenes que pueden llamar a /landing-lead y /e desde un navegador. Nunca "*". */
export const ORIGENES_PERMITIDOS: readonly string[] = [
  "https://www.carpinteriaelprimo.com",
  "https://carpinteriaelprimo.com",
  "http://localhost:3000",
  "http://127.0.0.1:3000",
];

/**
 * Vistas previas de Vercel del proyecto carpinteriaelprimo, solo del equipo de
 * Saulo: sin el sufijo del equipo, cualquier cuenta podría crear un proyecto
 * llamado «carpinteriaelprimo-…» y pasar el CORS.
 */
export const PREVIEW_VERCEL =
  /^https:\/\/carpinteriaelprimo-[a-z0-9-]+-saulo-hernandez-s-projects\.vercel\.app$/;

export function origenPermitido(origen: string | null): boolean {
  if (!origen) return false;
  return ORIGENES_PERMITIDOS.includes(origen) || PREVIEW_VERCEL.test(origen);
}

export function cabecerasCors(origen: string): Record<string, string> {
  return {
    "Access-Control-Allow-Origin": origen,
    Vary: "Origin",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Access-Control-Max-Age": "86400",
  };
}

/** Registra un MessageSid. true = es nuevo y hay que procesarlo; false = ya se había recibido. */
export async function registrarMensajeTwilio(db: D1Database, sid: string): Promise<boolean> {
  const r = await db.prepare("INSERT OR IGNORE INTO webhook_procesados (message_sid) VALUES (?)").bind(sid).run();
  return r.meta.changes === 1;
}

/** Libera un MessageSid para que el reintento de Twilio tras un error sí se procese. */
export async function olvidarMensajeTwilio(db: D1Database, sid: string): Promise<void> {
  await db.prepare("DELETE FROM webhook_procesados WHERE message_sid = ?").bind(sid).run();
}

/** Purga el libro de idempotencia a 30 días. Devuelve las filas borradas. */
export async function purgarWebhooksViejos(db: D1Database): Promise<number> {
  const r = await db.prepare("DELETE FROM webhook_procesados WHERE recibido_en < datetime('now','-30 days')").run();
  return r.meta.changes ?? 0;
}
