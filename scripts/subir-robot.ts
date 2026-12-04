// Sube el .zip del robot de oficina al almacenamiento del CRM, de donde lo descarga el administrador
// en Multicotizador (app/(dashboard)/cotizador/robot/descargar). Primero se arma con
// `node robot-oficina/empaquetar.mjs`. Desde la carpeta del CRM:
//
//   npx tsx --conditions=react-server --env-file=.env scripts/subir-robot.ts [ruta del .zip]
//
// Usa el mismo almacenamiento que la app (ALMACEN_ARCHIVOS del .env): debe ser el de producción.

import { readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { getAlmacen } from "@/lib/archivos/almacen";
import { CLAVE_ZIP_ROBOT, VERSION_ROBOT } from "@/lib/cotizador/reglas";

async function main() {
  const versionRobot = /VERSION = "([^"]+)"/.exec(readFileSync("robot-oficina/lib/config.mjs", "utf8"))?.[1];
  if (versionRobot !== VERSION_ROBOT) {
    throw new Error(`El robot dice versión ${versionRobot} y el CRM ${VERSION_ROBOT}: deben ser iguales.`);
  }
  const ruta = process.argv[2] ?? join(tmpdir(), "zensecure-robot", "ZenSecure-Robot.zip");
  const zip = new Uint8Array(readFileSync(ruta));
  if (zip[0] !== 0x50 || zip[1] !== 0x4b) throw new Error(`${ruta} no es un .zip.`);

  const almacen = getAlmacen();
  const ya = await almacen.info(CLAVE_ZIP_ROBOT);
  if (ya) {
    console.log(`Ya está subida la versión ${VERSION_ROBOT} (${ya.bytes} bytes). Para cambiarla, sube la versión.`);
    return;
  }
  await almacen.guardar(CLAVE_ZIP_ROBOT, zip, "application/zip");
  const info = await almacen.info(CLAVE_ZIP_ROBOT);
  console.log(`Subido a ${almacen.proveedor}: ${CLAVE_ZIP_ROBOT} (${info?.bytes ?? "?"} bytes).`);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
