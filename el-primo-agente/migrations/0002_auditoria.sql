CREATE TABLE IF NOT EXISTS audit_log (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  actor        TEXT NOT NULL,
  accion       TEXT NOT NULL,
  lead_id      TEXT,
  detalle_json TEXT,
  creado_en    TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_audit_creado ON audit_log(creado_en);
CREATE INDEX IF NOT EXISTS idx_audit_lead   ON audit_log(lead_id);
