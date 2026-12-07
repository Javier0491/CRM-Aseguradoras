import "server-only";

import type { UsuarioSesion } from "@/lib/auth/dal";
import { db } from "@/lib/db";
import type { Prisma } from "@/lib/generated/prisma/client";

/** Acciones que se registran en la bitácora (clave estable → etiqueta en pantalla). */
export const ACCIONES_BITACORA = {
  "conciliacion.aplicar": "Aplicó conciliación",
  "conciliacion.revertir": "Revirtió conciliación",
  "aclaracion.nota": "Nota de aclaración",
  "aclaracion.reclamo": "Reclamo a la aseguradora",
  "aclaracion.pago_adicional": "Pago adicional de comisión",
  "aclaracion.aceptada": "Aceptó diferencia",
  "poliza.crear": "Capturó póliza",
  "poliza.renovar": "Renovó póliza",
  "poliza.editar": "Editó póliza",
  "poliza.eliminar": "Eliminó póliza",
  "poliza.prima_neta": "Cambió prima neta",
  "poliza.cancelar": "Canceló póliza",
  "poliza.reactivar": "Reactivó póliza",
  "recibo.pagado_manual": "Marcó recibos como pagados",
  "recibo.desmarcar_pagado": "Desmarcó recibos pagados a mano",
  "endoso.crear": "Registró endoso",
  "endoso.eliminar": "Eliminó endoso",
  "renovacion.etapa": "Movió renovación",
  "cliente.editar": "Editó cliente",
  "cliente.fusionar": "Fusionó clientes",
  "cartera.reasignar": "Reasignó cartera",
  "plataforma.cobranza": "Configuró cobranza de la plataforma",
  "plataforma.pago": "Registró pago de la plataforma",
  "comision.regla_guardar": "Guardó regla de comisión",
  "comision.regla_eliminar": "Eliminó regla de comisión",
  "usuario.crear": "Creó usuario",
  "usuario.editar": "Editó usuario",
  "usuario.estado": "Activó o desactivó usuario",
  "agencia.editar": "Editó datos de la agencia",
  "agencia.entrar_superadmin": "Superadmin entró a la agencia",
  "agencia.crear": "Creó la agencia",
  "agencia.suspender": "Suspendió la agencia",
  "agencia.reactivar": "Reactivó la agencia",
  "aseguradora.reglas": "Cambió reglas de cobranza",
  "avisos.configurar": "Configuró avisos automáticos",
  "cotizador.llave": "Generó o revocó la llave del robot cotizador",
  "cotizador.conexion": "Cambió la conexión de una aseguradora en el multicotizador",
  "cotizador.claves": "Guardó o borró las claves de un portal para el robot cotizador",
} as const;
export type AccionBitacora = keyof typeof ACCIONES_BITACORA;

export type EntradaBitacora = {
  accion: AccionBitacora;
  entidad: "poliza" | "recibo" | "lote" | "regla_comision" | "usuario" | "agencia" | "aseguradora" | "cliente";
  entidadId?: string | null;
  descripcion: string;
  datos?: Prisma.InputJsonValue;
};

/**
 * Registra una acción en la bitácora de la agencia del usuario. Pasa el cliente de la transacción (`tx`) cuando la
 * acción es parte de una: así el registro y el cambio se guardan o se descartan juntos.
 */
export async function registrarBitacora(
  /** id y email null: lo hizo el sistema (p. ej. la tarea diaria). */
  usuario: { id: string | null; email: string | null; agenciaId: UsuarioSesion["agenciaId"] },
  entrada: EntradaBitacora,
  tx: Prisma.TransactionClient = db
) {
  await tx.bitacora.create({
    data: {
      agenciaId: usuario.agenciaId,
      usuario_id: usuario.id,
      usuario_email: usuario.email,
      accion: entrada.accion,
      entidad: entrada.entidad,
      entidad_id: entrada.entidadId ?? null,
      descripcion: entrada.descripcion.slice(0, 500),
      datos: entrada.datos,
    },
  });
}
