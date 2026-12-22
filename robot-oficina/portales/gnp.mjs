// GNP — Portal de Intermediarios (portalintermediarios.gnp.com.mx) y su cotizador de autos «Cotiza» (CYE).
//
// Escaneado el 2026-12-02 con la sesión abierta en la ventana del robot:
//  - El cotizador vive en un iframe de otro dominio (intermediarios.gnp.com.mx/.../cotiza-autos-cye). La dirección
//    directa `home/pagina-iframe?…menu=Cotiza Autos ID CTE` deja el iframe vacío: hay que entrar por el menú
//    Cotiza → pestaña «Autos» → Herramientas en línea → INDIVIDUALES «Autos» → «Cotiza». Ahí el iframe recibe su
//    dirección (lleva una llave de acceso: NUNCA se imprime ni se guarda) y se abre como pestaña propia.
//  - Formulario viejo (jQuery 1.7 / jQuery UI 1.8): cada menú es un `select` oculto con un autocompletado encima
//    (el `input` que le sigue). Sólo reaccionan a clics reales: clic en el input, escribir el inicio y clic en la
//    sugerencia `.ui-menu-item`. Orden: Nombre de negocio → Procedencia → Tipo → Modelo (año) → Descripción
//    (`input.esAutocomplete`, se busca «MARCA MODELO») → Forma de indemnización (VALOR COMERCIAL / CONVENIDO /
//    FACTURA, con su «+10%»).
//  - Los radios (tipo de persona, género, «Mostrar comparativo por») miden cero: se da clic en su `label`.
//  - «Cotizar» (#Recotizar) tiene una capa encima: se da clic con el ratón en su centro. Responde un XML
//    (…/cotizador/cotizar) con el folio, las coberturas de cada paquete, los descuentos automáticos de GNP y los
//    totales por periodicidad (A/S/T/M): prima neta, derechos, IVA, total, primer recibo y subsecuentes.
//  - Comparativo por «Periodicidad de pago» + Producto = un paquete con sus 4 formas de pago. Por «Producto» + una
//    periodicidad = los 7 paquetes (Amplia, Premium, Amplia Total, Esencial, Limitada, RC, Auto Elite).
//  - Prueba: Mazda 3 i Touring 4 ptas aut. 2017, C.P. 45110, hombre 15/05/1985: Amplia $8,472.19 contado
//    (neta $6,623.60, derechos $680, IVA $1,168.58; descuento de campaña 13 % y ajuste técnico 5 %). Valor
//    convenido $161,900; con valor comercial el precio fue el mismo.
//  - PDF (revisado en vivo el 2026-12-17, folio CIANNE261217060999): tras cotizar, el botón «Imprimir / Enviar
//    cotización» abre «Impresión y/o envío»: casillas de periodicidad (name A/M/S/T, máx. 3; o de productos si se
//    compara por producto) y «Tipo de envío» Impresión / Correo electrónico. Con «Impresión» + «Aceptar», GNP pide
//    POST …/impresor/impresion, que responde JSON con ARCHIVOS.CADENA_BINARIA = el PDF en base64 (4 páginas: datos,
//    prima por forma de pago, coberturas, avisos; sin comisiones), y luego abre una ventana con ese PDF. Se toma de la
//    respuesta. Sólo se imprime una vez por cotización (el botón queda desactivado). Nunca «Correo electrónico».
//  - Nunca «Elige», «Contrata», «Compra», «Comprar», el «Imprime» del paso 5 (es de la póliza) ni «Guardar».

import { ErrorCotizacion, SesionCerrada, aNumero, ddmmaaaa, esperar, mejorOpcion, normalizar } from "../lib/pagina.mjs";
import { versionConIA } from "../lib/version-ia.mjs";
import { camposUsuario, entrarConFormulario } from "../lib/entrada.mjs";
import { cotizarGMM } from "./gnp-gmm.mjs";
import { esPdf } from "../lib/pdf-portal.mjs";
import { capturar } from "../lib/capturas.mjs";

const PORTAL = "https://portalintermediarios.gnp.com.mx";

/**
 * ¿Hay sesión? El portal (Angular) tarda en pintar el «Bienvenido» de la página de inicio: se espera hasta ~12 s
 * antes de decir que no, para que la revisión periódica no dé por cerrada una sesión que sigue viva (pasó el
 * 2026-12-21: avisó «No apareció la pantalla de entrada de GNP» y la cotización de GMM sí salió).
 */
async function estaDentro(page) {
  for (let i = 0; i < 12; i++) {
    if (!page.url().startsWith(`${PORTAL}/home`)) return false;
    if ((await page.locator("input[type=password]").filter({ visible: true }).count().catch(() => 1)) > 0) return false;
    const bienvenido = await page.evaluate(() => /Bienvenid[oa]/.test(document.body?.innerText ?? "")).catch(() => false);
    if (bienvenido) return true;
    await page.waitForTimeout(1000);
  }
  return false;
}

/**
 * Con la sesión viva, GNP no muestra su pantalla de entrada: /sesion regresa a /home. Si eso pasa, no hay que
 * escribir claves: ya se está dentro (aunque la página de inicio no haya terminado de pintarse).
 */
async function sesionViva(page) {
  await page.goto(`${PORTAL}/sesion`, { waitUntil: "domcontentloaded", timeout: 60_000 }).catch(() => {});
  for (let i = 0; i < 10; i++) {
    await page.waitForTimeout(1000);
    if ((await page.locator("input[type=password]").filter({ visible: true }).count().catch(() => 0)) > 0) return false;
    if (page.url().startsWith(`${PORTAL}/home`)) return true;
  }
  return false;
}

/** Dirección del marco del cotizador, si ya la tiene (lleva llave: no se imprime). */
const marcoListo = (page) =>
  page
    .evaluate(() => [...document.querySelectorAll("iframe")].find((f) => f.offsetWidth > 400 && /^https:/.test(f.src))?.src ?? null)
    .catch(() => null);

async function esperarMarco(page, segundos) {
  for (let i = 0; i < segundos; i++) {
    await page.waitForTimeout(1000);
    const src = await marcoListo(page);
    if (src) return src;
  }
  return null;
}

/**
 * Cotiza → Autos → «Cotiza» y devuelve la dirección del marco. A veces el portal de GNP se queda en blanco
 * o el clic en «Cotiza» no hace nada hasta que se recarga la página (visto el 2026-12-16, también a mano):
 * por eso cada intento después del primero recarga, y si el marco llega vacío se recarga esa página también.
 */
async function direccionCotizador(page, intento, paso) {
  if (intento === 0) await page.goto(`${PORTAL}/home/cotiza`, { waitUntil: "domcontentloaded", timeout: 60_000 }).catch(() => {});
  else {
    paso(`el portal no abrió el cotizador; se recarga (intento ${intento + 1})`);
    await page.goto(`${PORTAL}/home/cotiza`, { waitUntil: "domcontentloaded", timeout: 60_000 }).catch(() => {});
    await page.reload({ waitUntil: "domcontentloaded", timeout: 60_000 }).catch(() => {});
  }
  await page.waitForLoadState("networkidle", { timeout: 20_000 }).catch(() => {});
  await page.waitForTimeout(3000);
  if (!(await estaDentro(page))) throw new SesionCerrada("GNP pide volver a entrar al Portal de Intermediarios.");

  const cotiza = () => page.locator("div.cohovtag", { hasText: /^\s*Cotiza\s*$/ }).filter({ visible: true }).first();

  // 1. La pestaña «Autos» (con el icono del carro), junto a Vida, GMM y Daños. Hay otros textos «Autos»
  //    escondidos en la página (un título y el desplegable de las otras pestañas): solo vale uno visible.
  //    La burbuja del asistente «¡Bienvenido!» (chat QUICKLY) puede tapar las pestañas: se minimiza antes.
  await page.locator("#modal-main.chat .btn-close").filter({ visible: true }).first().click({ timeout: 3000 }).catch(() => {});
  const pestana = page.getByRole("tab", { name: /^\s*Autos\b/ }).filter({ visible: true }).first();
  const pestanaTexto = page.getByText("Autos", { exact: true }).filter({ visible: true }).first();
  const enPestana = await pestana
    .waitFor({ state: "visible", timeout: 20_000 })
    .then(() => true)
    .catch(() => false);
  // Con la ventana angosta (visto el 2026-12-22) las pestañas solo muestran iconos, sin texto: van en el orden
  // Vida, GMM, Autos, Daños, así que se usa la tercera.
  const iconos = page.locator("[role=tab]").filter({ visible: true });
  // (Ojo: la burbuja del chat también tiene un «Autos»; por eso los iconos van antes que buscar el texto.)
  const soloIconos = !enPestana && (await iconos.count().catch(() => 0)) === 4;
  await (enPestana ? pestana : soloIconos ? iconos.nth(2) : pestanaTexto).click({ timeout: 15_000 }).catch(() => {});
  await page.waitForTimeout(2000);

  // 2. En «Herramientas en línea → Individuales», el desplegable «Autos» de la pestaña ya abierta.
  //    Puede haber dos «Autos» visibles (con la ventana angosta, el título bajo los iconos y el desplegable): se
  //    prueba del último al primero, porque el desplegable va abajo; un clic de más lo cerraría, por eso se revisa
  //    «Cotiza» después de cada uno.
  for (let i = 0; i < 2 && !(await cotiza().isVisible().catch(() => false)); i++) {
    const enPanel = page.getByRole("tabpanel").filter({ visible: true }).getByText("Autos", { exact: true }).filter({ visible: true });
    const lista = (await enPanel.count().catch(() => 0)) > 0 ? enPanel : page.getByText("Autos", { exact: true }).filter({ visible: true });
    const total = await lista.count().catch(() => 0);
    for (let k = total - 1; k >= 0 && !(await cotiza().isVisible().catch(() => false)); k--) {
      if (await lista.nth(k).evaluate((e) => !!e.closest("#modal-main, .chat")).catch(() => true)) continue; // la burbuja del chat
      await lista.nth(k).click({ timeout: 10_000 }).catch(() => {});
      await page.waitForTimeout(2000);
    }
  }
  if (!(await cotiza().isVisible().catch(() => false))) {
    const activa = await page.evaluate(() => [...document.querySelectorAll("[role=tab]")].findIndex((t) => /active/.test(t.className))).catch(() => "?");
    const autos = await page.getByText("Autos", { exact: true }).filter({ visible: true }).count().catch(() => "?");
    paso(`no se encontró «Cotiza» en Autos (pestaña ${enPestana ? "con nombre" : soloIconos ? "por icono" : "no encontrada"}; activa ${activa}; «Autos» visibles ${autos})`);
    return null;
  }
  await cotiza().click({ timeout: 15_000 });
  // A veces el clic en «Cotiza» no lleva a ningún lado (visto el 2026-12-22): si a los 10 s sigue en la misma
  // página, se vuelve a abrir el desplegable si hace falta y se da clic otra vez.
  for (let i = 0; i < 10 && page.url().includes("/home/cotiza"); i++) await page.waitForTimeout(1000);
  if (page.url().includes("/home/cotiza")) {
    if (!(await cotiza().isVisible().catch(() => false))) {
      const enPanel = page.getByRole("tabpanel").filter({ visible: true }).getByText("Autos", { exact: true }).filter({ visible: true });
      await enPanel.last().click({ timeout: 10_000 }).catch(() => {});
      await page.waitForTimeout(2000);
    }
    await cotiza().click({ timeout: 15_000 }).catch(() => {});
  }

  let src = await esperarMarco(page, 20);
  if (!src && page.url().includes("/home/pagina-iframe")) {
    // Llegó a la página del cotizador pero el marco quedó vacío: recargarla suele bastar.
    await page.reload({ waitUntil: "domcontentloaded", timeout: 60_000 }).catch(() => {});
    src = await esperarMarco(page, 20);
  }
  return src;
}

/** Entra al cotizador por el menú del portal y lo abre en una pestaña propia. */
async function abrirCotizador(page, paso = () => {}) {
  let src = null;
  for (let intento = 0; intento < 3 && !src; intento++) src = await direccionCotizador(page, intento, paso);
  if (!src) throw new ErrorCotizacion("El cotizador de autos de GNP no cargó en el portal (se intentó 3 veces, recargando). Si en tu navegador tampoco abre, es falla de GNP.");

  const cot = await page.context().newPage();
  cot.on("dialog", (d) => d.dismiss().catch(() => {}));
  try {
    await cot.goto(src, { waitUntil: "domcontentloaded", timeout: 60_000 });
    await cot.locator("#NombreNegocio + input").waitFor({ state: "visible", timeout: 60_000 });
  } catch {
    await cot.close().catch(() => {});
    throw new ErrorCotizacion("El cotizador de autos de GNP no abrió.");
  }
  await esperar(2000);
  return cot;
}

// ───────────────────────────── ayudas ─────────────────────────────

/**
 * «Imprimir / Enviar cotización» → periodicidad `per` (A/M/S/T) + «Impresión» → «Aceptar». El PDF llega en base64 en la
 * respuesta de …/impresor/impresion (ARCHIVOS.CADENA_BINARIA). Nunca se marca «Correo electrónico».
 */
async function imprimirCotizacion(p, per, paso) {
  const boton = p.getByRole("button", { name: /Imprimir\s*\/\s*Enviar cotizaci/i }).filter({ visible: true }).first();
  if (!(await boton.count())) {
    paso("no apareció «Imprimir / Enviar cotización»");
    return null;
  }
  paso("bajando el PDF de la cotización");
  await boton.scrollIntoViewIfNeeded().catch(() => {});
  await boton.click({ timeout: 15_000 }).catch(async (e) => {
    // Si algo lo tapa (visto el 2026-12-22), se anota qué es y se da el clic directo al botón.
    const encima = await boton
      .evaluate((b) => {
        const r = b.getBoundingClientRect();
        const x = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
        return x === b || b.contains(x) ? "nada" : `${x?.tagName ?? "?"}.${String(x?.className ?? "").slice(0, 60)}`;
      })
      .catch(() => "?");
    paso(`«Imprimir / Enviar cotización» no respondió al clic (lo tapa: ${encima}); se da clic directo`);
    await boton.evaluate((b) => b.click()).catch(() => {
      throw e;
    });
  });
  const aceptar = p.locator("input[name=esAceptar_btn]").filter({ visible: true }).first();
  await aceptar.waitFor({ state: "visible", timeout: 20_000 });

  const casilla = async (name, quiero) => {
    const etiqueta = p.locator(`label:has(input[type=checkbox][name="${name}"])`).filter({ visible: true }).first();
    if (!(await etiqueta.count())) return false;
    const marcada = async () => etiqueta.locator("input").first().isChecked().catch(() => false);
    if ((await marcada()) !== quiero) await etiqueta.click();
    await esperar(400);
    return (await marcada()) === quiero;
  };
  if (!(await casilla(per, true))) paso(`no se pudo marcar la periodicidad ${NOMBRE_PERIODO[per] ?? per} para el PDF`);
  if (!(await casilla("ChkCorreoElectronico", false))) throw new Error("no se pudo dejar sin marcar «Correo electrónico»");
  if (!(await casilla("Impresion", true))) throw new Error("no se pudo marcar «Impresión»");

  // La ventana que abre GNP con el PDF no hace falta: se cierra en cuanto aparece.
  const cerrar = (nueva) => nueva.close().catch(() => {});
  p.context().on("page", cerrar);
  try {
    const resp = p.waitForResponse((r) => /\/impresor\/impresion/i.test(r.url()) && r.request().method() === "POST", { timeout: 60_000 });
    await aceptar.click();
    const r = await resp;
    const json = await r.json().catch(() => null);
    if (!json) throw new Error("GNP no respondió la impresión");
    let b64 = json?.ARCHIVOS?.CADENA_BINARIA;
    if (typeof b64 !== "string") {
      // Por si GNP cambia la forma: cualquier texto que empiece como PDF en base64.
      const buscar = (o) => (typeof o === "string" ? (o.startsWith("JVBER") ? o : null) : o && typeof o === "object" ? Object.values(o).map(buscar).find(Boolean) ?? null : null);
      b64 = buscar(json);
    }
    if (!b64) throw new Error(`GNP no mandó el archivo (${String(json?.MENSAJE ?? json?.ESTATUS ?? "sin mensaje").slice(0, 120)})`);
    const pdf = Buffer.from(b64, "base64");
    if (!esPdf(pdf)) throw new Error(`lo que mandó GNP no es un PDF válido (${pdf.length} bytes)`);
    paso(`PDF original de GNP (${Math.round(pdf.length / 1024)} KB)`);
    return pdf;
  } finally {
    await esperar(1500);
    p.context().off("page", cerrar);
    // Aviso «Impresión de Cotización se realizó de manera exitosa»
    await p.locator(".ui-dialog:visible").getByRole("button", { name: /Aceptar/ }).first().click({ timeout: 5000 }).catch(() => {});
    // En autos el aviso sale en otra ventanita (.esMensaje) con «Aceptar» (.esAceptarPop); si se queda abierta
    // tapa todo lo demás (visto el 2026-12-22). Solo se acepta si es el aviso de la impresión.
    const msj = p.locator(".esMensaje").filter({ visible: true }).first();
    const texto = (await msj.innerText({ timeout: 3000 }).catch(() => "")).replace(/\s+/g, " ").trim();
    if (texto) {
      if (/impresi[oó]n|exitos|se realiz/i.test(texto)) await msj.locator(".esAceptarPop").first().click({ timeout: 5000 }).catch(() => {});
      else paso(`GNP avisó: «${texto.slice(0, 150)}»`);
    }
  }
}

const textoSelect = (p, id) => p.$eval(`#${id}`, (s) => s.options[s.selectedIndex]?.text?.trim() ?? "").catch(() => "");

/** Espera a que el autocompletado de un select esté visible y con opciones. */
async function listo(p, id, ms = 30_000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    const ok = await p
      .evaluate((i) => {
        const s = document.getElementById(i);
        return Boolean(s && s.options.length > 1 && s.nextElementSibling?.offsetParent);
      }, id)
      .catch(() => false);
    if (ok) return true;
    await esperar(500);
  }
  return false;
}

/** Sugerencias visibles del autocompletado abierto. */
const sugerencias = (p) => p.locator(".ui-autocomplete .ui-menu-item:visible");

/** Escribe en un autocompletado y espera sugerencias. Devuelve sus textos. */
async function buscar(p, input, texto, ms = 10_000) {
  await input.click();
  await input.press("Control+A");
  await input.press("Backspace");
  await p.keyboard.type(texto, { delay: 70 });
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    await esperar(600);
    const t = await sugerencias(p).allInnerTexts().catch(() => []);
    if (t.length) return t.map((x) => x.trim());
  }
  return [];
}

/** Elige en el autocompletado la sugerencia con ese texto (comparación sin acentos). */
async function clicSugerencia(p, texto) {
  const textos = (await sugerencias(p).allInnerTexts()).map((x) => x.trim());
  const i = textos.findIndex((t) => normalizar(t) === normalizar(texto));
  if (i < 0) return false;
  await sugerencias(p).nth(i).click();
  return true;
}

/** Elige una opción de un menú (select oculto + autocompletado). */
async function elegir(p, id, texto, { escribir, nombre } = {}) {
  if (!(await listo(p, id))) throw new ErrorCotizacion(`GNP no habilitó «${nombre ?? id}».`);
  const input = p.locator(`#${id} + input`);
  const ops = await buscar(p, input, escribir ?? texto.slice(0, 5));
  if (!(await clicSugerencia(p, texto))) {
    await p.keyboard.press("Escape");
    return { ok: false, ops };
  }
  for (let i = 0; i < 20; i++) {
    await esperar(500);
    if (normalizar(await textoSelect(p, id)) === normalizar(texto)) break;
  }
  await esperar(1500);
  if (normalizar(await textoSelect(p, id)) !== normalizar(texto)) throw new ErrorCotizacion(`GNP no aceptó «${texto}» en ${nombre ?? id}.`);
  return { ok: true, ops };
}

/** Clic en un radio (mide cero: se da clic en su etiqueta). */
async function clicRadio(p, name, value) {
  const radio = p.locator(`input[name="${name}"][value="${value}"]`);
  if (await radio.isChecked().catch(() => false)) return true;
  await p.locator(`label:has(input[name="${name}"][value="${value}"])`).first().click();
  await esperar(800);
  return radio.isChecked().catch(() => false);
}

/** Etiqueta de «Mostrar comparativo por». */
async function comparativoPor(p, texto) {
  await p.locator("label.label_radio", { hasText: new RegExp(`^\\s*${texto}\\s*$`) }).first().click();
  await esperar(2000);
}

/** Presiona «Cotizar» y devuelve el XML ya leído (o lanza el error que muestre GNP). */
async function cotizarAhora(p) {
  // A veces el clic no llega (capa de «cargando» encima, o el formulario aún ocupado): se reintenta.
  let r = null;
  for (let intento = 0; intento < 3 && !r; intento++) {
    for (let i = 0; i < 20; i++) {
      const libre = await p.evaluate(() => {
        const b = document.querySelector("#Recotizar");
        b.scrollIntoView({ block: "center" });
        const x = b.getBoundingClientRect();
        const e = document.elementFromPoint(x.x + x.width / 2, x.y + x.height / 2);
        return e === b || e?.classList.contains("hoverBtn") || b.contains(e) || e?.parentElement?.contains(b);
      });
      if (libre) break;
      await esperar(500);
    }
    const resp = p.waitForResponse((x) => /\/cotizador\/cotizar/.test(x.url()), { timeout: 30_000 }).catch(() => null);
    const c = await p.evaluate(() => {
      const x = document.querySelector("#Recotizar").getBoundingClientRect();
      return { x: x.x + x.width / 2, y: x.y + x.height / 2 };
    });
    await p.mouse.move(c.x, c.y);
    await esperar(300);
    await p.mouse.click(c.x, c.y);
    r = await resp;
    if (!r) {
      // Ventana de error de GNP («Los campos con (*) son obligatorios», etc.): se lee, se cierra y se reporta.
      const dialogo = p.locator(".ui-dialog:visible").last();
      if (await dialogo.count()) {
        const msg = (await dialogo.innerText().catch(() => "")).replace(/\s+/g, " ").replace(/\s*Aceptar\s*$/, "").replace(/^!\s*/, "").trim();
        await dialogo.getByRole("button", { name: /Aceptar|Cerrar/ }).first().click().catch(() => {});
        throw new ErrorCotizacion(`GNP no cotizó: «${msg.slice(0, 200)}»`);
      }
    }
  }
  if (!r) {
    const msg = await p
      .evaluate(() =>
        [...document.querySelectorAll(".ui-dialog, .mensajeError, .error, .esError")]
          .filter((e) => e.offsetParent && e.innerText.trim())
          .map((e) => e.innerText.trim())
          .join(" ")
      )
      .catch(() => "");
    throw new ErrorCotizacion(msg ? `GNP no cotizó: «${msg.replace(/\s+/g, " ").slice(0, 200)}»` : "GNP no respondió al cotizar.");
  }
  const xml = await r.text().catch(() => "");
  await esperar(2500);
  const datos = await p.evaluate((x) => {
    const d = new DOMParser().parseFromString(x, "text/xml");
    const txt = (n, sel) => n.querySelector(sel)?.textContent?.trim() ?? null;
    const errores = [...d.querySelectorAll("ERROR, MENSAJE, DESC_ERROR")].map((e) => e.textContent.trim()).filter(Boolean);
    return {
      folio: txt(d, "SOLICITUD > NUM_COTIZACION") ?? txt(d, "NUM_COTIZACION"),
      errores,
      paquetes: [...d.querySelectorAll("PAQUETES > PAQUETE")].map((pq) => ({
        nombre: txt(pq, "DESC_PAQUETE"),
        coberturas: [...pq.querySelectorAll("COBERTURA")].map((c) => ({ nombre: txt(c, "NOMBRE"), suma: txt(c, "SUMA_ASEGURADA"), deducible: txt(c, "DEDUCIBLE") })),
        descuentos: [...pq.querySelectorAll("DESCUENTO")].filter((e) => e.querySelector("CVE_DESCUENTO")).map((e) => ({ desc: txt(e, "DESCRIPCION"), valor: Number(txt(e, "VALOR")) })),
        totales: Object.fromEntries(
          [...pq.querySelectorAll("TOTAL_PRIMA")].map((t) => [
            txt(t, "CVE_PERIODICIDAD"),
            Object.fromEntries([...t.querySelectorAll("CONCEPTO_ECONOMICO")].map((c) => [txt(c, "NOMBRE"), Number(txt(c, "MONTO"))])),
          ])
        ),
      })),
    };
  }, xml);
  if (!datos.paquetes.length) {
    throw new ErrorCotizacion(datos.errores.length ? `GNP no cotizó: «${datos.errores.join(" ").slice(0, 200)}»` : "GNP no devolvió paquetes.");
  }
  return datos;
}

const PROCEDENCIA = { RESIDENTE: "VEHÍCULOS RESIDENTES", FRONTERIZO: "VEHÍCULOS FRONTERIZOS", LEGALIZADO: "VEHÍCULOS LEGALIZADOS" };
const TIPO = { AUTO: "AUTOMÓVIL", PICKUP: "CAMIONES (HASTA 1.5 TONS.)", CAMION: "CAMIONES (HASTA 1.5 TONS.)", MOTO: "MOTOCICLETA" };
const VALOR = { COMERCIAL: "VALOR COMERCIAL", CONVENIDO: "VALOR CONVENIDO", FACTURA: "VALOR FACTURA" };
const PAQUETE = { AMPLIA: "Amplia", LIMITADA: "Limitada", RC: "Responsabilidad Civil" };
const PERIODO = { CONTADO: "A", SEMESTRAL: "S", TRIMESTRAL: "T", MENSUAL: "M" };
const NOMBRE_PERIODO = { A: "Anual", S: "Semestral", T: "Trimestral", M: "Mensual" };

const pesos = (n) => `$${Number(n).toLocaleString("es-MX", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
/** «POR DESCUENTO DE CAMPANIA» → «campaña»; «PCT AJUSTE TECNICO» → «ajuste técnico». */
const nombreDescuento = (d) =>
  String(d ?? "")
    .replace(/^(POR )?DESCUENTO (DE |POR )?/i, "")
    .replace(/^PCT /i, "")
    .replace(/CAMPANIA/i, "campaña")
    .replace(/TECNICO/i, "técnico")
    .toLowerCase()
    .trim();
const redondo = (n) => (Number.isFinite(n) ? Math.round(n * 100) / 100 : null);

/** Quita la marca y el modelo del inicio de una descripción de GNP («MAZDA 3I TOURING…» → «I TOURING…»). */
function sinMarcaModelo(texto, marca, modelo) {
  let t = normalizar(texto);
  const m = normalizar(marca);
  if (m && t.startsWith(`${m} `)) t = t.slice(m.length + 1);
  const palabrasMarca = new Set(m.split(" "));
  const mod = normalizar(modelo).split(" ").filter((w) => w && !palabrasMarca.has(w));
  for (const forma of [mod.join(" "), mod.join("")]) {
    if (forma && t.startsWith(forma)) return t.slice(forma.length).trim();
  }
  return t;
}

/** Elige la descripción del vehículo entre las sugerencias de GNP. */
function elegirDescripcion(opciones, v) {
  const limpias = opciones.map((o) => ({ o, t: sinMarcaModelo(o, v.marca ?? "", v.modelo ?? "") }));
  const { elegida, empatadas } = mejorOpcion(
    limpias.map((x) => x.t),
    v.version ?? "",
    { transmision: v.transmision }
  );
  const original = (t) => limpias.find((x) => x.t === t)?.o;
  if (elegida) return { elegida: original(elegida), empatadas: [] };
  const pv = normalizar(v.version ?? "");
  const puertas = v.puertas ?? (/\bSEDAN\b/.test(pv) ? 4 : /\b(HATCHBACK|HATCH|HB)\b/.test(pv) ? 5 : null);
  if (puertas) {
    const re = puertas === 4 ? /\b4 ?(P|PTAS|PTS|PUERTAS)\b|\bSEDAN\b/ : /\b5 ?(P|PTAS|PTS|PUERTAS)\b|\bHB\b|\bHATCHBACK\b/;
    const con = empatadas.filter((t) => re.test(t));
    if (con.length === 1) return { elegida: original(con[0]), empatadas: [] };
  }
  return { elegida: null, empatadas: empatadas.map(original) };
}

// ───────────────────────────── cotizar ─────────────────────────────

async function cotizarAutos(page, datos, { registrar = () => {} } = {}) {
  const v = datos.vehiculo ?? {};
  const cob = datos.coberturas ?? {};
  const conductor = datos.conductor ?? {};
  const avisos = [];
  const paso = (t) => registrar(`  GNP: ${t}`);

  const tipo = v.tipo ?? "AUTO";
  const procedencia = v.procedencia ?? "RESIDENTE";
  if (!conductor.codigoPostal) throw new ErrorCotizacion("Falta el código postal.");
  if (!conductor.fechaNacimiento) throw new ErrorCotizacion("GNP pide la fecha de nacimiento del conductor.");
  if (!TIPO[tipo]) throw new ErrorCotizacion(`GNP no tiene el tipo de vehículo «${tipo}».`);
  const paquete = cob.paquete ?? "AMPLIA";
  const formaPago = datos.formaPago ?? "CONTADO";

  paso("abriendo el cotizador");
  const p = await abrirCotizador(page, paso);
  try {
    // 1. Vehículo
    await elegir(p, "NombreNegocio", "Fuerza Productora Regular Autos", { escribir: "Fuerza", nombre: "Nombre de negocio" });
    const proc = await elegir(p, "ProcedenciaVehiculo", PROCEDENCIA[procedencia], { escribir: PROCEDENCIA[procedencia].slice(10, 15), nombre: "Procedencia" });
    if (!proc.ok) throw new ErrorCotizacion(`GNP no tiene «${PROCEDENCIA[procedencia]}» en este cotizador.`);
    const tip = await elegir(p, "TipoVehiculo", TIPO[tipo], { escribir: TIPO[tipo].slice(0, 5), nombre: "Tipo de vehículo" });
    if (!tip.ok) throw new ErrorCotizacion(`GNP no tiene «${TIPO[tipo]}» para ${PROCEDENCIA[procedencia].toLowerCase()}.`);
    const an = await elegir(p, "Modelo", String(v.anio), { escribir: String(v.anio), nombre: "Modelo" });
    if (!an.ok) throw new ErrorCotizacion(`GNP no cotiza modelo ${v.anio}.`);

    paso(`buscando ${v.anio} ${v.marca} ${v.modelo} ${v.version ?? ""}`);
    const desc = p.locator("input.esAutocomplete").first();
    await desc.waitFor({ state: "visible", timeout: 30_000 });
    const marcaN = normalizar(v.marca ?? "");
    const modeloSolo = normalizar(v.modelo ?? "")
      .split(" ")
      .filter((w) => w && !marcaN.split(" ").includes(w))
      .join(" ");
    let opciones = [];
    for (const q of [`${marcaN} ${modeloSolo}`.trim(), modeloSolo, marcaN].filter(Boolean)) {
      opciones = await buscar(p, desc, q);
      if (opciones.length) break;
    }
    if (!opciones.length) {
      await p.keyboard.press("Escape");
      throw new ErrorCotizacion(`GNP no encontró ${v.marca} ${v.modelo} ${v.anio}.`);
    }
    let { elegida, empatadas } = elegirDescripcion(opciones, v);
    const ia = await versionConIA("GNP", opciones, v, paso);
    if (ia.aviso) avisos.push(ia.aviso);
    if (ia.elegida) {
      elegida = ia.elegida;
      empatadas = [];
    }
    if (!elegida && empatadas.length > 1 && empatadas.length <= 4 && normalizar(v.version ?? "")) {
      elegida = empatadas[0];
      avisos.push(`GNP tiene varias versiones parecidas; se usó «${elegida}». Otras: ${empatadas.slice(1).join(" · ")}.`);
    }
    if (!elegida) {
      await p.keyboard.press("Escape");
      throw new ErrorCotizacion(`Hay varias versiones posibles de ${v.marca} ${v.modelo} ${v.anio} en GNP; indica cuál: ${opciones.slice(0, 12).join(" · ")}.`);
    }
    if (!(await clicSugerencia(p, elegida))) throw new ErrorCotizacion(`GNP no dejó elegir «${elegida}».`);
    for (let i = 0; i < 30; i++) {
      await esperar(500);
      if ((await listo(p, "FormaIndemnizacion", 500)) && normalizar(await desc.inputValue()) === normalizar(elegida)) break;
    }
    await esperar(1500);
    if (normalizar(await desc.inputValue()) !== normalizar(elegida)) throw new ErrorCotizacion(`GNP no aceptó la versión «${elegida}».`);

    // Al elegir la versión, GNP carga solo su valor (VALOR CONVENIDO y la suma): si se cambia antes de que termine,
    // lo borra y al cotizar dice «Los campos con (*) son obligatorios».
    const valor = v.valor ?? "COMERCIAL";
    for (let i = 0; i < 40 && !(await textoSelect(p, "FormaIndemnizacion")); i++) await esperar(500);
    await esperar(1500);
    const ponerValor = () => elegir(p, "FormaIndemnizacion", VALOR[valor], { escribir: VALOR[valor].slice(0, 9), nombre: "Forma de indemnización" }).catch(() => ({ ok: false }));
    await ponerValor();

    // 2. Contratante y conductor
    if (!(await clicRadio(p, "esTipoPersona_rd", (datos.tipoPersona ?? "FISICA") === "MORAL" ? "M" : "F"))) {
      throw new ErrorCotizacion("GNP no dejó elegir el tipo de persona.");
    }
    const cp = p.locator("#CodigoPostal");
    await cp.click();
    await cp.press("Control+A");
    await p.keyboard.type(String(conductor.codigoPostal).trim(), { delay: 70 });
    await p.keyboard.press("Tab");
    await esperar(3000);

    const nac = ddmmaaaa(conductor.fechaNacimiento);
    const fn = p.locator("#FechaNacimiento");
    await fn.click();
    await fn.press("Control+A");
    await p.keyboard.type(nac, { delay: 60 });
    await p.keyboard.press("Escape");
    await esperar(1000);
    if ((await fn.inputValue()) !== nac) throw new ErrorCotizacion("GNP no aceptó la fecha de nacimiento del conductor.");

    let sexo = conductor.sexo;
    if (sexo !== "H" && sexo !== "M") {
      sexo = "H";
      avisos.push("No venía el sexo del conductor: GNP cotizó como hombre.");
    }
    if (!(await clicRadio(p, "esGenero_rd", sexo === "M" ? "M" : "V"))) throw new ErrorCotizacion("GNP no dejó elegir el género del conductor.");

    // 3. Paquete pedido con sus 4 formas de pago
    paso("cotizando");
    await comparativoPor(p, "Periodicidad de pago");
    const prod = await elegir(p, "Producto", PAQUETE[paquete], { escribir: PAQUETE[paquete].slice(0, 5), nombre: "Producto" });
    if (!prod.ok) throw new ErrorCotizacion(`GNP no ofrece el paquete «${PAQUETE[paquete]}» para este auto.`);
    // Revisión final: la forma de indemnización a veces se borra sola.
    if (normalizar(await textoSelect(p, "FormaIndemnizacion")) !== normalizar(VALOR[valor])) await ponerValor();
    const valorFinal = await textoSelect(p, "FormaIndemnizacion");
    if (!valorFinal) throw new ErrorCotizacion("GNP dejó vacía la forma de indemnización.");
    if (normalizar(valorFinal) !== normalizar(VALOR[valor])) avisos.push(`GNP no ofrece ${VALOR[valor].toLowerCase()} para este auto; se cotizó con ${valorFinal.toLowerCase()}.`);
    const r1 = await cotizarAhora(p);
    const pq = r1.paquetes.find((x) => normalizar(x.nombre) === normalizar(PAQUETE[paquete])) ?? r1.paquetes[0];
    const tot = pq.totales[PERIODO[formaPago]];
    if (!tot?.TOTAL_PAGAR) throw new ErrorCotizacion(`GNP no dio precio en forma de pago ${formaPago.toLowerCase()}.`);

    // PDF de GNP de esta cotización (antes de comparar paquetes: así trae el paquete pedido con su forma de pago).
    const pdf = await imprimirCotizacion(p, PERIODO[formaPago], paso).catch((e) => {
      paso(`no se pudo bajar el PDF de GNP: ${e instanceof Error ? e.message.split("\n")[0] : e}`);
      return null;
    });
    if (!pdf) await capturar(p, "GNP_pdf");

    // 4. Los demás paquetes en la misma forma de pago (sólo para avisos; si falla, no importa)
    let otros = [];
    try {
      paso("comparando paquetes");
      await comparativoPor(p, "Producto");
      if (await listo(p, "ViaPago", 3000)) {
        if (normalizar(await textoSelect(p, "ViaPago")) !== "INTERMEDIARIO") await elegir(p, "ViaPago", "Intermediario", { escribir: "Inter" });
      }
      const per = NOMBRE_PERIODO[PERIODO[formaPago]];
      const ok = await elegir(p, "PeriodicidadPago", per, { escribir: per.slice(0, 4), nombre: "Periodicidad" });
      if (ok.ok) {
        const r2 = await cotizarAhora(p);
        otros = r2.paquetes
          .filter((x) => normalizar(x.nombre) !== normalizar(pq.nombre) && x.totales[PERIODO[formaPago]]?.TOTAL_PAGAR)
          .map((x) => `${x.nombre} ${pesos(x.totales[PERIODO[formaPago]].TOTAL_PAGAR)}`);
      }
    } catch (e) {
      paso(`no se pudieron comparar los demás paquetes (${e.message})`);
    }

    // 5. Resultado
    const cober = (pre) => pq.coberturas.find((c) => normalizar(c.nombre).startsWith(normalizar(pre)));
    const sumaVeh = aNumero(cober("DAÑOS MATERIALES")?.suma ?? cober("ROBO TOTAL")?.suma);
    const pctDed = (c) => {
      if (!c?.deducible) return null;
      if (/%/.test(c.deducible)) return aNumero(c.deducible);
      const d = aNumero(c.deducible);
      const s = aNumero(c.suma);
      return d && s ? Math.round((d / s) * 1000) / 10 : null;
    };
    if (paquete === "AMPLIA" && cob.deducibleDM) {
      const d = pctDed(cober("DAÑOS MATERIALES PÉRDIDA PARCIAL") ?? cober("DAÑOS MATERIALES"));
      if (d !== null && d !== cob.deducibleDM) avisos.push(`GNP dejó deducible de daños materiales en ${d} % (se pidió ${cob.deducibleDM} %).`);
    }
    if (paquete !== "RC" && cob.deducibleRT) {
      const d = pctDed(cober("ROBO TOTAL"));
      if (d !== null && d !== cob.deducibleRT) avisos.push(`GNP dejó deducible de robo total en ${d} % (se pidió ${cob.deducibleRT} %).`);
    }
    const rc = aNumero(cober("RESPONSABILIDAD CIVIL DAÑOS A TERCEROS")?.suma ?? cober("RESPONSABILIDAD CIVIL")?.suma);
    if (cob.responsabilidadCivil && rc && rc !== cob.responsabilidadCivil) avisos.push(`GNP da RC de ${pesos(rc)} (se pidió ${pesos(cob.responsabilidadCivil)}).`);
    const gmo = aNumero(cober("GASTOS MÉDICOS OCUPANTES")?.suma);
    if (cob.gastosMedicosOcupantes && gmo && gmo !== cob.gastosMedicosOcupantes) avisos.push(`GNP da gastos médicos de ${pesos(gmo)} (se pidió ${pesos(cob.gastosMedicosOcupantes)}).`);
    const faltan = [];
    if (cob.muerteConductor && !cober("ACCIDENTES AUTOMOVILÍSTICOS AL CONDUCTOR") && !pq.coberturas.some((c) => /CONDUCTOR/.test(normalizar(c.nombre)))) faltan.push("muerte del conductor");
    if (cob.rcDanosOcupantes && !pq.coberturas.some((c) => /OCUPANTES/.test(normalizar(c.nombre)) && /RESPONSABILIDAD|RC/.test(normalizar(c.nombre)))) faltan.push("RC ocupantes");
    if (cob.rcComplementariaPersonas) faltan.push("RC complementaria");
    for (const e of new Set(cob.extras ?? [])) faltan.push(e.toLowerCase().replace(/_/g, " "));
    if (faltan.length) avisos.push(`El cotizador rápido de GNP no deja agregar coberturas; no incluye: ${faltan.join(", ")}.`);

    const desc0 = pq.descuentos.filter((d) => d.valor > 0);
    if (desc0.length && tot.DESCUENTO) {
      avisos.push(`GNP aplicó sus descuentos automáticos (${desc0.map((d) => `${nombreDescuento(d.desc)} ${Math.round(d.valor * 100)} %`).join(", ")}): ${pesos(Math.abs(tot.DESCUENTO))}. No tiene descuento del agente.`);
    }
    if (formaPago !== "CONTADO" && tot.NUM_RECIBOS_SUBS) {
      avisos.push(`Primer pago ${pesos(tot.PRIMER_RECIBO)} y ${tot.NUM_RECIBOS_SUBS} pagos de ${pesos(tot.RECIBO_SUBSECUENTE)} (recargo por fraccionar ${pesos(tot.RECARGO_FRACCIONAMIENTO ?? 0)}).`);
    }
    if (otros.length) avisos.push(`Otros paquetes GNP (${NOMBRE_PERIODO[PERIODO[formaPago]].toLowerCase()}): ${otros.join(" · ")}.`);
    if (datos.vigenciaInicio && datos.vigenciaInicio !== new Date().toLocaleDateString("en-CA", { timeZone: "America/Mexico_City" })) {
      avisos.push("GNP: se cotizó con vigencia desde hoy.");
    }
    if (datos.notas) avisos.push(`El robot no aplica las notas escritas a mano: «${String(datos.notas).slice(0, 150)}». Revísalas.`);
    avisos.push(`Coberturas por defecto del paquete de GNP.${pdf ? "" : " No se pudo bajar el PDF de GNP."}`);

    const valorUsado = (await textoSelect(p, "FormaIndemnizacion")).toLowerCase();
    const resultado = {
      numeroCotizacion: r1.folio,
      paquete: `${pq.nombre} GNP`,
      formaPago,
      primaTotal: redondo(tot.TOTAL_PAGAR),
      primaNeta: redondo(tot.PRIMA_NETA),
      derechoPoliza: redondo(tot.DERECHOS_POLIZA),
      iva: redondo(tot.IVA),
      bonificacion: null,
      sumaAseguradaVehiculo: sumaVeh,
      otrasFormasPago: Object.entries(PERIODO)
        .filter(([f]) => f !== formaPago)
        .map(([f, k]) => ({ formaPago: f, primaTotal: redondo(pq.totales[k]?.TOTAL_PAGAR) }))
        .filter((o) => o.primaTotal > 0),
      coberturas: pq.coberturas.slice(0, 40).map((c) => ({
        cobertura: c.nombre,
        sumaAsegurada: c.suma || null,
        deducible: c.deducible && !/no aplica/i.test(c.deducible) ? c.deducible : null,
        prima: null,
      })),
      avisos: [`Vehículo en GNP: ${elegida}, ${valorUsado}.`, ...avisos].slice(0, 10),
    };
    return { resultado, pdf };
  } finally {
    await p.close().catch(() => {});
  }
}

export default {
  clave: "GNP",
  nombre: "GNP",
  urlGuardia: `${PORTAL}/home/cotiza`,
  mantenerCadaMin: 10,
  esperaCarga: 8000,
  estaDentro,

  async mantener(page) {
    await page.goto(this.urlGuardia, { waitUntil: "domcontentloaded", timeout: 60_000 }).catch(() => {});
    await page.waitForTimeout(this.esperaCarga);
    return estaDentro(page);
  },

  camposClave: camposUsuario("Correo del Portal de Intermediarios"),
  async entrar(page, claves) {
    if (await sesionViva(page)) return { ok: true };
    return entrarConFormulario(page, this, claves, {
      urlEntrada: `${PORTAL}/sesion`,
      usuario: (p) => p.locator("input[name^=correo]"),
      contrasena: (p) => p.locator("input[type=password]").filter({ visible: true }),
      boton: (p) => p.locator("#btnLogin"),
    });
  },
  cotizar: {
    AUTOS: cotizarAutos,
    GMM: (page, datos, ctx) => cotizarGMM(page, datos, ctx, { estaDentro }),
  },
};
