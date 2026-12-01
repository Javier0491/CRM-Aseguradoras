-- Conciliación: claves de agente cuyas comisiones concilia la agencia. Un estado de cuenta de
-- promotoría (p. ej. el «Reporte integral de comisiones» de MetLife) trae a todos los agentes de la
-- promotoría; vacía = se concilian todos los renglones.
ALTER TABLE "aseguradoras" ADD COLUMN "claves_agente" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
