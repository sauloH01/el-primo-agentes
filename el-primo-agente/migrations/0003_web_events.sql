CREATE TABLE IF NOT EXISTS web_events (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  visitor_id   TEXT,
  session_id   TEXT NOT NULL,
  tipo         TEXT NOT NULL,
  ruta         TEXT,
  referrer     TEXT,
  utm_source   TEXT,
  utm_medium   TEXT,
  utm_campaign TEXT,
  utm_content  TEXT,
  utm_term     TEXT,
  gclid        TEXT,
  fbclid       TEXT,
  variante     TEXT,
  datos_json   TEXT,
  creado_en    TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_web_events_creado ON web_events(creado_en);
CREATE INDEX IF NOT EXISTS idx_web_events_sesion ON web_events(session_id);
CREATE INDEX IF NOT EXISTS idx_web_events_tipo   ON web_events(tipo, creado_en);
