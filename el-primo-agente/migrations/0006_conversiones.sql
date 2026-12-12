CREATE TABLE IF NOT EXISTS conversiones_enviadas (
  id        INTEGER PRIMARY KEY AUTOINCREMENT,
  lead_id   TEXT NOT NULL,
  evento    TEXT NOT NULL,
  destino   TEXT NOT NULL,
  estado    TEXT NOT NULL,
  respuesta TEXT,
  creado_en TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (lead_id, evento, destino)
);
