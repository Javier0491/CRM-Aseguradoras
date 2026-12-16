import { NextResponse } from "next/server";

import { getAlmacen } from "@/lib/archivos/almacen";
import { getUsuarioCrm } from "@/lib/auth/dal";
import type { DatosCotizacionGMM } from "@/lib/cotizador/gmm";
import { pdfCotizacion } from "@/lib/cotizador/pdf";
import { fechaMx, getMarcaPdf, respuestaPdf } from "@/lib/cotizador/pdf-servidor";
import { nombrePdfCotizacion, type DatosCotizacionAuto, type ResultadoCotizacion } from "@/lib/cotizador/reglas";
import { db } from "@/lib/db";
import { hoyISO } from "@/lib/format";

/**
 * GET /cotizador/{id}/pdf — descarga el PDF de una cotización lista. Quien solo ve su cartera solo
 * descarga las que pidió.
 * - Sin parámetros: el resumen con la marca de la agencia, armado al momento (lib/cotizador/pdf.ts).
 * - ?tipo=oficial: el de la aseguradora, si el robot lo subió (URL firmada de corta vigencia).
 */
export async function GET(req: Request, ctx: RouteContext<"/cotizador/[id]/pdf">) {
  const user = await getUsuarioCrm();
  if (!user) return NextResponse.json({ ok: false, error: "No autenticado." }, { status: 401 });

  const { id } = await ctx.params;
  const oficial = new URL(req.url).searchParams.get("tipo") === "oficial";
  const noExiste = NextResponse.json({ ok: false, error: "Esta cotización no tiene PDF." }, { status: 404 });
  if (!/^[a-z0-9]{10,40}$/i.test(id)) return noExiste;

  const s = await db.solicitudCotizacion.findFirst({
    where: { id, agenciaId: user.agenciaId, ...(user.soloSuCartera ? { creadoPorId: user.id } : {}) },
    select: { aseguradora: true, ramo: true, datos: true, resultado: true, pdfClave: true, terminadaAt: true },
  });
  if (!s) return noExiste;

  const resultado = s.resultado as ResultadoCotizacion | null;
  const gmm = s.ramo === "GMM" ? (s.datos as DatosCotizacionGMM) : null;
  const nombre = nombrePdfCotizacion(
    s.aseguradora,
    resultado?.numeroCotizacion,
    gmm ? undefined : (s.datos as DatosCotizacionAuto | null)?.vehiculo,
    gmm ? `Gastos medicos ${gmm.asegurados[0]?.nombre ?? ""}` : null
  );

  if (oficial) {
    if (!s.pdfClave) return noExiste;
    let url: string;
    try {
      url = await getAlmacen().urlDescarga(s.pdfClave, { descargarComo: nombre });
    } catch (e) {
      console.error("[cotizador/pdf] no se pudo firmar la URL", e instanceof Error ? e.message : e);
      return NextResponse.json({ ok: false, error: "No se pudo generar el enlace." }, { status: 502 });
    }
    const respuesta = NextResponse.redirect(url);
    respuesta.headers.set("Cache-Control", "private, max-age=45");
    return respuesta;
  }

  if (!resultado) return noExiste;
  const archivo = nombre.replace(/^Cotizacion/, "Resumen");
  try {
    const comun = { aseguradora: s.aseguradora, resultado, fecha: s.terminadaAt ? fechaMx(s.terminadaAt) : hoyISO() };
    const pdf = await pdfCotizacion(
      gmm ? { ...comun, ramo: "GMM", datos: gmm } : { ...comun, ramo: "AUTOS", datos: s.datos as DatosCotizacionAuto },
      await getMarcaPdf(user.agenciaId)
    );
    return respuestaPdf(pdf, archivo);
  } catch (e) {
    console.error("[cotizador/pdf] no se pudo armar", e instanceof Error ? e.message : e);
    return NextResponse.json({ ok: false, error: "No se pudo armar el PDF." }, { status: 500 });
  }
}
