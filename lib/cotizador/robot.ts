import "server-only";

import { getAlmacen } from "@/lib/archivos/almacen";
import { canalDe, leerConfigCanales, type RamoCotizador } from "@/lib/cotizador/aseguradoras";
import { ASEGURADORAS_GMM, type DatosCotizacionGMM } from "@/lib/cotizador/gmm";
import { llaveDeEncabezado, hashLlave } from "@/lib/cotizador/llave";
import {
  ASEGURADORAS_COTIZADOR,
  clavePdfCotizacion,
  esPdf,
  MAX_BYTES_PDF,
  MINUTOS_ABANDONO,
  type DatosCotizacionAuto,
  type ReporteRobot,
  type ResultadoCotizacion,
  type SobreClaves,
  validarSobreClaves,
} from "@/lib/cotizador/reglas";
import { db } from "@/lib/db";
import type { Prisma } from "@/lib/generated/prisma/client";

/**
 * Agencia dueña de la llave del encabezado Authorization, o null si la llave no existe o la
 * agencia está suspendida. Cada llamada registra que el robot está encendido.
 */
export async function agenciaDelRobot(authorization: string | null): Promise<string | null> {
  const llave = llaveDeEncabezado(authorization);
  if (!llave) return null;
  const agencia = await db.agencia.findUnique({
    where: { cotizadorTokenHash: hashLlave(llave) },
    select: { id: true, suspendida: true },
  });
  if (!agencia || agencia.suspendida) return null;
  await db.agencia.update({ where: { id: agencia.id }, data: { cotizadorVistoAt: new Date() } });
  return agencia.id;
}

/** Aseguradoras que el robot sabe cotizar, por ramo. */
export const ASEGURADORAS_ROBOT: Partial<Record<RamoCotizador, readonly string[]>> = {
  AUTOS: Object.keys(ASEGURADORAS_COTIZADOR),
  GMM: Object.keys(ASEGURADORAS_GMM),
};

/** Todas las claves que el robot puede pedir en `?aseguradoras=`. */
export const CLAVES_ROBOT = [...new Set(Object.values(ASEGURADORAS_ROBOT).flat())];

/** Claves de un portal tal como se le entregan al robot: el sobre sigue cerrado (solo él lo abre). */
export type ClavesParaRobot = { aseguradora: string; sobre: SobreClaves; actualizadaAt: string };

/**
 * Guarda qué portales tienen sesión en la oficina y responde qué aseguradoras tiene la agencia en
 * «Robot» en Conexiones (en cualquier ramo): el robot solo vigila esas. Si el robot mandó su llave
 * pública, también le entrega las claves que capturó el administrador cerradas con ESA llave (null si
 * el robot es de una versión que no las sabe abrir).
 */
export async function guardarReporteRobot(
  agenciaId: string,
  reporte: ReporteRobot
): Promise<{ aseguradorasRobot: string[]; claves: ClavesParaRobot[] | null }> {
  const agencia = await db.agencia.update({
    where: { id: agenciaId },
    data: { cotizadorPortales: reporte as unknown as Prisma.InputJsonValue },
    select: { cotizadorCanales: true },
  });
  const config = leerConfigCanales(agencia.cotizadorCanales);
  const enRobot = (Object.entries(ASEGURADORAS_ROBOT) as [RamoCotizador, readonly string[]][]).flatMap(([ramo, claves]) =>
    claves.filter((k) => canalDe(k, ramo, config) === "ROBOT")
  );

  let claves: ClavesParaRobot[] | null = null;
  if (reporte.llavePublica) {
    const filas = await db.clavePortal.findMany({
      where: { agenciaId, huella: reporte.llavePublica.huella },
      select: { aseguradora: true, sobre: true, updatedAt: true },
    });
    claves = filas.flatMap((f) => {
      const sobre = validarSobreClaves(f.sobre);
      return sobre ? [{ aseguradora: f.aseguradora, sobre, actualizadaAt: f.updatedAt.toISOString() }] : [];
    });
  }
  return { aseguradorasRobot: [...new Set(enRobot)], claves };
}

export type TrabajoRobot = {
  id: string;
  aseguradora: string;
  /** "AUTOS" o "GMM": dice qué forma tienen los datos. */
  ramo: string;
  datos: DatosCotizacionAuto | DatosCotizacionGMM;
  pedidaPor: string | null;
  createdAt: Date;
};

/**
 * Toma la solicitud más antigua de la agencia que esté pendiente (o abandonada a medias: en
 * COTIZANDO desde hace más de MINUTOS_ABANDONO) y la marca COTIZANDO. Si dos robots piden a la vez,
 * solo uno se queda con cada solicitud. `aseguradoras` limita a los portales con sesión abierta en la
 * oficina (null = cualquiera); las de otras aseguradoras esperan en la fila.
 */
export async function tomarSiguiente(agenciaId: string, pedidas: string[] | null = null): Promise<TrabajoRobot | null> {
  // Solo las que la agencia tiene en robot en Conexiones (las de API o apagadas no son suyas).
  const agencia = await db.agencia.findUnique({ where: { id: agenciaId }, select: { cotizadorCanales: true } });
  const config = leerConfigCanales(agencia?.cotizadorCanales);
  const porRamo = (Object.entries(ASEGURADORAS_ROBOT) as [RamoCotizador, readonly string[]][])
    .map(([ramo, claves]) => ({
      ramo,
      aseguradora: { in: claves.filter((k) => canalDe(k, ramo, config) === "ROBOT" && (pedidas === null || pedidas.includes(k))) },
    }))
    .filter((r) => r.aseguradora.in.length > 0);
  if (porRamo.length === 0) return null;
  const limiteAbandono = new Date(Date.now() - MINUTOS_ABANDONO * 60_000);
  const disponible: Prisma.SolicitudCotizacionWhereInput = {
    agenciaId,
    AND: [{ OR: porRamo }, { OR: [{ estado: "PENDIENTE" }, { estado: "COTIZANDO", tomadaAt: { lt: limiteAbandono } }] }],
  };
  for (let intento = 0; intento < 3; intento++) {
    const candidata = await db.solicitudCotizacion.findFirst({
      where: disponible,
      orderBy: { createdAt: "asc" },
      select: { id: true, aseguradora: true, ramo: true, datos: true, createdAt: true, creadoPor: { select: { nombre: true } } },
    });
    if (!candidata) return null;
    const { count } = await db.solicitudCotizacion.updateMany({
      where: { id: candidata.id, ...disponible },
      data: { estado: "COTIZANDO", tomadaAt: new Date(), error: null },
    });
    if (count === 1) {
      return {
        id: candidata.id,
        aseguradora: candidata.aseguradora,
        ramo: candidata.ramo,
        datos: candidata.datos as DatosCotizacionAuto | DatosCotizacionGMM,
        pedidaPor: candidata.creadoPor?.nombre ?? null,
        createdAt: candidata.createdAt,
      };
    }
  }
  return null;
}

/**
 * Guarda lo que devolvió el robot. Solo sobre una solicitud de la agencia que siga en COTIZANDO
 * (si alguien la canceló mientras tanto, el resultado se descarta).
 */
export async function guardarResultado(
  agenciaId: string,
  id: string,
  salida: { resultado: ResultadoCotizacion } | { error: string }
): Promise<boolean> {
  const { count } = await db.solicitudCotizacion.updateMany({
    where: { id, agenciaId, estado: "COTIZANDO" },
    data:
      "resultado" in salida
        ? { estado: "LISTA", resultado: salida.resultado as unknown as Prisma.InputJsonValue, error: null, terminadaAt: new Date() }
        : { estado: "ERROR", error: salida.error, terminadaAt: new Date() },
  });
  return count === 1;
}

export type ResultadoPdf = { ok: true; bytes: number } | { ok: false; status: 404 | 413 | 415; error: string };

/**
 * Guarda el PDF oficial de la aseguradora de una solicitud ya LISTA de la agencia. Si ya tenía uno
 * (el robot lo reenvió), lo reemplaza y borra el anterior.
 */
export async function guardarPdf(agenciaId: string, id: string, contenido: Uint8Array): Promise<ResultadoPdf> {
  if (contenido.byteLength === 0 || contenido.byteLength > MAX_BYTES_PDF) {
    return { ok: false, status: 413, error: `El PDF está vacío o pasa de ${MAX_BYTES_PDF / 1024 / 1024} MB.` };
  }
  if (!esPdf(contenido)) return { ok: false, status: 415, error: "El archivo no es un PDF." };

  const solicitud = await db.solicitudCotizacion.findFirst({
    where: { id, agenciaId, estado: "LISTA" },
    select: { pdfClave: true },
  });
  if (!solicitud) return { ok: false, status: 404, error: "No hay una cotización lista con ese id." };

  const almacen = getAlmacen();
  const clave = clavePdfCotizacion(agenciaId, id);
  await almacen.guardar(clave, contenido, "application/pdf");

  const { count } = await db.solicitudCotizacion.updateMany({
    where: { id, agenciaId, estado: "LISTA" },
    data: { pdfClave: clave, pdfBytes: contenido.byteLength },
  });
  const sobra = count === 1 ? solicitud.pdfClave : clave;
  if (sobra) await almacen.eliminar([sobra]).catch((e) => console.error("[cotizador/pdf] no se borró", e instanceof Error ? e.message : e));
  if (count !== 1) return { ok: false, status: 404, error: "La cotización cambió mientras se subía el PDF." };
  return { ok: true, bytes: contenido.byteLength };
}
