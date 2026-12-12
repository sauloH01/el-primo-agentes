ALTER TABLE leads ADD COLUMN monto_cop INTEGER;
ALTER TABLE leads ADD COLUMN fecha_entrega TEXT;
ALTER TABLE leads ADD COLUMN motivo_perdida TEXT;
ALTER TABLE leads ADD COLUMN motivo_texto TEXT;
ALTER TABLE leads ADD COLUMN cerrado_en TEXT;
ALTER TABLE leads ADD COLUMN contactado_en TEXT;
ALTER TABLE leads ADD COLUMN proximo_seguimiento TEXT;
CREATE INDEX IF NOT EXISTS idx_leads_seguimiento ON leads(proximo_seguimiento);
