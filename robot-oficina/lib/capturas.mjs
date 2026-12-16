import { mkdirSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";

import { registrar } from "./avisos.mjs";
import { DIR_CAPTURAS } from "./config.mjs";

/** Capturas que se guardan como máximo (las más viejas se borran). */
const MAX_CAPTURAS = 40;

/**
 * Guarda cómo se veía el portal cuando algo falló (una cotización o una entrada con claves), en la carpeta de
 * capturas del robot, y lo anota en la bitácora. Se queda en esta computadora; nunca se sube.
 */
export async function capturar(page, nombre) {
  try {
    if (page.isClosed()) return;
    mkdirSync(DIR_CAPTURAS, { recursive: true });
    const hora = new Date().toLocaleString("sv-SE", { timeZone: "America/Mexico_City" }).replace(/[: ]/g, "-");
    const archivo = join(DIR_CAPTURAS, `${hora}_${nombre.replace(/[^\w.-]/g, "_")}.png`);
    await page.screenshot({ path: archivo, fullPage: true, timeout: 15_000 });
    registrar(`  captura del portal: ${archivo}`);
    const viejas = readdirSync(DIR_CAPTURAS).filter((f) => f.endsWith(".png")).sort();
    for (const f of viejas.slice(0, Math.max(0, viejas.length - MAX_CAPTURAS))) rmSync(join(DIR_CAPTURAS, f), { force: true });
  } catch {
    // Sin captura no pasa nada: la bitácora ya dice qué falló.
  }
}
