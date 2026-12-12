// Paso 9: audit_log de las escrituras 2xx del panel sobre un lead y GET /api/admin/actividad.
import { beforeAll, describe, expect, it } from "vitest";
import { env, exports } from "cloudflare:workers";

const TOKEN = "test-admin-token";
const LEAD = "lead-auditoria-1";

function admin(ruta: string, init: RequestInit & { actor?: string; token?: string } = {}): Promise<Response> {
  const headers: Record<string, string> = { Authorization: `Bearer ${init.token ?? TOKEN}`, "Content-Type": "application/json" };
  if (init.actor !== undefined) headers["X-Actor"] = init.actor;
  return exports.default.fetch(`https://agente.prueba${ruta}`, { method: init.method, body: init.body, headers });
}

async function filasDe(leadId: string) {
  const r = await env.DB.prepare("SELECT actor, accion, lead_id, detalle_json FROM audit_log WHERE lead_id = ? ORDER BY id")
    .bind(leadId)
    .all<{ actor: string; accion: string; lead_id: string; detalle_json: string }>();
  return r.results;
}

beforeAll(async () => {
  await env.DB.prepare("INSERT OR IGNORE INTO leads (id, phone, name) VALUES (?, ?, ?)").bind(LEAD, "+573000000301", "Auditoría").run();
  await env.DB.prepare("INSERT OR IGNORE INTO leads (id, phone, name) VALUES (?, ?, ?)").bind("lead-auditoria-2", "+573000000302", "Auditoría 2").run();
  await env.DB.prepare("INSERT OR IGNORE INTO leads (id, phone, name) VALUES (?, ?, ?)").bind("lead-auditoria-3", "+573000000303", "Auditoría 3").run();
});

describe("audit_log", () => {
  it("POST note 2xx con X-Actor audenar queda auditado", async () => {
    const res = await admin(`/api/admin/leads/${LEAD}/note`, { method: "POST", actor: "audenar", body: JSON.stringify({ nota: "Llamar el lunes" }) });
    expect(res.status).toBe(200);
    const filas = await filasDe(LEAD);
    expect(filas).toHaveLength(1);
    expect(filas[0]).toMatchObject({ actor: "audenar", accion: "POST note", lead_id: LEAD });
    expect(JSON.parse(filas[0].detalle_json)).toEqual({ ruta: `/api/admin/leads/${LEAD}/note`, status: 200 });
    expect(filas[0].detalle_json).not.toContain("Llamar el lunes");
  });

  it("X-Actor ausente o inválido se guarda como desconocido", async () => {
    await admin("/api/admin/leads/lead-auditoria-2/note", { method: "POST", body: JSON.stringify({ nota: "a" }) });
    await admin("/api/admin/leads/lead-auditoria-2/note", { method: "POST", actor: "Saulo Mayuscula!", body: JSON.stringify({ nota: "b" }) });
    const filas = await filasDe("lead-auditoria-2");
    expect(filas.map((f) => f.actor)).toEqual(["desconocido", "desconocido"]);
  });

  it("401 y 4xx no escriben en audit_log", async () => {
    const r401 = await admin("/api/admin/leads/lead-auditoria-3/note", { method: "POST", token: "malo", actor: "saulo", body: JSON.stringify({ nota: "x" }) });
    expect(r401.status).toBe(401);
    const r400 = await admin("/api/admin/leads/lead-auditoria-3/note", { method: "POST", actor: "saulo", body: JSON.stringify({ nota: "" }) });
    expect(r400.status).toBe(400);
    expect(await filasDe("lead-auditoria-3")).toHaveLength(0);
  });

  it("un GET admin no escribe en audit_log", async () => {
    const antes = await env.DB.prepare("SELECT count(*) AS n FROM audit_log").first<{ n: number }>();
    const res = await admin(`/api/admin/leads/${LEAD}/events`, { actor: "saulo" });
    expect(res.status).toBe(200);
    const despues = await env.DB.prepare("SELECT count(*) AS n FROM audit_log").first<{ n: number }>();
    expect(despues?.n).toBe(antes?.n);
  });
});

describe("GET /api/admin/actividad", () => {
  it("devuelve a lo sumo `limite` entradas, la más nueva primero, con sus campos", async () => {
    await env.DB.prepare("INSERT INTO audit_log (actor, accion, lead_id, detalle_json, creado_en) VALUES ('saulo','POST note','x',NULL,'2000-01-01 00:00:00')").run();
    await env.DB.prepare("INSERT INTO audit_log (actor, accion, lead_id, detalle_json, creado_en) VALUES ('saulo','PATCH etapa','y','{\"status\":200}','2099-01-01 00:00:00')").run();
    const res = await admin("/api/admin/actividad?limite=2");
    expect(res.status).toBe(200);
    const { actividad } = (await res.json()) as { actividad: Record<string, unknown>[] };
    expect(actividad.length).toBeLessThanOrEqual(2);
    expect(actividad[0]).toMatchObject({ actor: "saulo", accion: "PATCH etapa", leadId: "y", detalle: { status: 200 }, creadoEn: "2099-01-01 00:00:00" });
    for (const e of actividad) expect(Object.keys(e).sort()).toEqual(["accion", "actor", "creadoEn", "detalle", "id", "leadId"]);
  });

  it("sin Bearer válido responde 401", async () => {
    expect((await admin("/api/admin/actividad", { token: "malo" })).status).toBe(401);
  });
});
