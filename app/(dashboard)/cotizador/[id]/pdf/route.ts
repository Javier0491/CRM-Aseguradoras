import { NextResponse } from "next/server";

import { LOGO_MAX_BYTES } from "@/lib/agencias/marca";
import { getMarcaCorreo } from "@/lib/agencias/queries";
import { getAlmacen } from "@/lib/archivos/almacen";
import { getUsuarioCrm } from "@/lib/auth/dal";
import type { DatosCotizacionGMM } from "@/lib/cotizador/gmm";
import { pdfCotizacion } from "@/lib/cotizador/pdf";
import { nombrePdfCotizacion, type DatosCotizacionAuto, type ResultadoCotizacion } from "@/lib/cotizador/reglas";
import { db } from "@/lib/db";
import { hoyISO } from "@/lib/format";

/** Logo de la agencia para el PDF. Sin él (o si no responde) el PDF lleva su nombre. */
async function bajarLogo(url: string | null): Promise<Uint8Array | null> {
  if (!url) return null;
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(4000) });
    if (!res.ok) return null;
    const bytes = new Uint8Array(await res.arrayBuffer());
    return bytes.byteLength <= LOGO_MAX_BYTES ? bytes : null;
  } catch {
    return null;
  }
}

/** yyyy-mm-dd en la hora de México. */
const fechaMx = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Mexico_City" }).format(d);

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
    const marca = await getMarcaCorreo(user.agenciaId);
    const comun = { aseguradora: s.aseguradora, resultado, fecha: s.terminadaAt ? fechaMx(s.terminadaAt) : hoyISO() };
    const pdf = await pdfCotizacion(
      gmm ? { ...comun, ramo: "GMM", datos: gmm } : { ...comun, ramo: "AUTOS", datos: s.datos as DatosCotizacionAuto },
      { nombre: marca.nombre, colorHex: marca.colorHex, correo: marca.correoServicio, logo: await bajarLogo(marca.logoUrl) }
    );
    return new Response(new Uint8Array(pdf), {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="${archivo.normalize("NFD").replace(/[^\x20-\x7e]/g, "")}"; filename*=UTF-8''${encodeURIComponent(archivo)}`,
        "Cache-Control": "private, no-store",
      },
    });
  } catch (e) {
    console.error("[cotizador/pdf] no se pudo armar", e instanceof Error ? e.message : e);
    return NextResponse.json({ ok: false, error: "No se pudo armar el PDF." }, { status: 500 });
  }
}
