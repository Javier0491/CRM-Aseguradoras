-- Multicotizador: claves de los portales de aseguradoras para que el robot entre solo. El navegador del
-- administrador las cierra con la llave pública del robot antes de enviarlas: aquí solo vive el sobre
-- cerrado, que únicamente la computadora del robot puede abrir.

CREATE TABLE "claves_portal" (
    "id" TEXT NOT NULL,
    "agencia_id" UUID NOT NULL,
    "aseguradora" TEXT NOT NULL,
    "sobre" JSONB NOT NULL,
    "huella" TEXT NOT NULL,
    "guardada_por_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "claves_portal_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "claves_portal_agencia_id_aseguradora_key" ON "claves_portal"("agencia_id", "aseguradora");
CREATE INDEX "claves_portal_guardada_por_id_idx" ON "claves_portal"("guardada_por_id");

ALTER TABLE "claves_portal" ADD CONSTRAINT "claves_portal_agencia_id_fkey" FOREIGN KEY ("agencia_id") REFERENCES "agencias"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "claves_portal" ADD CONSTRAINT "claves_portal_guardada_por_id_fkey" FOREIGN KEY ("guardada_por_id") REFERENCES "usuarios"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Solo el servidor (Prisma) la usa: sin acceso para anon ni authenticated, ni siquiera de su agencia.
ALTER TABLE "claves_portal" ENABLE ROW LEVEL SECURITY;

DO $$
DECLARE
  rol text;
BEGIN
  FOREACH rol IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = rol) THEN
      EXECUTE format('REVOKE ALL ON TABLE "claves_portal" FROM %I', rol);
    END IF;
  END LOOP;
END $$;
