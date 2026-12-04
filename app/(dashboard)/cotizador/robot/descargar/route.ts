import { NextResponse } from "next/server";

import { getAlmacen } from "@/lib/archivos/almacen";
import { esAdmin, getUsuarioCrm } from "@/lib/auth/dal";
import { CLAVE_ZIP_ROBOT } from "@/lib/cotizador/reglas";

/**
 * GET /cotizador/robot/descargar — el .zip del robot de oficina (ZenSecure-Robot.zip), para el
 * administrador. Redirige a una URL firmada de corta vigencia. El .zip no lleva llaves: la llave se
 * pega la primera vez que arranca.
 */
export async function GET() {
  const user = await getUsuarioCrm();
  if (!user) return NextResponse.json({ ok: false, error: "No autenticado." }, { status: 401 });
  if (!esAdmin(user)) return NextResponse.json({ ok: false, error: "Solo un administrador descarga el robot." }, { status: 403 });

  try {
    const almacen = getAlmacen();
    if (!(await almacen.info(CLAVE_ZIP_ROBOT))) {
      return NextResponse.json({ ok: false, error: "El robot todavía no está disponible para descargar." }, { status: 404 });
    }
    const respuesta = NextResponse.redirect(await almacen.urlDescarga(CLAVE_ZIP_ROBOT, { descargarComo: "ZenSecure-Robot.zip" }));
    respuesta.headers.set("Cache-Control", "private, no-store");
    return respuesta;
  } catch (e) {
    console.error("[cotizador/robot/descargar]", e instanceof Error ? e.message : e);
    return NextResponse.json({ ok: false, error: "No se pudo generar el enlace." }, { status: 502 });
  }
}
