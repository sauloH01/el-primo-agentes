// Paso 11: /landing-lead sigue igual y además guarda primer y último toque.
import { describe, expect, it } from "vitest";
import { env, exports } from "cloudflare:workers";

let ipSecuencia = 0;

function payloadBase(telefono: string): Record<string, string> {
  return {
    nombre: "Prueba Atribución",
    zona: "Melgar",
    tipo: "Cocina Integral",
    presupuesto: "$30M - $60M",
    mensaje: "Casa de campo",
    website: "",
    telefono,
    condominio: "",
    quienRecibe: "El mayordomo",
    fechaObjetivo: "En 1-2 meses",
    source: "landing_contacto_page",
    utm_source: "",
    utm_medium: "",
    utm_campaign: "",
    utm_content: "",
    utm_term: "",
  };
}

function postLanding(cuerpo: Record<string, string>): Promise<Response> {
  return exports.default.fetch("https://agente.prueba/landing-lead", {
    method: "POST",
    headers: { "Content-Type": "application/json", "CF-Connecting-IP": `10.11.0.${++ipSecuencia}` },
    body: JSON.stringify(cuerpo),
  });
}

type FilaLead = Record<string, string | null>;
async function leadPorTelefono(telefono: string): Promise<FilaLead> {
  const fila = await env.DB.prepare("SELECT * FROM leads WHERE phone = ?").bind(telefono).first<FilaLead>();
  if (!fila) throw new Error("lead no encontrado");
  return fila;
}

describe("POST /landing-lead — atribución", () => {
  it("el payload actual responde 200 {ok,leadId} y guarda el lead con source='landing'", async () => {
    const res = await postLanding(payloadBase("3001110001"));
    expect(res.status).toBe(200);
    const cuerpo = (await res.json()) as { ok: boolean; leadId: string };
    expect(cuerpo.ok).toBe(true);
    expect(typeof cuerpo.leadId).toBe("string");
    const lead = await leadPorTelefono("+573001110001");
    expect(lead.id).toBe(cuerpo.leadId);
    expect(lead.source).toBe("landing");
    expect(lead.first_touch_source).toBeNull();
    expect(lead.visitor_id).toBeNull();
  });

  it("guarda visitor_id, first_touch_* y last_touch_* en sus columnas", async () => {
    const res = await postLanding({
      ...payloadBase("3001110002"),
      visitor_id: "vis-123",
      first_touch_source: "google",
      first_touch_medium: "organic",
      first_touch_campaign: "",
      first_touch_referrer: "https://www.google.com/",
      first_touch_landing_path: "/carpinteria-en-melgar",
      first_touch_gclid: "",
      first_touch_fbclid: "",
      last_touch_source: "facebook",
      last_touch_medium: "cpc",
      last_touch_campaign: "finca-2027",
      last_touch_referrer: "",
      last_touch_landing_path: "/contacto",
      last_touch_gclid: "",
      last_touch_fbclid: "fb-abc",
    });
    expect(res.status).toBe(200);
    const lead = await leadPorTelefono("+573001110002");
    expect(lead).toMatchObject({
      visitor_id: "vis-123",
      first_touch_source: "google",
      first_touch_medium: "organic",
      first_touch_campaign: null,
      first_touch_referrer: "https://www.google.com/",
      first_touch_landing_path: "/carpinteria-en-melgar",
      last_touch_source: "facebook",
      last_touch_medium: "cpc",
      last_touch_campaign: "finca-2027",
      last_touch_landing_path: "/contacto",
      last_touch_fbclid: "fb-abc",
    });
  });

  it("un segundo envío del mismo teléfono conserva el primer toque y reemplaza el último", async () => {
    await postLanding({ ...payloadBase("3001110003"), first_touch_source: "google", last_touch_source: "google" });
    const res = await postLanding({ ...payloadBase("3001110003"), first_touch_source: "instagram", last_touch_source: "facebook" });
    expect(res.status).toBe(200);
    const lead = await leadPorTelefono("+573001110003");
    expect(lead.first_touch_source).toBe("google");
    expect(lead.last_touch_source).toBe("facebook");
  });

  it("solo con utm_* los usa como primer toque (si estaba vacío) y como último", async () => {
    await postLanding({ ...payloadBase("3001110004"), utm_source: "meta", utm_medium: "paid", utm_campaign: "chinauta" });
    let lead = await leadPorTelefono("+573001110004");
    expect(lead).toMatchObject({
      first_touch_source: "meta",
      first_touch_medium: "paid",
      first_touch_campaign: "chinauta",
      last_touch_source: "meta",
      last_touch_medium: "paid",
      last_touch_campaign: "chinauta",
    });
    await postLanding({ ...payloadBase("3001110004"), utm_source: "google", utm_medium: "cpc", utm_campaign: "melgar" });
    lead = await leadPorTelefono("+573001110004");
    expect(lead.first_touch_source).toBe("meta");
    expect(lead.last_touch_source).toBe("google");
    expect(lead.last_touch_campaign).toBe("melgar");
  });

  it("recorta a 256 caracteres un valor de atribución más largo", async () => {
    await postLanding({ ...payloadBase("3001110005"), first_touch_referrer: "r".repeat(400), visitor_id: "v".repeat(300) });
    const lead = await leadPorTelefono("+573001110005");
    expect(lead.first_touch_referrer).toHaveLength(256);
    expect(lead.visitor_id).toHaveLength(256);
  });
});

describe("POST /landing-lead — presupuesto", () => {
  // Las 4 opciones actuales del formulario (landing/src/lib/serebro.ts).
  const casos: Array<[string, string, number]> = [
    ["$8M - $15M", "3001120001", 11_500_000],
    ["$15M - $30M", "3001120002", 22_500_000],
    ["$30M - $60M", "3001120003", 45_000_000],
    ["Más de $60M", "3001120004", 65_000_000],
  ];
  for (const [presupuesto, telefono, esperado] of casos) {
    it(`«${presupuesto}» se guarda como ${esperado}`, async () => {
      const res = await postLanding({ ...payloadBase(telefono), presupuesto });
      expect(res.status).toBe(200);
      const lead = await leadPorTelefono(`+57${telefono}`);
      expect(Number(lead.budget)).toBe(esperado);
    });
  }
});
