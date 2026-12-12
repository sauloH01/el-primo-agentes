// src/lecturas.ts — lecturas del panel: «Hoy», marketing con experimentos y exportación CSV.
// Solo lee de D1. Fuente única de las cabeceras CSV (blueprint §5).

export const CABECERA_LEADS_CSV =
  "id,nombre,telefono,ciudad,tipo_proyecto,etapa,origen,monto_cop,fecha_entrega,motivo_perdida,first_touch_source,first_touch_medium,first_touch_campaign,first_touch_landing_path,last_touch_source,last_touch_medium,last_touch_campaign,creado_en";
export const CABECERA_EVENTOS_CSV =
  "id,visitor_id,session_id,tipo,ruta,referrer,utm_source,utm_medium,utm_campaign,utm_content,utm_term,gclid,fbclid,variante,datos_json,creado_en";

export const DIAS_MARKETING = [7, 30, 90] as const;
export const DIAS_EXPORTACION = [7, 30, 90, 365] as const;

const CERRADAS = "('ganado','perdido','rechazado')";
const CALIFICADAS = new Set(["calificado", "cotizado", "ganado"]);

/** `dias` de la query: null → por defecto; fuera de la lista → null (400 dias_invalido). */
export function diasDe(valor: string | null, permitidos: readonly number[], porDefecto: number): number | null {
  if (valor === null || valor === "") return porDefecto;
  const n = Number(valor);
  return permitidos.includes(n) ? n : null;
}

async function desdeHace(db: D1Database, dias: number): Promise<string> {
  const r = await db.prepare("SELECT datetime('now', ?) AS desde").bind(`-${dias} days`).first<{ desde: string }>();
  return r?.desde ?? "";
}

/* ------------------------------- Hoy ------------------------------- */

export type LeadHoy = {
  id: string;
  name: string | null;
  phone: string;
  city: string | null;
  projectType: string | null;
  stage: string;
  source: string | null;
  createdAt: string;
  ultimoMensajeEntranteEn: string | null;
  proximoSeguimiento: string | null;
};

type FilaHoy = {
  id: string;
  name: string | null;
  phone: string;
  city: string | null;
  project_type: string | null;
  stage: string;
  source: string | null;
  created_at: string;
  ultimo_in: string | null;
  proximo_seguimiento: string | null;
};

const COLUMNAS_HOY = `l.id, l.name, l.phone, l.city, l.project_type, l.stage, l.source, l.created_at, l.proximo_seguimiento,
  (SELECT MAX(m.created_at) FROM messages m WHERE m.lead_id = l.id AND m.direction = 'in') AS ultimo_in`;

function aLeadHoy(f: FilaHoy): LeadHoy {
  return {
    id: f.id,
    name: f.name,
    phone: f.phone,
    city: f.city,
    projectType: f.project_type,
    stage: f.stage,
    source: f.source,
    createdAt: f.created_at,
    ultimoMensajeEntranteEn: f.ultimo_in,
    proximoSeguimiento: f.proximo_seguimiento,
  };
}

export async function leerHoy(db: D1Database) {
  const nuevos = await db
    .prepare(`SELECT ${COLUMNAS_HOY} FROM leads l WHERE l.stage = 'nuevo' AND l.contactado_en IS NULL ORDER BY l.created_at DESC LIMIT 50`)
    .all<FilaHoy>();
  // Último mensaje entrante (por id) con más de 2 h y ningún saliente después.
  const sinResponder = await db
    .prepare(
      `SELECT ${COLUMNAS_HOY}
         FROM leads l
         JOIN (SELECT lead_id, MAX(id) AS ultimo_in_id FROM messages WHERE direction = 'in' GROUP BY lead_id) mi ON mi.lead_id = l.id
         JOIN messages ui ON ui.id = mi.ultimo_in_id
        WHERE ui.created_at <= datetime('now', '-2 hours')
          AND NOT EXISTS (SELECT 1 FROM messages mo WHERE mo.lead_id = l.id AND mo.direction = 'out' AND mo.id > mi.ultimo_in_id)
          AND l.stage NOT IN ${CERRADAS}
        ORDER BY ui.created_at ASC LIMIT 50`,
    )
    .all<FilaHoy>();
  const vencidos = await db
    .prepare(
      `SELECT ${COLUMNAS_HOY} FROM leads l
        WHERE l.proximo_seguimiento IS NOT NULL AND l.proximo_seguimiento <= datetime('now') AND l.stage NOT IN ${CERRADAS}
        ORDER BY l.proximo_seguimiento ASC LIMIT 50`,
    )
    .all<FilaHoy>();
  return {
    nuevos: nuevos.results.map(aLeadHoy),
    sinResponder: sinResponder.results.map(aLeadHoy),
    seguimientosVencidos: vencidos.results.map(aLeadHoy),
    generadoEn: new Date().toISOString(),
  };
}

/* ---------------------------- Marketing ---------------------------- */

export type FilaMarketing = {
  clave: string;
  visitas: number;
  leads: number;
  calificados: number;
  ganados: number;
  montoGanadoCop: number;
};

function vacio(v: string | null | undefined): boolean {
  return v === null || v === undefined || v.trim() === "";
}

/** Host del referrer si es externo; null si no hay o es el propio sitio. */
function hostExterno(referrer: string | null): string | null {
  if (vacio(referrer)) return null;
  try {
    const h = new URL(referrer as string).hostname;
    if (h === "localhost" || h === "127.0.0.1" || h.endsWith("carpinteriaelprimo.com")) return null;
    return h;
  } catch {
    return null;
  }
}

/** `"<source> / <medium>"` con `(directo)` / `(ninguno)` para vacíos (mismo criterio que el rastreo de la web). */
export function claveOrigen(source: string | null, medium: string | null): string {
  const s = vacio(source) || source === "directo" ? "(directo)" : (source as string).trim();
  const m = vacio(medium) || medium === "none" ? "(ninguno)" : (medium as string).trim();
  return `${s} / ${m}`;
}

type Acumulado = Map<string, FilaMarketing>;
function fila(mapa: Acumulado, clave: string): FilaMarketing {
  let f = mapa.get(clave);
  if (!f) {
    f = { clave, visitas: 0, leads: 0, calificados: 0, ganados: 0, montoGanadoCop: 0 };
    mapa.set(clave, f);
  }
  return f;
}
function ordenar(mapa: Acumulado): FilaMarketing[] {
  return [...mapa.values()].sort((a, b) => b.visitas - a.visitas || b.leads - a.leads || a.clave.localeCompare(b.clave));
}

type PrimeraVista = {
  session_id: string;
  ruta: string | null;
  referrer: string | null;
  utm_source: string | null;
  utm_medium: string | null;
  utm_campaign: string | null;
  gclid: string | null;
  fbclid: string | null;
};

type LeadMarketing = {
  stage: string;
  monto_cop: number | null;
  first_touch_source: string | null;
  first_touch_medium: string | null;
  first_touch_campaign: string | null;
  first_touch_landing_path: string | null;
};

export async function leerMarketing(db: D1Database, dias: number) {
  const desde = await desdeHace(db, dias);
  const porOrigen: Acumulado = new Map();
  const porPagina: Acumulado = new Map();
  const porCampana: Acumulado = new Map();

  // Primer page_view de cada sesión del periodo.
  const vistas = await db
    .prepare(
      `SELECT w.session_id, w.ruta, w.referrer, w.utm_source, w.utm_medium, w.utm_campaign, w.gclid, w.fbclid
         FROM web_events w
         JOIN (SELECT session_id, MIN(id) AS primero FROM web_events
                WHERE tipo = 'page_view' AND creado_en >= ? GROUP BY session_id) p ON p.primero = w.id`,
    )
    .bind(desde)
    .all<PrimeraVista>();
  for (const v of vistas.results) {
    const host = hostExterno(v.referrer);
    const source = v.utm_source ?? (v.gclid ? "google" : v.fbclid ? "facebook" : host);
    const medium = v.utm_medium ?? (v.gclid || v.fbclid ? "cpc" : host ? "referral" : null);
    fila(porOrigen, claveOrigen(source, medium)).visitas++;
    fila(porPagina, vacio(v.ruta) ? "(desconocida)" : (v.ruta as string)).visitas++;
    fila(porCampana, vacio(v.utm_campaign) ? "(sin campaña)" : (v.utm_campaign as string)).visitas++;
  }

  const leads = await db
    .prepare(
      `SELECT stage, monto_cop, first_touch_source, first_touch_medium, first_touch_campaign, first_touch_landing_path
         FROM leads WHERE created_at >= ?`,
    )
    .bind(desde)
    .all<LeadMarketing>();
  for (const l of leads.results) {
    const filas = [
      fila(porOrigen, claveOrigen(l.first_touch_source, l.first_touch_medium)),
      fila(porPagina, vacio(l.first_touch_landing_path) ? "(desconocida)" : (l.first_touch_landing_path as string)),
      fila(porCampana, vacio(l.first_touch_campaign) ? "(sin campaña)" : (l.first_touch_campaign as string)),
    ];
    for (const f of filas) {
      f.leads++;
      if (CALIFICADAS.has(l.stage)) f.calificados++;
      if (l.stage === "ganado") {
        f.ganados++;
        f.montoGanadoCop += l.monto_cop ?? 0;
      }
    }
  }

  // Experimentos: variante «exp:v» (varias separadas por coma), visitantes = sesiones, conversiones = sesiones
  // con form_submit o whatsapp_click.
  const conVariante = await db
    .prepare("SELECT session_id, tipo, variante FROM web_events WHERE variante IS NOT NULL AND creado_en >= ?")
    .bind(desde)
    .all<{ session_id: string; tipo: string; variante: string }>();
  const grupos = new Map<string, { experimento: string; variante: string; sesiones: Set<string>; conv: Set<string> }>();
  for (const e of conVariante.results) {
    for (const parte of e.variante.split(",")) {
      const i = parte.indexOf(":");
      if (i <= 0 || i === parte.length - 1) continue;
      const experimento = parte.slice(0, i).trim();
      const variante = parte.slice(i + 1).trim();
      const clave = `${experimento}:${variante}`;
      let g = grupos.get(clave);
      if (!g) {
        g = { experimento, variante, sesiones: new Set(), conv: new Set() };
        grupos.set(clave, g);
      }
      g.sesiones.add(e.session_id);
      if (e.tipo === "form_submit" || e.tipo === "whatsapp_click") g.conv.add(e.session_id);
    }
  }
  const experimentos = [...grupos.values()]
    .map((g) => ({ experimento: g.experimento, variante: g.variante, visitantes: g.sesiones.size, conversiones: g.conv.size }))
    .sort((a, b) => a.experimento.localeCompare(b.experimento) || a.variante.localeCompare(b.variante));

  return {
    dias,
    desde,
    porOrigen: ordenar(porOrigen),
    porPaginaEntrada: ordenar(porPagina),
    porCampana: ordenar(porCampana),
    experimentos,
  };
}

/* ------------------------------- CSV ------------------------------- */

/** Celda CSV: prefijo `'` contra inyección de fórmulas y comillas dobles si hace falta. */
export function celdaCsv(v: unknown): string {
  if (v === null || v === undefined) return "";
  let s = String(v);
  if (/^[=+\-@]/.test(s)) s = `'${s}`;
  if (/[",\r\n]/.test(s)) s = `"${s.replace(/"/g, '""')}"`;
  return s;
}

function aCsv(cabecera: string, filas: Record<string, unknown>[]): string {
  const columnas = cabecera.split(",");
  const lineas = [cabecera, ...filas.map((f) => columnas.map((c) => celdaCsv(f[c])).join(","))];
  return `${lineas.join("\r\n")}\r\n`;
}

export async function exportarLeadsCsv(db: D1Database, dias: number): Promise<string> {
  const desde = await desdeHace(db, dias);
  const r = await db
    .prepare(
      `SELECT id, name AS nombre, phone AS telefono, city AS ciudad, project_type AS tipo_proyecto, stage AS etapa,
              source AS origen, monto_cop, fecha_entrega, motivo_perdida, first_touch_source, first_touch_medium,
              first_touch_campaign, first_touch_landing_path, last_touch_source, last_touch_medium, last_touch_campaign,
              created_at AS creado_en
         FROM leads WHERE created_at >= ? ORDER BY created_at DESC`,
    )
    .bind(desde)
    .all<Record<string, unknown>>();
  return aCsv(CABECERA_LEADS_CSV, r.results);
}

export async function exportarEventosCsv(db: D1Database, dias: number): Promise<string> {
  const desde = await desdeHace(db, dias);
  const r = await db
    .prepare(`SELECT ${CABECERA_EVENTOS_CSV} FROM web_events WHERE creado_en >= ? ORDER BY id DESC`)
    .bind(desde)
    .all<Record<string, unknown>>();
  return aCsv(CABECERA_EVENTOS_CSV, r.results);
}
