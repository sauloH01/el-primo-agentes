// src/auditoria.ts — rastro de cada acción de escritura del panel sobre un lead (tabla audit_log).
// Nunca guarda cuerpos de petición (pueden traer texto de clientes): solo ruta y status.

const ACTOR_VALIDO = /^[a-z0-9_-]{1,32}$/;

/** Actor de la cabecera X-Actor, o "desconocido" si falta o no cumple el formato. */
export function actorDesde(cabecera: string | null): string {
  return cabecera && ACTOR_VALIDO.test(cabecera) ? cabecera : "desconocido";
}

export interface EntradaAuditoria {
  actor: string;
  accion: string;
  leadId: string | null;
  detalle: Record<string, unknown> | null;
}

export async function registrarAuditoria(db: D1Database, e: EntradaAuditoria): Promise<void> {
  await db
    .prepare("INSERT INTO audit_log (actor, accion, lead_id, detalle_json) VALUES (?, ?, ?, ?)")
    .bind(e.actor, e.accion, e.leadId, e.detalle ? JSON.stringify(e.detalle) : null)
    .run();
}

export interface FilaActividad {
  id: number;
  actor: string;
  accion: string;
  leadId: string | null;
  detalle: unknown;
  creadoEn: string;
}

/** Últimas acciones auditadas, la más nueva primero. */
export async function leerActividad(db: D1Database, limite: number): Promise<FilaActividad[]> {
  const r = await db
    .prepare(
      "SELECT id, actor, accion, lead_id, detalle_json, creado_en FROM audit_log ORDER BY creado_en DESC, id DESC LIMIT ?",
    )
    .bind(limite)
    .all<{ id: number; actor: string; accion: string; lead_id: string | null; detalle_json: string | null; creado_en: string }>();
  return r.results.map((f) => {
    let detalle: unknown = null;
    if (f.detalle_json) {
      try {
        detalle = JSON.parse(f.detalle_json);
      } catch {
        detalle = null;
      }
    }
    return { id: f.id, actor: f.actor, accion: f.accion, leadId: f.lead_id, detalle, creadoEn: f.creado_en };
  });
}

/** `limite` de la consulta: entero 1–200; por defecto 50. */
export function limiteActividad(valor: string | null): number {
  const n = Number(valor ?? "50");
  if (!Number.isInteger(n)) return 50;
  return Math.min(200, Math.max(1, n));
}
