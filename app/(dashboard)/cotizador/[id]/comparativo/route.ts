import { NextResponse } from "next/server";

import { getUsuarioCrm } from "@/lib/auth/dal";
import { nombreComparativo, pdfComparativo, type OpcionComparativo } from "@/lib/cotizador/comparativo-pdf";
import type { DatosCotizacionGMM } from "@/lib/cotizador/gmm";
import { fechaMx, getMarcaPdf, respuestaPdf } from "@/lib/cotizador/pdf-servidor";
import type { DatosCotizacionAuto, ResultadoCotizacion } from "@/lib/cotizador/reglas";
import { db } from "@/lib/db";
import { hoyISO } from "@/lib/format";

const ID = /^[a-z0-9]{10,40}$/i;

/**
 * GET /cotizador/{id}/comparativo — PDF con todas las aseguradoras del envío al que pertenece {id},
 * lado a lado, con la recomendada resaltada. ?recomendada={id de una de ellas} la elige el asesor; sin
 * él va la de menor precio. Quien solo ve su cartera solo descarga lo que pidió.
 */
export async function GET(req: Request, ctx: RouteContext<"/cotizador/[id]/comparativo">) {
  const user = await getUsuarioCrm();
  if (!user) return NextResponse.json({ ok: false, error: "No autenticado." }, { status: 401 });

  const { id } = await ctx.params;
  const pedida = new URL(req.url).searchParams.get("recomendada");
  const noHay = NextResponse.json({ ok: false, error: "Este comparativo no tiene cotizaciones con precio." }, { status: 404 });
  if (!ID.test(id)) return noHay;

  const visibles = { agenciaId: user.agenciaId, ...(user.soloSuCartera ? { creadoPorId: user.id } : {}) };
  const base = await db.solicitudCotizacion.findFirst({ where: { id, ...visibles }, select: { grupoId: true } });
  if (!base) return noHay;

  const filas = await db.solicitudCotizacion.findMany({
    where: base.grupoId ? { grupoId: base.grupoId, ...visibles } : { id, ...visibles },
    orderBy: { createdAt: "asc" },
    select: { id: true, aseguradora: true, ramo: true, datos: true, resultado: true, terminadaAt: true, createdAt: true },
  });
  const opciones: OpcionComparativo[] = filas
    .filter((f) => f.resultado)
    .map((f) => ({ id: f.id, aseguradora: f.aseguradora, resultado: f.resultado as ResultadoCotizacion }));
  if (opciones.length === 0) return noHay;

  const primera = filas[0];
  const terminadas = filas.map((f) => f.terminadaAt).filter((d): d is Date => d !== null);
  const fecha = terminadas.length > 0 ? fechaMx(new Date(Math.max(...terminadas.map((d) => d.getTime())))) : hoyISO();
  const comun = {
    opciones,
    recomendadaId: pedida && ID.test(pedida) ? pedida : null,
    sinPrecio: filas.filter((f) => !f.resultado).map((f) => f.aseguradora),
    fecha,
  };
  const c =
    primera.ramo === "GMM"
      ? { ...comun, ramo: "GMM" as const, datos: primera.datos as DatosCotizacionGMM }
      : {
          ...comun,
          ramo: "AUTOS" as const,
          datos: primera.datos as DatosCotizacionAuto,
          polizaActual: (primera.datos as DatosCotizacionAuto).polizaActual ?? null,
        };

  try {
    const pdf = await pdfComparativo(c, await getMarcaPdf(user.agenciaId));
    return respuestaPdf(pdf, nombreComparativo(c));
  } catch (e) {
    console.error("[cotizador/comparativo] no se pudo armar", e instanceof Error ? e.message : e);
    return NextResponse.json({ ok: false, error: "No se pudo armar el PDF." }, { status: 500 });
  }
}
