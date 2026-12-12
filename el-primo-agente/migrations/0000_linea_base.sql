-- 0000_linea_base.sql — esquema vigente de elprimo-crm (src/schema.sql + src/migrate-001…005) consolidado.
-- Todo va con IF NOT EXISTS / OR IGNORE: en la base remota, que ya tiene este esquema, aplicarla no cambia
-- nada y solo la deja registrada en d1_migrations. No editar: test/base.test.ts la compara con el esquema heredado.

CREATE TABLE IF NOT EXISTS agents (
  id            TEXT PRIMARY KEY,
  name          TEXT NOT NULL,
  twilio_number TEXT,
  active        INTEGER NOT NULL DEFAULT 1,
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS leads (
  id                 TEXT PRIMARY KEY,
  agent_id           TEXT NOT NULL DEFAULT 'el-primo-agente',
  name               TEXT,
  phone              TEXT NOT NULL UNIQUE,
  city               TEXT,
  budget             INTEGER NOT NULL DEFAULT 0,
  project_type       TEXT,
  stage              TEXT NOT NULL DEFAULT 'nuevo',
  qualification      TEXT NOT NULL DEFAULT 'en_proceso',
  tiers_json         TEXT,
  hubspot_contact_id TEXT,
  hubspot_deal_id    TEXT,
  created_at         TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at         TEXT NOT NULL DEFAULT (datetime('now')),
  notas              TEXT,
  source             TEXT NOT NULL DEFAULT 'organico'
);
CREATE INDEX IF NOT EXISTS idx_leads_agent  ON leads(agent_id);
CREATE INDEX IF NOT EXISTS idx_leads_stage  ON leads(stage);
CREATE INDEX IF NOT EXISTS idx_leads_phone  ON leads(phone);
CREATE INDEX IF NOT EXISTS idx_leads_source ON leads(source);

CREATE TABLE IF NOT EXISTS messages (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  lead_id       TEXT NOT NULL,
  direction     TEXT NOT NULL,
  body          TEXT NOT NULL,
  created_at    TEXT NOT NULL DEFAULT (datetime('now')),
  media_type    TEXT,
  media_url     TEXT,
  transcription TEXT,
  FOREIGN KEY (lead_id) REFERENCES leads(id)
);
CREATE INDEX IF NOT EXISTS idx_messages_lead ON messages(lead_id, id);

CREATE TABLE IF NOT EXISTS events (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  lead_id      TEXT,
  type         TEXT NOT NULL,
  payload_json TEXT,
  created_at   TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_events_lead ON events(lead_id);
CREATE INDEX IF NOT EXISTS idx_events_type ON events(type);

CREATE TABLE IF NOT EXISTS conversation_traces (
  id              TEXT PRIMARY KEY,
  lead_id         TEXT NOT NULL,
  correlation_id  TEXT NOT NULL,
  input_raw       TEXT NOT NULL,
  output_raw      TEXT NOT NULL,
  stage_before    TEXT NOT NULL,
  stage_after     TEXT NOT NULL,
  is_qualified    INTEGER NOT NULL DEFAULT 0,
  latency_ms      INTEGER NOT NULL DEFAULT 0,
  model           TEXT NOT NULL,
  tokens_used     INTEGER DEFAULT 0,
  judge_score     REAL,
  judge_feedback  TEXT,
  promoted        INTEGER DEFAULT 0,
  flagged_pruning INTEGER DEFAULT 0,
  created_at      TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS few_shots (
  id           TEXT PRIMARY KEY,
  trace_id     TEXT NOT NULL,
  project_type TEXT,
  budget_tier  TEXT,
  input        TEXT NOT NULL,
  ideal_output TEXT NOT NULL,
  avg_score    REAL NOT NULL DEFAULT 5.0,
  use_count    INTEGER DEFAULT 0,
  is_active    INTEGER DEFAULT 1,
  created_at   TEXT NOT NULL DEFAULT (datetime('now')),
  last_used_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_traces_lead   ON conversation_traces(lead_id);
CREATE INDEX IF NOT EXISTS idx_traces_judged ON conversation_traces(judge_score, created_at);
CREATE INDEX IF NOT EXISTS idx_few_project   ON few_shots(project_type, is_active);

CREATE TABLE IF NOT EXISTS quotes (
  id           TEXT PRIMARY KEY,
  lead_id      TEXT NOT NULL,
  status       TEXT NOT NULL DEFAULT 'borrador',
  params_json  TEXT,
  pricing_json TEXT,
  prose_json   TEXT,
  render_key   TEXT,
  plan_key     TEXT,
  docx_key     TEXT,
  created_at   TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at   TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (lead_id) REFERENCES leads(id)
);
CREATE INDEX IF NOT EXISTS idx_quotes_lead   ON quotes(lead_id);
CREATE INDEX IF NOT EXISTS idx_quotes_status ON quotes(status);

INSERT OR IGNORE INTO agents (id, name, twilio_number)
VALUES ('el-primo-agente', 'EL PRIMO · Ventas WhatsApp', NULL);
