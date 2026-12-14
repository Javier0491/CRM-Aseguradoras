import "server-only";

import { connection } from "next/server";

import type { UsuarioSesion } from "@/lib/auth/dal";
import { leerConfigCanales, type ConfigCanales, type RamoCotizador } from "@/lib/cotizador/aseguradoras";
import type { DatosCotizacionGMM } from "@/lib/cotizador/gmm";
import {
  leerReporteRobot,
  MINUTOS_ROBOT_ACTIVO,
  type CampoClave,
  type DatosCotizacionAuto,
  type LlavePublicaRobot,
  type PortalRobot,
  type ResultadoCotizacion,
} from "@/lib/cotizador/reglas";
import { db } from "@/lib/db";
import type { EstadoCotizacion } from "@/lib/generated/prisma/client";

export const LIMITE_SOLICITUDES = 50;

type Comun = {
  id: string;
  aseguradora: string;
  estado: EstadoCotizacion;
  resultado: ResultadoCotizacion | null;
  error: string | null;
  pedidaPor: string | null;
  createdAt: string;
  tomadaAt: string | null;
  terminadaAt: string | null;
  /** El robot subió el PDF oficial de la aseguradora (se descarga en /cotizador/{id}/pdf?tipo=oficial). */
  tienePdf: boolean;
  /** Envío del multicotizador al que pertenece (las de un mismo grupo se comparan juntas). */
  grupoId: string | null;
};

/** Una solicitud para la pantalla; `ramo` dice qué forma tienen los datos. */
export type SolicitudVista = Comun & ({ ramo: "AUTOS"; datos: DatosCotizacionAuto } | { ramo: "GMM"; datos: DatosCotizacionGMM });

/**
 * Últimas solicitudes de cotización de la agencia en ese ramo. Quien solo ve su cartera ve solo las que pidió.
 */
export async function getSolicitudes(user: UsuarioSesion, ramo: RamoCotizador = "AUTOS"): Promise<SolicitudVista[]> {
  await connection();
  const filas = await db.solicitudCotizacion.findMany({
    where: { agenciaId: user.agenciaId, ramo, ...(user.soloSuCartera ? { creadoPorId: user.id } : {}) },
    orderBy: { createdAt: "desc" },
    take: LIMITE_SOLICITUDES,
    select: {
      id: true,
      aseguradora: true,
      estado: true,
      datos: true,
      resultado: true,
      error: true,
      createdAt: true,
      tomadaAt: true,
      terminadaAt: true,
      pdfClave: true,
      grupoId: true,
      creadoPor: { select: { nombre: true } },
    },
  });
  return filas.map((f) => ({
    id: f.id,
    aseguradora: f.aseguradora,
    estado: f.estado,
    ...(ramo === "GMM"
      ? { ramo: "GMM" as const, datos: f.datos as DatosCotizacionGMM }
      : { ramo: "AUTOS" as const, datos: f.datos as DatosCotizacionAuto }),
    resultado: (f.resultado as ResultadoCotizacion | null) ?? null,
    error: f.error,
    pedidaPor: f.creadoPor?.nombre ?? null,
    createdAt: f.createdAt.toISOString(),
    tomadaAt: f.tomadaAt?.toISOString() ?? null,
    terminadaAt: f.terminadaAt?.toISOString() ?? null,
    tienePdf: Boolean(f.pdfClave),
    grupoId: f.grupoId,
  }));
}

/** Qué eligió la agencia en Conexiones (robot, API o apagada) por aseguradora y ramo. */
export async function getConfigCanales(agenciaId: string): Promise<ConfigCanales> {
  await connection();
  const a = await db.agencia.findUnique({ where: { id: agenciaId }, select: { cotizadorCanales: true } });
  return leerConfigCanales(a?.cotizadorCanales);
}

export type EstadoRobot = {
  configurado: boolean;
  /** Minutos desde que el robot pidió trabajo por última vez (null = nunca). */
  minutosDesdeVisto: number | null;
  /**
   * Sesión de cada portal según el último reporte del robot, por clave de aseguradora. Vacío si el
   * robot no ha reportado en los últimos MINUTOS_ROBOT_ACTIVO (apagado: no se sabe).
   */
  portales: Record<string, PortalRobot>;
  /**
   * Llave pública con que el navegador cierra las claves de los portales (aunque el robot esté apagado
   * ahora: sirve la del último reporte). Null si el robot nunca la mandó (versión anterior a 1.2.0).
   */
  llavePublica: LlavePublicaRobot | null;
  /** Qué pide la entrada de cada portal que el robot sabe abrir solo. */
  camposClave: Record<string, CampoClave[]>;
};

/** ¿La agencia tiene llave del robot y hace cuánto pidió trabajo por última vez? */
export async function getEstadoRobot(agenciaId: string): Promise<EstadoRobot> {
  await connection();
  const a = await db.agencia.findUnique({
    where: { id: agenciaId },
    select: { cotizadorTokenHash: true, cotizadorVistoAt: true, cotizadorPortales: true },
  });
  const visto = a?.cotizadorVistoAt;
  const reporte = leerReporteRobot(a?.cotizadorPortales);
  const vigente = reporte && Date.now() - new Date(reporte.reportadoAt).getTime() < MINUTOS_ROBOT_ACTIVO * 60_000;
  const conLlave = Boolean(a?.cotizadorTokenHash);
  return {
    configurado: conLlave,
    minutosDesdeVisto: visto ? Math.max(0, Math.floor((Date.now() - visto.getTime()) / 60_000)) : null,
    portales: vigente && conLlave ? Object.fromEntries(reporte.portales.map((p) => [p.aseguradora, p])) : {},
    llavePublica: conLlave ? (reporte?.llavePublica ?? null) : null,
    camposClave: conLlave ? (reporte?.camposClave ?? {}) : {},
  };
}

/** Lo que la pantalla sabe de las claves guardadas de un portal: nunca los valores ni el sobre. */
export type ClavesGuardadas = {
  guardadaAt: string;
  guardadaPor: string | null;
  /** Se cerraron con la llave actual del robot. Si no, el robot no las puede abrir: hay que volver a capturarlas. */
  vigentes: boolean;
};

/** Claves de portales guardadas por la agencia, por clave de aseguradora. */
export async function getClavesPortal(agenciaId: string, huellaActual: string | null): Promise<Record<string, ClavesGuardadas>> {
  const filas = await db.clavePortal.findMany({
    where: { agenciaId },
    select: { aseguradora: true, huella: true, updatedAt: true, guardadaPor: { select: { nombre: true } } },
  });
  return Object.fromEntries(
    filas.map((f) => [
      f.aseguradora,
      { guardadaAt: f.updatedAt.toISOString(), guardadaPor: f.guardadaPor?.nombre ?? null, vigentes: f.huella === huellaActual },
    ])
  );
}
