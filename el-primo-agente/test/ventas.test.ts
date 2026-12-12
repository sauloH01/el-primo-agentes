// Paso 14: PATCH …/etapa (ganado/perdido), contactado, seguimiento y etapaTrasAgente.
import { beforeAll, describe, expect, it } from "vitest";
import { env, exports } from "cloudflare:workers";
import { etapaTrasAgente } from "../src/ventas";
import type { Stage } from "../src/types";

const TOKEN = "test-admin-token";

function admin(ruta: string, metodo: string, cuerpo?: unknown): Promise<Response> {
  return exports.default.fetch(`https://agente.prueba${ruta}`, {
    method: metodo,
    headers: { Authorization: `Bearer ${TOKEN}`, "Content-Type": "application/json", "X-Actor": "saulo" },
    body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo),
  });
}

type Fila = Record<string, string | number | null>;
async function lead(id: string): Promise<Fila> {
  const f = await env.DB.prepare("SELECT * FROM leads WHERE id = ?").bind(id).first<Fila>();
  if (!f) throw new Error("sin lead");
  return f;
}

beforeAll(async () => {
  for (let i = 1; i <= 6; i++) {
    await env.DB.prepare("INSERT OR IGNORE INTO leads (id, phone, name) VALUES (?, ?, ?)").bind(`lead-ventas-${i}`, `+57300000140${i}`, `Ventas ${i}`).run();
  }
});

describe("PATCH /api/admin/leads/:id/etapa", () => {
  it("ganado con monto y fecha de entrega deja las columnas de venta y cerrado_en", async () => {
    const res = await admin("/api/admin/leads/lead-ventas-1/etapa", "PATCH", { etapa: "ganado", montoCop: 42000000, fechaEntrega: "2027-02-15" });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, etapa: "ganado" });
    const f = await lead("lead-ventas-1");
    expect(f).toMatchObject({ stage: "ganado", monto_cop: 42000000, fecha_entrega: "2027-02-15", qualification: "calificado" });
    expect(f.cerrado_en).not.toBeNull();
    const ev = await env.DB.prepare("SELECT type FROM events WHERE lead_id = ? AND type = 'stage_change'").bind("lead-ventas-1").first();
    expect(ev).not.toBeNull();
    const aud = await env.DB.prepare("SELECT accion FROM audit_log WHERE lead_id = ?").bind("lead-ventas-1").first<{ accion: string }>();
    expect(aud?.accion).toBe("PATCH etapa");
  });

  it("ganado sin monto entero positivo → 400 monto_requerido; sin fecha válida → 400 fecha_entrega_invalida", async () => {
    for (const montoCop of [undefined, 0, -5, 12.5, "42000000"]) {
      const r = await admin("/api/admin/leads/lead-ventas-2/etapa", "PATCH", { etapa: "ganado", montoCop, fechaEntrega: "2027-02-15" });
      expect(r.status).toBe(400);
      expect(await r.json()).toEqual({ error: "monto_requerido" });
    }
    for (const fechaEntrega of [undefined, "15/02/2027", "2027-02-30"]) {
      const r = await admin("/api/admin/leads/lead-ventas-2/etapa", "PATCH", { etapa: "ganado", montoCop: 1000, fechaEntrega });
      expect(r.status).toBe(400);
      expect(await r.json()).toEqual({ error: "fecha_entrega_invalida" });
    }
    expect((await lead("lead-ventas-2")).stage).not.toBe("ganado");
  });

  it("perdido valida el motivo y exige texto con otro", async () => {
    const r1 = await admin("/api/admin/leads/lead-ventas-3/etapa", "PATCH", { etapa: "perdido", motivo: "caro" });
    expect(r1.status).toBe(400);
    expect(await r1.json()).toEqual({ error: "motivo_invalido" });
    const r2 = await admin("/api/admin/leads/lead-ventas-3/etapa", "PATCH", { etapa: "perdido", motivo: "otro", motivoTexto: "  " });
    expect(r2.status).toBe(400);
    expect(await r2.json()).toEqual({ error: "motivo_texto_requerido" });
    const r3 = await admin("/api/admin/leads/lead-ventas-3/etapa", "PATCH", { etapa: "perdido", motivo: "otro", motivoTexto: "Se mudó" });
    expect(r3.status).toBe(200);
    const f = await lead("lead-ventas-3");
    expect(f).toMatchObject({ stage: "perdido", motivo_perdida: "otro", motivo_texto: "Se mudó" });
    expect(f.cerrado_en).not.toBeNull();
  });

  it("etapa desconocida → 400 etapa_invalida; id inexistente → 404 not_found", async () => {
    const r1 = await admin("/api/admin/leads/lead-ventas-4/etapa", "PATCH", { etapa: "archivado" });
    expect(r1.status).toBe(400);
    expect(await r1.json()).toEqual({ error: "etapa_invalida" });
    const r2 = await admin("/api/admin/leads/no-existe/etapa", "PATCH", { etapa: "calificado" });
    expect(r2.status).toBe(404);
    expect(await r2.json()).toEqual({ error: "not_found" });
  });

  it("calificado pone qualification calificado sin columnas de cierre", async () => {
    const r = await admin("/api/admin/leads/lead-ventas-4/etapa", "PATCH", { etapa: "calificado" });
    expect(r.status).toBe(200);
    expect(await lead("lead-ventas-4")).toMatchObject({ stage: "calificado", qualification: "calificado", cerrado_en: null });
  });
});

describe("contactado y seguimiento", () => {
  it("POST contactado pone contactado_en y POST seguimiento la fecha a las 13:00 UTC", async () => {
    const r1 = await admin("/api/admin/leads/lead-ventas-5/contactado", "POST", {});
    expect(r1.status).toBe(200);
    const r2 = await admin("/api/admin/leads/lead-ventas-5/seguimiento", "POST", { fecha: "2027-01-10" });
    expect(r2.status).toBe(200);
    const f = await lead("lead-ventas-5");
    expect(f.contactado_en).not.toBeNull();
    expect(f.proximo_seguimiento).toBe("2027-01-10 13:00:00");
  });

  it("fecha inválida → 400 fecha_invalida; lead inexistente → 404", async () => {
    for (const fecha of [undefined, "", "2027-13-01", "mañana"]) {
      const r = await admin("/api/admin/leads/lead-ventas-6/seguimiento", "POST", { fecha });
      expect(r.status).toBe(400);
      expect(await r.json()).toEqual({ error: "fecha_invalida" });
    }
    expect((await admin("/api/admin/leads/no-existe/contactado", "POST", {})).status).toBe(404);
  });
});

describe("compatibilidad", () => {
  it("POST …/stage heredado sigue rechazando ganado con invalid_stage", async () => {
    const r = await admin("/api/admin/leads/lead-ventas-6/stage", "POST", { stage: "ganado" });
    expect(r.status).toBe(400);
    expect(await r.json()).toEqual({ error: "invalid_stage" });
  });

  it("etapaTrasAgente conserva ganado y perdido frente a cualquier propuesta", () => {
    const propuestas: Stage[] = ["nuevo", "en_proceso", "calificado", "cotizado", "rechazado"];
    for (const p of propuestas) {
      expect(etapaTrasAgente("ganado", p)).toBe("ganado");
      expect(etapaTrasAgente("perdido", p)).toBe("perdido");
      expect(etapaTrasAgente("en_proceso", p)).toBe(p);
    }
  });
});

describe("un lead cerrado en el panel no se reabre", () => {
  it("el aviso de cierre del closer deja ganado y perdido como están", async () => {
    for (const [id, telefono, etapa] of [
      ["lead-cerrado-closer-1", "+573000001501", "ganado"],
      ["lead-cerrado-closer-2", "+573000001502", "perdido"],
    ] as const) {
      await env.DB.prepare("INSERT OR IGNORE INTO leads (id, phone, name, stage) VALUES (?, ?, ?, ?)").bind(id, telefono, "Cerrado", etapa).run();
      const res = await exports.default.fetch("https://agente.prueba/api/closer-event", {
        method: "POST",
        headers: { "X-Secret": "secreto-prueba-closer", "Content-Type": "application/json" },
        body: JSON.stringify({ phone: telefono, tipo: "cierre" }),
      });
      expect(res.status).toBe(200);
      expect((await lead(id)).stage).toBe(etapa);
    }
  });

  it("el aviso de cierre sí pasa a cotizado un lead abierto", async () => {
    await env.DB.prepare("INSERT OR IGNORE INTO leads (id, phone, name, stage) VALUES (?, ?, ?, 'calificado')").bind("lead-abierto-closer", "+573000001503", "Abierto").run();
    const res = await exports.default.fetch("https://agente.prueba/api/closer-event", {
      method: "POST",
      headers: { "X-Secret": "secreto-prueba-closer", "Content-Type": "application/json" },
      body: JSON.stringify({ phone: "+573000001503", tipo: "cierre" }),
    });
    expect(res.status).toBe(200);
    expect((await lead("lead-abierto-closer")).stage).toBe("cotizado");
  });
});
