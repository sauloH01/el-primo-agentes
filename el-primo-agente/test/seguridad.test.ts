// Paso 4: CORS por lista de orígenes en /landing-lead e idempotencia del webhook de Twilio.
import { describe, expect, it } from "vitest";
import { env, exports } from "cloudflare:workers";
import worker from "../src/index";
import { origenPermitido } from "../src/seguridad";

const PROPIO = "https://www.carpinteriaelprimo.com";
let ipSecuencia = 0;

function payload(telefono: string) {
  return {
    nombre: "Prueba CORS",
    zona: "Silvania",
    tipo: "Cocina Integral",
    presupuesto: "$30M - $60M",
    mensaje: "",
    website: "",
    telefono,
    condominio: "",
    quienRecibe: "",
    fechaObjetivo: "En 1-2 meses",
    source: "landing_contacto_page",
    utm_source: "",
    utm_medium: "",
    utm_campaign: "",
    utm_content: "",
    utm_term: "",
  };
}

function postLanding(telefono: string, origen?: string): Promise<Response> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    "CF-Connecting-IP": `10.4.0.${++ipSecuencia}`,
  };
  if (origen) headers.Origin = origen;
  return exports.default.fetch("https://agente.prueba/landing-lead", {
    method: "POST",
    headers,
    body: JSON.stringify(payload(telefono)),
  });
}

async function contarLeads(telefono: string): Promise<number> {
  const r = await env.DB.prepare("SELECT count(*) AS n FROM leads WHERE phone = ?").bind(telefono).first<{ n: number }>();
  return r?.n ?? 0;
}

describe("CORS de /landing-lead", () => {
  it("OPTIONS desde el dominio propio devuelve su origen y Vary: Origin", async () => {
    const res = await exports.default.fetch("https://agente.prueba/landing-lead", {
      method: "OPTIONS",
      headers: { Origin: PROPIO },
    });
    expect(res.status).toBe(204);
    expect(res.headers.get("Access-Control-Allow-Origin")).toBe(PROPIO);
    expect(res.headers.get("Vary")).toBe("Origin");
  });

  it("POST desde el dominio propio responde con su origen, nunca *", async () => {
    const res = await postLanding("3000000041", PROPIO);
    expect(res.status).toBe(200);
    expect(res.headers.get("Access-Control-Allow-Origin")).toBe(PROPIO);
    expect(res.headers.get("Vary")).toBe("Origin");
  });

  it("POST desde un origen ajeno responde 403 sin escribir el lead", async () => {
    const res = await postLanding("3000000042", "https://sitio-ajeno.example");
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: "origen_no_permitido" });
    expect(await contarLeads("+573000000042")).toBe(0);
  });

  it("POST sin Origin sigue aceptándose con el payload actual", async () => {
    const res = await postLanding("3000000043");
    expect(res.status).toBe(200);
    const cuerpo = (await res.json()) as { ok: boolean; leadId: string };
    expect(cuerpo.ok).toBe(true);
    expect(typeof cuerpo.leadId).toBe("string");
    expect(res.headers.get("Access-Control-Allow-Origin")).toBeNull();
  });

  it("acepta las vistas previas de Vercel del proyecto y rechaza imitaciones", () => {
    expect(origenPermitido("https://carpinteriaelprimo-kwb24g3il-saulo-hernandez-s-projects.vercel.app")).toBe(true);
    expect(origenPermitido("https://carpinteriaelprimo-git-nivel-maximo-saulo-hernandez-s-projects.vercel.app")).toBe(true);
    expect(origenPermitido("https://carpinteriaelprimo-evil.vercel.app")).toBe(false);
    expect(origenPermitido("https://carpinteriaelprimo-abc123-otro-equipo.vercel.app")).toBe(false);
    expect(origenPermitido("https://carpinteriaelprimo.vercel.app.evil.com")).toBe(false);
    expect(origenPermitido(null)).toBe(false);
  });
});

describe("idempotencia del webhook de WhatsApp", () => {
  const ctx = { waitUntil() {}, passThroughOnException() {} } as unknown as ExecutionContext;

  function webhook(sid: string, from: string): Promise<Response> {
    const body = new URLSearchParams({ MessageSid: sid, From: from, Body: "" });
    const req = new Request("https://agente.prueba/whatsapp/webhook", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: body.toString(),
    });
    return worker.fetch(req, { ...env, SKIP_TWILIO_VALIDATION: "1" } as never, ctx);
  }

  it("un MessageSid nuevo con Body vacío queda registrado una sola vez", async () => {
    const res = await webhook("SM-prueba-nuevo-1", "whatsapp:+573000000091");
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("<Response></Response>");
    const fila = await env.DB.prepare("SELECT count(*) AS n FROM webhook_procesados WHERE message_sid = ?")
      .bind("SM-prueba-nuevo-1")
      .first<{ n: number }>();
    expect(fila?.n).toBe(1);
  });

  it("un MessageSid ya registrado responde TwiML vacío sin crear lead ni mensaje", async () => {
    await env.DB.prepare("INSERT INTO webhook_procesados (message_sid) VALUES (?)").bind("SM-prueba-repetido").run();
    const res = await webhook("SM-prueba-repetido", "whatsapp:+573000000092");
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("<Response></Response>");
    expect(await contarLeads("+573000000092")).toBe(0);
    const msgs = await env.DB.prepare(
      "SELECT count(*) AS n FROM messages m JOIN leads l ON l.id = m.lead_id WHERE l.phone = ?",
    )
      .bind("+573000000092")
      .first<{ n: number }>();
    expect(msgs?.n).toBe(0);
  });
});
