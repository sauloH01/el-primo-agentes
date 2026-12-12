// src/atribucion.ts — primer y último toque del visitante que llega por /landing-lead.
// El primer toque nunca se pisa (COALESCE); el último se reemplaza solo si llegó alguno.

export const CAMPOS_TOQUE = ["source", "medium", "campaign", "referrer", "landing_path", "gclid", "fbclid"] as const;
type CampoToque = (typeof CAMPOS_TOQUE)[number];
type Toque = Record<CampoToque, string | null>;

export interface Atribucion {
  visitorId: string | null;
  primero: Toque;
  ultimo: Toque;
  /** true si llegó al menos un `last_touch_*` (o el respaldo utm_*). */
  hayUltimo: boolean;
}

const MAX_VALOR = 256;

function valor(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const t = v.trim();
  return t ? t.slice(0, MAX_VALOR) : null;
}

function toqueVacio(): Toque {
  return Object.fromEntries(CAMPOS_TOQUE.map((c) => [c, null])) as Toque;
}

export function extraerAtribucion(body: Record<string, unknown>): Atribucion {
  const primero = toqueVacio();
  const ultimo = toqueVacio();
  let hayToque = false;
  let hayUltimo = false;
  for (const c of CAMPOS_TOQUE) {
    primero[c] = valor(body[`first_touch_${c}`]);
    ultimo[c] = valor(body[`last_touch_${c}`]);
    if (primero[c] !== null) hayToque = true;
    if (ultimo[c] !== null) {
      hayToque = true;
      hayUltimo = true;
    }
  }
  if (!hayToque) {
    const utm = {
      source: valor(body.utm_source),
      medium: valor(body.utm_medium),
      campaign: valor(body.utm_campaign),
    };
    if (utm.source !== null || utm.medium !== null || utm.campaign !== null) {
      for (const c of ["source", "medium", "campaign"] as const) {
        primero[c] = utm[c];
        ultimo[c] = utm[c];
      }
      hayUltimo = true;
    }
  }
  return { visitorId: valor(body.visitor_id), primero, ultimo, hayUltimo };
}

export async function guardarAtribucion(db: D1Database, leadId: string, a: Atribucion): Promise<void> {
  const sets: string[] = ["visitor_id = COALESCE(visitor_id, ?)"];
  const valores: (string | null)[] = [a.visitorId];
  for (const c of CAMPOS_TOQUE) {
    sets.push(`first_touch_${c} = COALESCE(first_touch_${c}, ?)`);
    valores.push(a.primero[c]);
  }
  if (a.hayUltimo) {
    for (const c of CAMPOS_TOQUE) {
      sets.push(`last_touch_${c} = ?`);
      valores.push(a.ultimo[c]);
    }
  }
  await db
    .prepare(`UPDATE leads SET ${sets.join(", ")} WHERE id = ?`)
    .bind(...valores, leadId)
    .run();
}
