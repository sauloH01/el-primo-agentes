// Paso 15: conversiones de servidor con interruptor. fetchFn falso: nunca red real.
import { beforeAll, describe, expect, it } from "vitest";
import { env } from "cloudflare:workers";
import { enviarConversion, type EnvConversiones, type LeadConversion } from "../src/conversiones";

type Llamada = { url: string; cuerpo: Record<string, unknown> };

function fetchFalso(status = 200) {
  const llamadas: Llamada[] = [];
  const fn = async (url: string, init?: RequestInit) => {
    llamadas.push({ url, cuerpo: JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown> });
    return new Response(null, { status });
  };
  return { llamadas, fn };
}

const ACTIVO: EnvConversiones = {
  CONVERSIONS_ENABLED: "true",
  META_CAPI_TOKEN: "token-prueba-meta",
  META_PIXEL_ID: "123456",
  META_GRAPH_VERSION: "vPRUEBA",
  GA4_API_SECRET: "secreto-prueba-ga4",
  GA4_MEASUREMENT_ID: "G-PRUEBA",
};

async function filas(leadId: string) {
  const r = await env.DB.prepare("SELECT evento, destino, estado, respuesta FROM conversiones_enviadas WHERE lead_id = ? ORDER BY destino")
    .bind(leadId)
    .all<{ evento: string; destino: string; estado: string; respuesta: string | null }>();
  return r.results;
}

async function sha256Hex(t: string) {
  const b = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(t));
  return [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");
}

beforeAll(async () => {
  for (let i = 1; i <= 5; i++) {
    await env.DB.prepare("INSERT OR IGNORE INTO leads (id, phone, name) VALUES (?, ?, ?)").bind(`lead-conv-${i}`, `+57300000150${i}`, `Conv ${i}`).run();
  }
});

describe("enviarConversion", () => {
  it("con el interruptor apagado no pide nada ni escribe filas", async () => {
    const { llamadas, fn } = fetchFalso();
    for (const v of [undefined, "false", "TRUE", "1"]) {
      await enviarConversion({ ...ACTIVO, CONVERSIONS_ENABLED: v }, env.DB, { id: "lead-conv-1", phone: "+573000001501", montoCop: 5 }, "ganado", fn);
    }
    expect(llamadas).toHaveLength(0);
    expect(await filas("lead-conv-1")).toHaveLength(0);
  });

  it("ganado envía Purchase a Meta (teléfono en SHA-256) y close_convert_lead a GA4", async () => {
    const { llamadas, fn } = fetchFalso();
    const lead: LeadConversion = { id: "lead-conv-2", phone: "+57 300 000 1502", montoCop: 42000000, visitorId: "vis-abc" };
    await enviarConversion(ACTIVO, env.DB, lead, "ganado", fn);
    expect(llamadas).toHaveLength(2);
    const meta = llamadas.find((l) => l.url.startsWith("https://graph.facebook.com/"))!;
    expect(meta.url.startsWith("https://graph.facebook.com/vPRUEBA/123456/events?access_token=")).toBe(true);
    const dato = (meta.cuerpo.data as Record<string, unknown>[])[0];
    expect(dato.event_name).toBe("Purchase");
    expect(dato.event_id).toBe("lead-conv-2:ganado");
    expect(dato.action_source).toBe("system_generated");
    expect(dato.custom_data).toEqual({ currency: "COP", value: 42000000 });
    expect((dato.user_data as { ph: string[] }).ph).toEqual([await sha256Hex("573000001502")]);
    const ga4 = llamadas.find((l) => l.url.startsWith("https://www.google-analytics.com/mp/collect"))!;
    expect(ga4.url).toContain("measurement_id=G-PRUEBA");
    expect(ga4.cuerpo.client_id).toBe("vis-abc");
    expect(ga4.cuerpo.events).toEqual([{ name: "close_convert_lead", params: { currency: "COP", value: 42000000, lead_id: "lead-conv-2" } }]);
    expect((await filas("lead-conv-2")).map((f) => [f.destino, f.estado, f.respuesta])).toEqual([
      ["ga4", "enviado", "200"],
      ["meta", "enviado", "200"],
    ]);
  });

  it("calificado envía Lead a Meta y qualify_lead a GA4 (client_id lead.<id> sin visitante)", async () => {
    const { llamadas, fn } = fetchFalso();
    await enviarConversion(ACTIVO, env.DB, { id: "lead-conv-3", phone: "+573000001503" }, "calificado", fn);
    const meta = llamadas.find((l) => l.url.includes("graph.facebook.com"))!;
    expect((meta.cuerpo.data as Record<string, unknown>[])[0]).toMatchObject({ event_name: "Lead", custom_data: {} });
    const ga4 = llamadas.find((l) => l.url.includes("google-analytics.com"))!;
    expect(ga4.cuerpo.client_id).toBe("lead.lead-conv-3");
    expect((ga4.cuerpo.events as { name: string }[])[0].name).toBe("qualify_lead");
  });

  it("el mismo lead y evento no se envía dos veces", async () => {
    const { llamadas, fn } = fetchFalso();
    const lead = { id: "lead-conv-4", phone: "+573000001504", montoCop: 1000 };
    await enviarConversion(ACTIVO, env.DB, lead, "ganado", fn);
    await enviarConversion(ACTIVO, env.DB, lead, "ganado", fn);
    expect(llamadas).toHaveLength(2);
  });

  it("sin variables de Meta guarda omitido para meta y envía igual a GA4; un 500 queda como error", async () => {
    const { llamadas, fn } = fetchFalso(500);
    await enviarConversion({ ...ACTIVO, META_GRAPH_VERSION: "" }, env.DB, { id: "lead-conv-5", phone: "+573000001505" }, "calificado", fn);
    expect(llamadas).toHaveLength(1);
    expect(llamadas[0].url).toContain("google-analytics.com");
    expect((await filas("lead-conv-5")).map((f) => [f.destino, f.estado])).toEqual([
      ["ga4", "error"],
      ["meta", "omitido"],
    ]);
  });
});

