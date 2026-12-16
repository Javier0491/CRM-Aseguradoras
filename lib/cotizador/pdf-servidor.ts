import "server-only";

import { LOGO_MAX_BYTES } from "@/lib/agencias/marca";
import { getMarcaCorreo } from "@/lib/agencias/queries";
import type { MarcaPdf } from "@/lib/cotizador/pdf";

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

/** Nombre, color, correo y logo de la agencia para sus PDF. */
export async function getMarcaPdf(agenciaId: string): Promise<MarcaPdf> {
  const marca = await getMarcaCorreo(agenciaId);
  return { nombre: marca.nombre, colorHex: marca.colorHex, correo: marca.correoServicio, logo: await bajarLogo(marca.logoUrl) };
}

/** yyyy-mm-dd en la hora de México. */
export const fechaMx = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Mexico_City" }).format(d);

/** Respuesta de descarga de un PDF con su nombre (con y sin acentos, para los navegadores viejos). */
export function respuestaPdf(pdf: Uint8Array, archivo: string): Response {
  return new Response(new Uint8Array(pdf), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="${archivo.normalize("NFD").replace(/[^\x20-\x7e]/g, "")}"; filename*=UTF-8''${encodeURIComponent(archivo)}`,
      "Cache-Control": "private, no-store",
    },
  });
}
