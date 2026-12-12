// src/conversiones.ts — conversiones de servidor (Meta CAPI y GA4 Measurement Protocol) con interruptor.
// Apagado por defecto: CONVERSIONS_ENABLED="false" en wrangler.jsonc. Con el interruptor apagado no sale
// ninguna petición ni se escribe nada. Dedupe por (lead_id, evento, destino) en conversiones_enviadas.
// La versión de la Graph API de Meta NO va en código ni en wrangler.jsonc: la carga Saulo en el lanzamiento.

export interface EnvConversiones {
  CONVERSIONS_ENABLED?: string;
  META_CAPI_TOKEN?: string;
  META_PIXEL_ID?: string;
  META_GRAPH_VERSION?: string;
  GA4_API_SECRET?: string;
  GA4_MEASUREMENT_ID?: string;
}

export type EventoConversion = "calificado" | "ganado";
export type LeadConversion = { id: string; phone: string; visitorId?: string | null; montoCop?: number | null };
type FetchFn = (input: string, init?: RequestInit) => Promise<Response>;

async function sha256Hex(texto: string): Promise<string> {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(texto));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function texto(v: unknown): string {
  return typeof v === "string" ? v.trim() : "";
}

async function reservar(db: D1Database, leadId: string, evento: string, destino: string): Promise<boolean> {
  const r = await db
    .prepare("INSERT OR IGNORE INTO conversiones_enviadas (lead_id, evento, destino, estado) VALUES (?, ?, ?, 'pendiente')")
    .bind(leadId, evento, destino)
    .run();
  return (r.meta.changes ?? 0) > 0;
}

async function marcar(db: D1Database, leadId: string, evento: string, destino: string, estado: string, respuesta: string | null) {
  await db
    .prepare("UPDATE conversiones_enviadas SET estado = ?, respuesta = ? WHERE lead_id = ? AND evento = ? AND destino = ?")
    .bind(estado, respuesta, leadId, evento, destino)
    .run();
}

async function enviar(
  db: D1Database,
  lead: LeadConversion,
  evento: EventoConversion,
  destino: "meta" | "ga4",
  url: string | null,
  cuerpo: () => Promise<unknown>,
  fetchFn: FetchFn,
): Promise<void> {
  if (!(await reservar(db, lead.id, evento, destino))) return;
  if (!url) {
    await marcar(db, lead.id, evento, destino, "omitido", null);
    return;
  }
  try {
    const res = await fetchFn(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(await cuerpo()),
    });
    await marcar(db, lead.id, evento, destino, res.ok ? "enviado" : "error", String(res.status));
  } catch (e) {
    await marcar(db, lead.id, evento, destino, "error", (e instanceof Error ? e.message : String(e)).slice(0, 200));
  }
}

export async function enviarConversion(
  env: EnvConversiones,
  db: D1Database,
  lead: LeadConversion,
  evento: EventoConversion,
  fetchFn: FetchFn = fetch,
): Promise<void> {
  if (env.CONVERSIONS_ENABLED !== "true") return;
  const ganado = evento === "ganado";
  const monto = typeof lead.montoCop === "number" ? lead.montoCop : null;

  const token = texto(env.META_CAPI_TOKEN);
  const pixel = texto(env.META_PIXEL_ID);
  const version = texto(env.META_GRAPH_VERSION);
  const urlMeta =
    token && pixel && version
      ? `https://graph.facebook.com/${version}/${pixel}/events?access_token=${encodeURIComponent(token)}`
      : null;
  await enviar(
    db,
    lead,
    evento,
    "meta",
    urlMeta,
    async () => ({
      data: [
        {
          event_name: ganado ? "Purchase" : "Lead",
          event_time: Math.floor(Date.now() / 1000),
          action_source: "system_generated",
          event_id: `${lead.id}:${evento}`,
          user_data: { ph: [await sha256Hex(lead.phone.replace(/\D/g, ""))] },
          custom_data: ganado ? { currency: "COP", value: monto ?? 0 } : {},
        },
      ],
    }),
    fetchFn,
  );

  const medicion = texto(env.GA4_MEASUREMENT_ID);
  const secreto = texto(env.GA4_API_SECRET);
  const urlGa4 =
    medicion && secreto
      ? `https://www.google-analytics.com/mp/collect?measurement_id=${encodeURIComponent(medicion)}&api_secret=${encodeURIComponent(secreto)}`
      : null;
  await enviar(
    db,
    lead,
    evento,
    "ga4",
    urlGa4,
    async () => ({
      client_id: lead.visitorId ?? `lead.${lead.id}`,
      events: [
        {
          name: ganado ? "close_convert_lead" : "qualify_lead",
          params: { currency: "COP", value: monto ?? 0, lead_id: lead.id },
        },
      ],
    }),
    fetchFn,
  );
}

/** Lee el lead de D1 y envía la conversión. Nunca lanza (corre en ctx.waitUntil). */
export async function enviarConversionDeLead(
  envWorker: object,
  db: D1Database,
  leadId: string,
  evento: EventoConversion,
  fetchFn: FetchFn = fetch,
): Promise<void> {
  // El Env del Worker no declara estas variables: se leen como EnvConversiones.
  const env = envWorker as EnvConversiones;
  if (env.CONVERSIONS_ENABLED !== "true") return;
  try {
    const fila = await db
      .prepare("SELECT id, phone, visitor_id, monto_cop FROM leads WHERE id = ?")
      .bind(leadId)
      .first<{ id: string; phone: string; visitor_id: string | null; monto_cop: number | null }>();
    if (!fila) return;
    await enviarConversion(env, db, { id: fila.id, phone: fila.phone, visitorId: fila.visitor_id, montoCop: fila.monto_cop }, evento, fetchFn);
  } catch (e) {
    console.error("[conversiones]", e instanceof Error ? e.message : e);
  }
}
