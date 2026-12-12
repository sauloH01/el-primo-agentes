CREATE TABLE IF NOT EXISTS webhook_procesados (
  message_sid TEXT PRIMARY KEY,
  recibido_en TEXT NOT NULL DEFAULT (datetime('now'))
);
