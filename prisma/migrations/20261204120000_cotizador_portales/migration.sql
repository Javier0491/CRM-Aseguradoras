-- Último reporte del robot de la oficina: qué portales tienen sesión abierta.
ALTER TABLE "agencias" ADD COLUMN "cotizador_portales" JSONB;
