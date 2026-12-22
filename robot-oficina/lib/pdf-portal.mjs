// PDF original de la cotización en el portal de la aseguradora (el dueño lo autorizó el 2026-12-16: guardar,
// descargar o imprimir la COTIZACIÓN; nunca emitir, pagar ni enviar nada al cliente).
//
// Cada portal entrega su PDF distinto: una descarga, una pestaña nueva con el PDF, una respuesta del servidor con
// el PDF o una vista para imprimir. `bajarPdf` da el clic en el botón que se le pase y atrapa lo que llegue. Nunca
// abre el diálogo de impresión de Windows (se anula `window.print`, que dejaría trabada la ventana del robot).

import { readFile } from "node:fs/promises";

const MAX_BYTES = 4 * 1024 * 1024; // lo mismo que acepta el CRM (MAX_BYTES_PDF)

export const esPdf = (b) => b && b.length > 100 && b.length <= MAX_BYTES && b.subarray(0, 5).toString("latin1") === "%PDF-";

/** Anula el diálogo de impresión en esta pestaña y en las que abra (cuenta cuántas veces lo pidieron). */
async function sinDialogoDeImpresion(context, page) {
  const anular = () => {
    window.__zsImpresiones = 0;
    window.print = () => {
      window.__zsImpresiones += 1;
    };
  };
  if (!context.__zsSinImprimir) {
    context.__zsSinImprimir = true;
    await context.addInitScript(anular).catch(() => {});
  }
  await page.evaluate(anular).catch(() => {});
}

/**
 * Da clic en `boton` (un locator) y espera hasta `espera` ms a que el portal entregue un PDF. Devuelve
 * { pdf: Buffer | null, como: texto para la bitácora }. Nunca lanza: sin PDF, la cotización sigue valiendo.
 */
export async function bajarPdf(page, boton, { espera = 45_000 } = {}) {
  const context = page.context();
  let pdf = null;
  let como = "";
  const nuevas = [];
  const pendientes = [];

  const tomar = (buf, desde) => {
    if (!pdf && esPdf(buf)) {
      pdf = buf;
      como = desde;
    }
  };
  const alDescargar = (d) =>
    pendientes.push(
      d
        .path()
        .then((ruta) => (ruta ? readFile(ruta) : null))
        .then((b) => tomar(b, "descarga"))
        .catch(() => {})
    );
  const alResponder = (r) => {
    const tipo = (r.headers()["content-type"] ?? "").toLowerCase();
    if (!tipo.includes("pdf") && !tipo.includes("octet-stream")) return;
    pendientes.push(r.body().then((b) => tomar(b, "respuesta del portal")).catch(() => {}));
  };
  const alAbrir = (p) => {
    nuevas.push(p);
    p.on("download", alDescargar);
  };

  try {
    await sinDialogoDeImpresion(context, page);
    page.on("download", alDescargar);
    context.on("response", alResponder);
    context.on("page", alAbrir);

    await boton.first().scrollIntoViewIfNeeded({ timeout: 10_000 }).catch(() => {});
    await boton.first().click({ timeout: 15_000 });

    const abiertas = () => [page, ...nuevas].filter((p) => !p.isClosed());
    const quienImprimio = async () => {
      for (const p of abiertas().reverse()) if ((await p.evaluate(() => window.__zsImpresiones ?? 0).catch(() => 0)) > 0) return p;
      return null;
    };
    const t0 = Date.now();
    let imprimio = null;
    while (!pdf && Date.now() - t0 < espera) {
      await page.waitForTimeout(1000);
      await Promise.all(pendientes.splice(0));
      // El portal pidió imprimir: su vista para imprimir ya está lista.
      if (!pdf && (imprimio = await quienImprimio())) break;
      // Pestaña nueva que muestra un PDF por dirección (visor de Chrome): se pide el archivo con la misma sesión.
      for (const p of nuevas) {
        if (pdf || p.isClosed()) continue;
        const url = p.url();
        if (/^https?:/.test(url) && !p.__zsPedida) {
          p.__zsPedida = true;
          // Primero desde la pestaña del portal (mismas cookies y mismo origen); si no, con la sesión del robot.
          tomar(await pedirDesde(page, url), "pestaña nueva");
          if (!pdf) {
            const r = await context.request.get(url, { timeout: 30_000 }).catch(() => null);
            if (r?.ok()) tomar(await r.body().catch(() => null), "pestaña nueva");
          }
        }
      }
    }
    await Promise.all(pendientes.splice(0));
    if (!pdf && imprimio) {
      // Vista para imprimir del portal (su propio formato): Chrome la guarda como PDF, como «Guardar como PDF».
      await imprimio.waitForLoadState("load", { timeout: 15_000 }).catch(() => {});
      await imprimio.waitForTimeout(1500);
      const cdp = await context.newCDPSession(imprimio).catch(() => null);
      const r = cdp ? await cdp.send("Page.printToPDF", { printBackground: true, preferCSSPageSize: true }).catch(() => null) : null;
      await cdp?.detach().catch(() => {});
      if (r?.data) tomar(Buffer.from(r.data, "base64"), "vista para imprimir del portal");
    }
    if (!pdf) {
      como = imprimio
        ? "el portal abrió su vista para imprimir y no se pudo guardar como PDF"
        : nuevas.length
          ? `se abrió otra pestaña sin PDF (${nuevas.map((p) => donde(p)).join(", ")})`
          : "el portal no entregó ningún PDF";
    }
  } catch (e) {
    como = `no se pudo dar clic (${e instanceof Error ? e.message.split("\n")[0].slice(0, 120) : e})`;
  } finally {
    page.off("download", alDescargar);
    context.off("response", alResponder);
    context.off("page", alAbrir);
    for (const p of nuevas) await p.close().catch(() => {});
  }
  return { pdf, como };
}

/** Pide un archivo desde la página del portal (con su sesión) y lo devuelve como Buffer, o null. */
async function pedirDesde(page, url) {
  const b64 = await page
    .evaluate(async (u) => {
      const r = await fetch(u, { credentials: "include" });
      if (!r.ok) return null;
      const bytes = new Uint8Array(await r.arrayBuffer());
      let s = "";
      for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      return btoa(s);
    }, url)
    .catch(() => null);
  return b64 ? Buffer.from(b64, "base64") : null;
}

/** Dominio y ruta de una pestaña, sin parámetros (pueden traer llaves de acceso). */
function donde(p) {
  try {
    const u = new URL(p.url());
    return u.host + u.pathname;
  } catch {
    return "?";
  }
}

/**
 * Botón por el texto que SE VE. getByRole usa el nombre accesible, y en Afirme a veces no es el texto (o el botón
 * queda marcado como oculto para lectores): el 2026-12-22 no encontró un «Continuar» que estaba a la vista.
 * Espera hasta `ms` a que esté visible y activo; null si no aparece. Los que tengan data-zs-visto no cuentan.
 */
export async function botonALaVista(p, re, ms = 15_000) {
  const t0 = Date.now();
  do {
    const i = await p
      .evaluate(
        ([fuente, banderas]) => {
          const r = new RegExp(fuente, banderas);
          return [...document.querySelectorAll("button, a")].findIndex((b) => b.getClientRects().length > 0 && !b.disabled && !b.hasAttribute("data-zs-visto") && r.test(b.innerText.trim()));
        },
        [re.source, re.flags]
      )
      .catch(() => -1);
    if (i >= 0) return p.locator("button, a").nth(i);
    await p.waitForTimeout(500);
  } while (Date.now() - t0 < ms);
  return null;
}

/** Botón o enlace visible cuyo texto (o valor, en un input) coincide con `texto`. */
export const botonConTexto = (page, texto) =>
  page
    .getByRole("button", { name: texto })
    .or(page.getByRole("link", { name: texto }))
    .filter({ visible: true });

/**
 * Intenta bajar el PDF original con el primer botón de `textos` que esté a la vista (en ese orden). Anota en la
 * bitácora cómo llegó o por qué no, y si no llegó guarda una captura de la pantalla. Devuelve el PDF o null.
 */
export async function pdfOriginal(page, textos, { paso = () => {}, nombre = "portal", espera } = {}) {
  for (const texto of textos) {
    const boton = botonConTexto(page, texto);
    if ((await boton.count().catch(() => 0)) === 0) continue;
    const { pdf, como } = await bajarPdf(page, boton, { espera });
    paso(pdf ? `PDF original de la aseguradora (${como})` : `sin PDF original con «${texto.source ?? texto}»: ${como}`);
    if (pdf) return pdf;
  }
  paso("no se pudo bajar el PDF original; la cotización sigue valiendo");
  const { capturar } = await import("./capturas.mjs");
  await capturar(page, `${nombre}_pdf`);
  return null;
}
