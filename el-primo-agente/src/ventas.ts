// src/ventas.ts — etapas del panel (incluye ganado/perdido), contactado y seguimiento.
// El POST …/stage heredado sigue con sus 5 etapas (VALID_STAGES de index.ts no cambia).
import type { Stage } from "./types";

export const ETAPAS_PANEL = ["nuevo", "en_proceso", "calificado", "cotizado", "ganado", "perdido", "rechazado"] as const;
export type EtapaPanel = (typeof ETAPAS_PANEL)[number];
export const MOTIVOS_PERDIDA = ["precio", "tiempo", "competencia", "no_responde", "otro"] as const;

export type Falla = { ok: false; status: 400 | 404; error: string };
export type ResultadoVenta = { ok: true; status: 200; etapa: EtapaPanel; montoCop: number | null } | Falla;

const FECHA = /^(\d{4})-(\d{2})-(\d{2})$/;

/** `YYYY-MM-DD` que además es una fecha real del calendario. */
export function fechaValida(v: unknown): v is string {
  if (typeof v !== "string") return false;
  const m = FECHA.exec(v);
  if (!m) return false;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return d.getUTCFullYear() === Number(m[1]) && d.getUTCMonth() === Number(m[2]) - 1 && d.getUTCDate() === Number(m[3]);
}

function falla(status: 400 | 404, error: string): Falla {
  return { ok: false, status, error };
}

async function existe(db: D1Database, leadId: string): Promise<boolean> {
  return (await db.prepare("SELECT 1 AS x FROM leads WHERE id = ?").bind(leadId).first()) !== null;
}

export async function cambiarEtapa(db: D1Database, leadId: string, cuerpo: Record<string, unknown>): Promise<ResultadoVenta> {
  const etapa = cuerpo.etapa;
  if (typeof etapa !== "string" || !(ETAPAS_PANEL as readonly string[]).includes(etapa)) return falla(400, "etapa_invalida");
  if (!(await existe(db, leadId))) return falla(404, "not_found");

  let monto: number | null = null;
  let fechaEntrega: string | null = null;
  let motivo: string | null = null;
  let motivoTexto: string | null = null;

  if (etapa === "ganado") {
    const m = cuerpo.montoCop;
    if (typeof m !== "number" || !Number.isInteger(m) || m <= 0) return falla(400, "monto_requerido");
    if (!fechaValida(cuerpo.fechaEntrega)) return falla(400, "fecha_entrega_invalida");
    monto = m;
    fechaEntrega = cuerpo.fechaEntrega;
  }
  if (etapa === "perdido") {
    const mo = cuerpo.motivo;
    if (typeof mo !== "string" || !(MOTIVOS_PERDIDA as readonly string[]).includes(mo)) return falla(400, "motivo_invalido");
    const texto = typeof cuerpo.motivoTexto === "string" ? cuerpo.motivoTexto.trim() : "";
    if (mo === "otro" && !texto) return falla(400, "motivo_texto_requerido");
    motivo = mo;
    motivoTexto = texto ? texto.slice(0, 500) : null;
  }

  const calificacion = etapa === "calificado" || etapa === "cotizado" || etapa === "ganado" ? "calificado" : "en_proceso";
  const cierre = etapa === "ganado" || etapa === "perdido";

  if (etapa === "ganado") {
    await db
      .prepare(
        `UPDATE leads SET stage = ?, qualification = ?, monto_cop = ?, fecha_entrega = ?, cerrado_en = datetime('now'),
           updated_at = datetime('now') WHERE id = ?`,
      )
      .bind(etapa, calificacion, monto, fechaEntrega, leadId)
      .run();
  } else if (etapa === "perdido") {
    await db
      .prepare(
        `UPDATE leads SET stage = ?, qualification = ?, motivo_perdida = ?, motivo_texto = ?, cerrado_en = datetime('now'),
           updated_at = datetime('now') WHERE id = ?`,
      )
      .bind(etapa, calificacion, motivo, motivoTexto, leadId)
      .run();
  } else {
    await db
      .prepare("UPDATE leads SET stage = ?, qualification = ?, updated_at = datetime('now') WHERE id = ?")
      .bind(etapa, calificacion, leadId)
      .run();
  }

  await db
    .prepare("INSERT INTO events (lead_id, type, payload_json) VALUES (?, 'stage_change', ?)")
    .bind(leadId, JSON.stringify(cierre ? { stage: etapa, montoCop: monto, motivo } : { stage: etapa }))
    .run();

  return { ok: true, status: 200, etapa: etapa as EtapaPanel, montoCop: monto };
}

export async function marcarContactado(db: D1Database, leadId: string): Promise<Falla | { ok: true; status: 200 }> {
  if (!(await existe(db, leadId))) return falla(404, "not_found");
  await db.prepare("UPDATE leads SET contactado_en = datetime('now'), updated_at = datetime('now') WHERE id = ?").bind(leadId).run();
  return { ok: true, status: 200 };
}

/** `fecha` `YYYY-MM-DD` → `proximo_seguimiento = "<fecha> 13:00:00"` (UTC, 8:00 en Bogotá). */
export async function agendarSeguimiento(
  db: D1Database,
  leadId: string,
  fecha: unknown,
): Promise<Falla | { ok: true; status: 200; proximoSeguimiento: string }> {
  if (!fechaValida(fecha)) return falla(400, "fecha_invalida");
  if (!(await existe(db, leadId))) return falla(404, "not_found");
  const valor = `${fecha} 13:00:00`;
  await db.prepare("UPDATE leads SET proximo_seguimiento = ?, updated_at = datetime('now') WHERE id = ?").bind(valor, leadId).run();
  return { ok: true, status: 200, proximoSeguimiento: valor };
}

/** Ganado y perdido solo los pone (y los quita) el panel. */
export function cerradoEnPanel(etapa: Stage): boolean {
  return etapa === "ganado" || etapa === "perdido";
}

/** El agente de WhatsApp, el closer y el envío de cotización nunca reabren un lead que el panel cerró. */
export function etapaTrasAgente(actual: Stage, propuesta: Stage): Stage {
  return cerradoEnPanel(actual) ? actual : propuesta;
}
