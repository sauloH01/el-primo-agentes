// Paso 16: GET hoy, marketing (con experimentos) y exportación CSV.
import { beforeAll, describe, expect, it } from "vitest";
import { env, exports } from "cloudflare:workers";
import { CABECERA_EVENTOS_CSV, CABECERA_LEADS_CSV, celdaCsv } from "../src/lecturas";

const TOKEN = "test-admin-token";

function admin(ruta: string, token = TOKEN): Promise<Response> {
  return exports.default.fetch(`https://agente.prueba${ruta}`, { headers: { Authorization: `Bearer ${token}` } });
}

async function lead(id: string, campos: Record<string, string | number | null> = {}) {
  const fila: Record<string, string | number | null> = {
    id,
    phone: `+57${Math.floor(3000000000 + Math.random() * 99999999)}`,
    name: `Lead ${id}`,
    ...campos,
  };
  const cols = Object.keys(fila);
  const vals = Object.values(fila);
  await env.DB.prepare(`INSERT INTO leads (${cols.join(",")}) VALUES (${cols.map(() => "?").join(",")})`).bind(...vals).run();
}

async function mensaje(leadId: string, direccion: "in" | "out", hace: string) {
  await env.DB.prepare("INSERT INTO messages (lead_id, direction, body, created_at) VALUES (?, ?, 'x', datetime('now', ?))")
    .bind(leadId, direccion, hace)
    .run();
}

async function evento(sesion: string, tipo: string, extra: Record<string, string | null> = {}) {
  const cols = ["session_id", "tipo", ...Object.keys(extra)];
  await env.DB.prepare(`INSERT INTO web_events (${cols.join(",")}) VALUES (${cols.map(() => "?").join(",")})`)
    .bind(sesion, tipo, ...Object.values(extra))
    .run();
}

type Hoy = Record<"nuevos" | "sinResponder" | "seguimientosVencidos", { id: string }[]>;
const ids = (xs: { id: string }[]) => xs.map((x) => x.id);

beforeAll(async () => {
  // Hoy
  await lead("hoy-nuevo");
  await lead("hoy-nuevo-contactado", { contactado_en: "2026-01-01 00:00:00" });
  await lead("hoy-sin-responder", { stage: "en_proceso" });
  await mensaje("hoy-sin-responder", "in", "-3 hours");
  await lead("hoy-respondido", { stage: "en_proceso" });
  await mensaje("hoy-respondido", "in", "-3 hours");
  await mensaje("hoy-respondido", "out", "-170 minutes");
  await lead("hoy-reciente", { stage: "en_proceso" });
  await mensaje("hoy-reciente", "in", "-30 minutes");
  await lead("hoy-ganado-sin-responder", { stage: "ganado" });
  await mensaje("hoy-ganado-sin-responder", "in", "-5 hours");
  await lead("hoy-vencido", { stage: "cotizado", proximo_seguimiento: "2020-01-01 13:00:00" });
  await lead("hoy-futuro", { stage: "cotizado", proximo_seguimiento: "2099-01-01 13:00:00" });
  await lead("hoy-perdido-vencido", { stage: "perdido", proximo_seguimiento: "2020-01-01 13:00:00" });

  // Marketing: campaña y origen propios de esta prueba
  await evento("mk-sesion-0001", "page_view", { ruta: "/carpinteria-en-melgar", utm_source: "mkfuente", utm_medium: "cpc", utm_campaign: "mk-campana" });
  await evento("mk-sesion-0001", "page_view", { ruta: "/contacto", utm_source: "mkfuente", utm_medium: "cpc", utm_campaign: "mk-campana" });
  await evento("mk-sesion-0002", "page_view", { ruta: "/carpinteria-en-melgar", utm_source: "mkfuente", utm_medium: "cpc", utm_campaign: "mk-campana" });
  await lead("mk-lead-1", { stage: "ganado", monto_cop: 40000000, first_touch_source: "mkfuente", first_touch_medium: "cpc", first_touch_campaign: "mk-campana", first_touch_landing_path: "/carpinteria-en-melgar" });
  await lead("mk-lead-2", { stage: "calificado", first_touch_source: "mkfuente", first_touch_medium: "cpc", first_touch_campaign: "mk-campana" });
  await lead("mk-lead-3", { stage: "nuevo", first_touch_source: "mkfuente", first_touch_medium: "cpc", first_touch_campaign: "mk-campana" });

  // Experimentos
  await evento("ex-sesion-c001", "page_view", { variante: "cta_hero:control" });
  await evento("ex-sesion-c002", "page_view", { variante: "cta_hero:control" });
  await evento("ex-sesion-c002", "whatsapp_click", { variante: "cta_hero:control" });
  await evento("ex-sesion-b001", "page_view", { variante: "cta_hero:b" });
  await evento("ex-sesion-b001", "form_submit", { variante: "cta_hero:b" });
  await evento("ex-sesion-b002", "page_view", { variante: "cta_hero:b" });
  await evento("ex-sesion-b003", "page_view", { variante: "cta_hero:b" });

  // CSV
  await lead("csv-formula", { name: "=HYPERLINK(\"x\")", city: "Melgar, Tolima" });
  await evento("csv-sesion-01", "page_view", { ruta: "/", referrer: "@malo" });
});

describe("GET /api/admin/hoy", () => {
  it("devuelve nuevos, sin responder y seguimientos vencidos con sus reglas", async () => {
    const res = await admin("/api/admin/hoy");
    expect(res.status).toBe(200);
    const hoy = (await res.json()) as Hoy & { generadoEn: string };
    expect(ids(hoy.nuevos)).toContain("hoy-nuevo");
    expect(ids(hoy.nuevos)).not.toContain("hoy-nuevo-contactado");
    expect(ids(hoy.sinResponder)).toContain("hoy-sin-responder");
    expect(ids(hoy.sinResponder)).not.toContain("hoy-respondido");
    expect(ids(hoy.sinResponder)).not.toContain("hoy-reciente");
    expect(ids(hoy.sinResponder)).not.toContain("hoy-ganado-sin-responder");
    expect(ids(hoy.seguimientosVencidos)).toContain("hoy-vencido");
    expect(ids(hoy.seguimientosVencidos)).not.toContain("hoy-futuro");
    expect(ids(hoy.seguimientosVencidos)).not.toContain("hoy-perdido-vencido");
    const v = (hoy.seguimientosVencidos as Record<string, unknown>[]).find((x) => x.id === "hoy-vencido")!;
    expect(Object.keys(v).sort()).toEqual(
      ["city", "createdAt", "id", "name", "phone", "projectType", "proximoSeguimiento", "source", "stage", "ultimoMensajeEntranteEn"].sort(),
    );
    expect(typeof hoy.generadoEn).toBe("string");
  });
});

describe("GET /api/admin/marketing", () => {
  it("agrega visitas y leads por origen, página de entrada y campaña", async () => {
    const res = await admin("/api/admin/marketing?dias=30");
    expect(res.status).toBe(200);
    const m = (await res.json()) as Record<string, Record<string, unknown>[]> & { dias: number };
    expect(m.dias).toBe(30);
    const esperado = { visitas: 2, leads: 3, calificados: 2, ganados: 1, montoGanadoCop: 40000000 };
    expect(m.porOrigen.find((f) => f.clave === "mkfuente / cpc")).toEqual({ clave: "mkfuente / cpc", ...esperado });
    expect(m.porCampana.find((f) => f.clave === "mk-campana")).toEqual({ clave: "mk-campana", ...esperado });
    expect(m.porPaginaEntrada.find((f) => f.clave === "/carpinteria-en-melgar")).toMatchObject({ visitas: 2, leads: 1, ganados: 1 });
  });

  it("una fila por variante con visitantes y conversiones", async () => {
    const m = (await (await admin("/api/admin/marketing")).json()) as { experimentos: Record<string, unknown>[] };
    expect(m.experimentos).toEqual(
      expect.arrayContaining([
        { experimento: "cta_hero", variante: "control", visitantes: 2, conversiones: 1 },
        { experimento: "cta_hero", variante: "b", visitantes: 3, conversiones: 1 },
      ]),
    );
  });

  it("dias fuera de 7/30/90 → 400 dias_invalido", async () => {
    const res = await admin("/api/admin/marketing?dias=15");
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "dias_invalido" });
  });
});

describe("exportación CSV", () => {
  it("leads.csv: text/csv y la cabecera literal", async () => {
    const res = await admin("/api/admin/export/leads.csv");
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("text/csv; charset=utf-8");
    const texto = await res.text();
    const [primera, ...resto] = texto.split(/\r?\n/);
    expect(primera).toBe(
      "id,nombre,telefono,ciudad,tipo_proyecto,etapa,origen,monto_cop,fecha_entrega,motivo_perdida,first_touch_source,first_touch_medium,first_touch_campaign,first_touch_landing_path,last_touch_source,last_touch_medium,last_touch_campaign,creado_en",
    );
    expect(primera).toBe(CABECERA_LEADS_CSV);
    const fila = resto.find((l) => l.startsWith("csv-formula,"))!;
    expect(fila).toContain(`"'=HYPERLINK(""x"")"`);
    expect(fila).toContain('"Melgar, Tolima"');
  });

  it("eventos.csv empieza con su cabecera y escapa fórmulas", async () => {
    const res = await admin("/api/admin/export/eventos.csv?dias=365");
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("text/csv; charset=utf-8");
    const texto = await res.text();
    expect(texto.split(/\r?\n/)[0]).toBe(
      "id,visitor_id,session_id,tipo,ruta,referrer,utm_source,utm_medium,utm_campaign,utm_content,utm_term,gclid,fbclid,variante,datos_json,creado_en",
    );
    expect(texto.split(/\r?\n/)[0]).toBe(CABECERA_EVENTOS_CSV);
    expect(texto).toContain(",csv-sesion-01,page_view,/,'@malo,");
    expect((await admin("/api/admin/export/eventos.csv?dias=15")).status).toBe(400);
  });

  it("celdaCsv: prefijo ' para = + - @ y comillas para coma, comilla y salto", () => {
    expect(celdaCsv("=1+1")).toBe("'=1+1");
    expect(celdaCsv("+57300")).toBe("'+57300");
    expect(celdaCsv("-2")).toBe("'-2");
    expect(celdaCsv("@x")).toBe("'@x");
    expect(celdaCsv("a,b")).toBe('"a,b"');
    expect(celdaCsv('di "hola"')).toBe('"di ""hola"""');
    expect(celdaCsv("a\nb")).toBe('"a\nb"');
    expect(celdaCsv(null)).toBe("");
    expect(celdaCsv(42)).toBe("42");
  });
});

describe("autorización", () => {
  it("sin Bearer válido todas responden 401", async () => {
    for (const ruta of ["/api/admin/hoy", "/api/admin/marketing", "/api/admin/export/leads.csv", "/api/admin/export/eventos.csv"]) {
      expect((await admin(ruta, "malo")).status).toBe(401);
    }
  });
});
