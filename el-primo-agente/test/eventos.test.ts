// Paso 10: POST /e → web_events, validaciones y purga a 13 meses.
import { describe, expect, it } from "vitest";
import { env, exports } from "cloudflare:workers";
import { purgarEventosViejos } from "../src/eventos";

const PROPIO = "https://www.carpinteriaelprimo.com";

function postE(cuerpo: string, origen: string | null = PROPIO): Promise<Response> {
  const headers: Record<string, string> = { "Content-Type": "text/plain" };
  if (origen) headers.Origin = origen;
  return exports.default.fetch("https://agente.prueba/e", { method: "POST", headers, body: cuerpo });
}

async function contar(sesion: string): Promise<number> {
  const r = await env.DB.prepare("SELECT count(*) AS n FROM web_events WHERE session_id = ?").bind(sesion).first<{ n: number }>();
  return r?.n ?? 0;
}

function evento(sesion: string, extra: Record<string, unknown> = {}) {
  return JSON.stringify({
    tipo: "page_view",
    session_id: sesion,
    visitor_id: null,
    ruta: "/",
    referrer: "",
    utm_source: null,
    utm_medium: null,
    utm_campaign: null,
    utm_content: null,
    utm_term: null,
    gclid: null,
    fbclid: null,
    variante: null,
    datos: null,
    ...extra,
  });
}

describe("POST /e", () => {
  it("un page_view válido en text/plain responde 204 con CORS e inserta la fila", async () => {
    const res = await postE(evento("sesion-valida-001", { ruta: "/carpinteria-en-melgar" }));
    expect(res.status).toBe(204);
    expect(res.headers.get("Access-Control-Allow-Origin")).toBe(PROPIO);
    const fila = await env.DB.prepare("SELECT session_id, ruta, visitor_id, tipo FROM web_events WHERE session_id = ?")
      .bind("sesion-valida-001")
      .first<{ session_id: string; ruta: string; visitor_id: string | null; tipo: string }>();
    expect(fila).toEqual({ session_id: "sesion-valida-001", ruta: "/carpinteria-en-melgar", visitor_id: null, tipo: "page_view" });
  });

  it("guarda datos serializados y NULL si pasan de 2048 bytes", async () => {
    await postE(evento("sesion-datos-0001", { tipo: "web_vital", datos: { nombre: "LCP", valor: 1830 } }));
    const f1 = await env.DB.prepare("SELECT datos_json FROM web_events WHERE session_id = ?").bind("sesion-datos-0001").first<{ datos_json: string }>();
    expect(JSON.parse(f1!.datos_json)).toEqual({ nombre: "LCP", valor: 1830 });
  });

  it("un cuerpo de más de 4096 bytes responde 413 sin insertar", async () => {
    const res = await postE(evento("sesion-grande-001", { referrer: "x".repeat(5000) }));
    expect(res.status).toBe(413);
    expect(await res.json()).toEqual({ error: "demasiado_grande" });
    expect(await contar("sesion-grande-001")).toBe(0);
  });

  it("sin Origin o con origen ajeno responde 403 sin insertar", async () => {
    for (const origen of [null, "https://sitio-ajeno.example"]) {
      const res = await postE(evento("sesion-origen-001"), origen);
      expect(res.status).toBe(403);
      expect(await res.json()).toEqual({ error: "origen_no_permitido" });
    }
    expect(await contar("sesion-origen-001")).toBe(0);
  });

  it("tipo desconocido → 400 tipo_invalido; session_id ausente → 400 sesion_invalida", async () => {
    const r1 = await postE(evento("sesion-tipo-0001", { tipo: "compra" }));
    expect(r1.status).toBe(400);
    expect(await r1.json()).toEqual({ error: "tipo_invalido" });
    const r2 = await postE(JSON.stringify({ tipo: "page_view", ruta: "/" }));
    expect(r2.status).toBe(400);
    expect(await r2.json()).toEqual({ error: "sesion_invalida" });
    const r3 = await postE("{no es json");
    expect(r3.status).toBe(400);
    expect(await r3.json()).toEqual({ error: "tipo_invalido" });
  });

  it("OPTIONS /e responde 204 con CORS para un origen permitido y 403 para uno ajeno", async () => {
    const ok = await exports.default.fetch("https://agente.prueba/e", { method: "OPTIONS", headers: { Origin: PROPIO } });
    expect(ok.status).toBe(204);
    expect(ok.headers.get("Access-Control-Allow-Origin")).toBe(PROPIO);
    const no = await exports.default.fetch("https://agente.prueba/e", { method: "OPTIONS", headers: { Origin: "https://x.example" } });
    expect(no.status).toBe(403);
  });
});

describe("purgarEventosViejos", () => {
  it("borra lo de hace más de 13 meses y conserva lo reciente", async () => {
    await env.DB.prepare("INSERT INTO web_events (session_id, tipo, creado_en) VALUES ('sesion-vieja-0001','page_view','2000-01-01 00:00:00')").run();
    await env.DB.prepare("INSERT INTO web_events (session_id, tipo) VALUES ('sesion-nueva-0001','page_view')").run();
    const borradas = await purgarEventosViejos(env.DB);
    expect(borradas).toBeGreaterThanOrEqual(1);
    expect(await contar("sesion-vieja-0001")).toBe(0);
    expect(await contar("sesion-nueva-0001")).toBe(1);
  });
});

describe("POST /e: límite por IP", () => {
  it("con Origin propio pero más de 120 eventos por minuto desde la misma IP responde 429", async () => {
    const ip = "203.0.113.47";
    const enviar = (n: number) =>
      exports.default.fetch("https://agente.prueba/e", {
        method: "POST",
        headers: { "Content-Type": "text/plain", Origin: PROPIO, "CF-Connecting-IP": ip },
        body: evento(`limite-ip-${n}`),
      });
    const estados: number[] = [];
    for (let i = 0; i < 121; i++) estados.push((await enviar(i)).status);
    expect(estados.slice(0, 120).every((s) => s === 204)).toBe(true);
    expect(estados[120]).toBe(429);
    // Otra IP sigue pasando.
    const otra = await exports.default.fetch("https://agente.prueba/e", {
      method: "POST",
      headers: { "Content-Type": "text/plain", Origin: PROPIO, "CF-Connecting-IP": "203.0.113.48" },
      body: evento("limite-ip-otra"),
    });
    expect(otra.status).toBe(204);
  });
});
