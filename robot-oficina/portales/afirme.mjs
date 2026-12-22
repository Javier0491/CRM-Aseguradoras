// Afirme — Portal Cercanía 360 (www.afirmeseguros.com/cercania360) y su «Nuevo Cotizador Autos».
//
// Escaneado el 2026-12-02 con la sesión abierta en la ventana del robot:
//  - El cotizador (cotizadorautos.afirmeseguros.com/CotizadorAutosResidentes) NO se abre directo («Error al iniciar el
//    cotizador»): cada vez se entra por Cercanía → «Cotización y Emisión» → «Nuevo Cotizador Autos», que abre otra
//    pestaña con su propio pase. Al entrar a Cercanía a veces sale «Confirmación de correo electrónico»: se cierra con
//    «Omitir por ahora» (nunca «Enviar código»).
//  - Paso 1 (Angular, menús ng-select): Origen NACIONAL/FRONTERIZO; tipo AUTO/CAMION/PICK UP (cuadros con imagen);
//    Año (texto); Marca → Tipo (submarca) → «Búsqueda de Vehículo», que lista «107483 - MAZDA MAZDA3 I TOURING L4 2.5L
//    188 CP 4 PUERTAS AUT». Persona Física/Moral, sexo y fecha de nacimiento (opcionales), C.P. (llena estado y
//    municipio), vigencia (hoy a un año) y Tipo de suma asegurada. «Cotizar» → POST vehicleinsurance-api/v3/quotes por
//    cada tarjeta (modalidad «Reparación y/o Pago de daños» / «Pago de Daños» × AMPLIA / LIMITADA / RC).
//  - Paso 2: clic en la tarjeta → «Detalle de coberturas». Cada cambio de «Descuento» (`discountQuote`) vuelve a cotizar
//    (POST /quotes) con las casillas que estén marcadas: así se contratan las opcionales (marcar la casilla no recalcula
//    sola). El máximo de descuento lo dice un aviso «El maximo permitido para el negocio es N» (25 ese día).
//    «Accidentes automovilísticos al conductor» pide la fecha de nacimiento del conductor en una ventana al recalcular.
//  - La respuesta del POST trae prima total, neta, IVA, derecho, las 4 formas de pago (pago inicial, número de recibos
//    subsecuentes e importe) y cada cobertura con su prima: de ahí se lee el resultado.
//  - Prueba: Mazda 3 i Touring 2017 aut., C.P. 45110, Amplia reparación: $14,920.70 → $11,628.43 con 25 %; con
//    accidentes al conductor $11,738.71.
//  - PDF (revisado en vivo el 2026-12-17, cotización 64722745): «Continuar» del paso 2 NO emite: guarda la tarjeta
//    elegida y lleva a «Comparativa de cotizaciones» con «No. Cotización: N» y los botones «Ver formato de
//    cotización», «Editar» y «Continuar a emisión». «Ver formato» abre una ventana con el PDF en un iframe
//    `data:application/pdf;base64,…` (2 páginas: datos, coberturas, formas de pago, clave del agente; sin comisiones)
//    y botones «Descargar PDF» / «Enviar». Se lee el PDF del iframe y se cierra con «Cerrar».
//  - Nunca «Continuar a emisión», «Emitir» ni «Enviar». Nunca tocar «Cesión de Comisión».

import { ErrorCotizacion, SesionCerrada, aNumero, ddmmaaaa, esperar, mejorOpcion, normalizar } from "../lib/pagina.mjs";
import { versionConIA } from "../lib/version-ia.mjs";
import { camposUsuario, entrarConFormulario } from "../lib/entrada.mjs";
import { elegirMarca, elegirTipo } from "../lib/vehiculo.mjs";
import { bajarPdf, botonALaVista, esPdf } from "../lib/pdf-portal.mjs";
import { capturar } from "../lib/capturas.mjs";

const CERCANIA = "https://www.afirmeseguros.com/cercania360";

async function cerrarAvisoCorreo(page) {
  const omitir = page.getByText("Omitir por ahora", { exact: true }).first();
  if (await omitir.isVisible().catch(() => false)) {
    await omitir.click().catch(() => {});
    await page.waitForTimeout(1000);
  }
}

async function estaDentro(page) {
  if (!page.url().startsWith(CERCANIA)) return false;
  if ((await page.locator("input[type=password]").filter({ visible: true }).count().catch(() => 1)) > 0) return false;
  // El menú lateral se esconde si la ventana es angosta: basta con que la opción exista o con el saludo
  // del portal («bienvenido a tu Portal Cercanía»), aunque no se vea.
  const opcion = await page.getByText("Cotización y Emisión", { exact: true }).count().catch(() => 0);
  if (opcion > 0) return true;
  return page
    .evaluate(() => /bienvenid[oa] a tu Portal Cercan/i.test(document.body?.innerText ?? ""))
    .catch(() => false);
}

/** Abre el cotizador desde Cercanía y devuelve su pestaña. */
async function abrirCotizador(page) {
  await page.goto(`${CERCANIA}/#/cotizaryemitir`, { waitUntil: "domcontentloaded", timeout: 60_000 }).catch(() => {});
  await page.waitForTimeout(6000);
  await cerrarAvisoCorreo(page);
  if (!(await estaDentro(page))) throw new SesionCerrada("Afirme pide volver a entrar a Cercanía.");
  const boton = page.getByText("Nuevo Cotizador Autos", { exact: true }).first();
  if (!(await boton.isVisible().catch(() => false))) {
    await page.getByText("Auto", { exact: true }).first().click().catch(() => {});
    await page.waitForTimeout(1500);
  }
  const [cot] = await Promise.all([page.context().waitForEvent("page", { timeout: 30_000 }).catch(() => null), boton.click()]);
  if (!cot) throw new ErrorCotizacion("Afirme no abrió su cotizador de autos.");
  cot.on("dialog", (d) => d.dismiss().catch(() => {}));
  await cot.waitForLoadState("domcontentloaded").catch(() => {});
  const listo = await cot
    .locator("ng-select[formcontrolname=brandId]")
    .waitFor({ state: "visible", timeout: 60_000 })
    .then(() => true)
    .catch(() => false);
  if (!listo) {
    const msg = await textoModal(cot);
    await cot.close().catch(() => {});
    throw new ErrorCotizacion(msg ? `Afirme no abrió el cotizador: «${msg}»` : "El cotizador de Afirme no cargó.");
  }
  await esperar(1500);
  return cot;
}

// ───────────────────────────── ayudas ─────────────────────────────

const VER_FORMATO = /^Ver formato de cotizaci[oó]n$/i;

/**
 * Paso 2 → «Continuar» (guarda la tarjeta elegida; no emite) → «Comparativa de cotizaciones» → «Ver formato de
 * cotización» → PDF de la ventana (el del iframe o, si no viene ahí, «Descargar PDF»). Devuelve { folio, pdf, total }.
 * Nunca «Continuar a emisión» ni «Enviar».
 */
export async function guardarConPdf(p, paso) {
  if (await p.locator("ngb-modal-window").count()) throw new Error(`hay una ventana abierta: «${(await textoModal(p))?.slice(0, 120)}»`);
  let ver = await botonALaVista(p, VER_FORMATO, 0);
  if (!ver) {
    const continuar = await botonALaVista(p, /^Continuar$/i);
    if (!continuar) {
      const botones = await p
        .evaluate(() => [...document.querySelectorAll("button")].filter((b) => b.offsetParent).map((b) => b.innerText.trim() + (b.disabled ? " (apagado)" : "")).filter(Boolean).slice(0, 12).join(" | "))
        .catch(() => "?");
      throw new Error(`no está el botón «Continuar» (botones a la vista: ${botones})`);
    }
    paso("guardando la cotización");
    await continuar.click();
    for (let i = 0; i < 60 && !ver; i++) {
      ver = await botonALaVista(p, VER_FORMATO, 1000);
      const msg = ver ? null : await textoModal(p);
      if (msg) throw new Error(`Afirme dijo: «${msg.slice(0, 150)}»`);
    }
  }
  await esperar(1500);
  const texto = (await p.locator("body").innerText()).replace(/\s+/g, " ");
  const folio = (texto.match(/No\. Cotizaci[oó]n:\s*(\d+)/i) ?? [])[1] ?? null;
  const total = aNumero((texto.match(/Prima Total\s*\$\s*([\d,]+\.\d\d)/i) ?? [])[1]);
  if (folio) paso(`cotización guardada con número ${folio}`);
  if (!ver) {
    paso("no apareció «Ver formato de cotización»: sin PDF de Afirme");
    return { folio, pdf: null, total };
  }

  await ver.click();
  const marco = p.locator("ngb-modal-window iframe[src^='data:application/pdf']").first();
  const listo = await marco
    .waitFor({ state: "attached", timeout: 30_000 })
    .then(() => true)
    .catch(() => false);
  let pdf = null;
  let como = "de la ventana";
  if (listo) {
    const src = (await marco.getAttribute("src")) ?? "";
    const b = Buffer.from(src.slice(src.indexOf(",") + 1).split("#")[0], "base64");
    if (esPdf(b)) pdf = b;
  }
  if (!pdf) {
    const descargar = await botonALaVista(p, /^Descargar( PDF)?$/i);
    if (descargar) ({ pdf, como } = await bajarPdf(p, descargar));
    else como = "no apareció «Descargar PDF»";
  }
  paso(pdf ? `PDF original de Afirme (${Math.round(pdf.length / 1024)} KB, ${como})` : `sin PDF de Afirme: ${como}`);
  await (await botonALaVista(p, /^Cerrar$/i, 0))?.click({ timeout: 5000 }).catch(() => {});
  return { folio, pdf, total };
}

const modal = (p) => p.locator("ngb-modal-window").last();

async function textoModal(p) {
  if (!(await p.locator("ngb-modal-window").count())) return null;
  return (await modal(p).innerText().catch(() => "")).replace(/\s+/g, " ").trim();
}

/** Opciones del menú ng-select abierto. */
const opcionesAbiertas = (p) => p.evaluate(() => [...document.querySelectorAll("ng-dropdown-panel .ng-option")].map((o) => o.innerText.trim()).filter((t) => t && !/No items found|Sin resultados/i.test(t)));

/** Abre un ng-select y espera a que tenga opciones. */
async function abrirMenu(p, nombre, ms = 25_000) {
  const sel = p.locator(`ng-select[formcontrolname=${nombre}]`);
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    if (!(await p.locator("ng-dropdown-panel").count())) await sel.click();
    await esperar(700);
    const o = await opcionesAbiertas(p);
    if (o.length) return o;
    await p.keyboard.press("Escape");
    await esperar(800);
  }
  return [];
}

/** Elige en el ng-select abierto la opción con ese texto exacto (escribe para filtrar si hace falta). */
async function elegirOpcion(p, nombre, texto) {
  const opcion = () => p.locator("ng-dropdown-panel .ng-option").filter({ hasText: texto });
  if (!(await opcion().count())) {
    await p.keyboard.type(texto.slice(0, 40), { delay: 30 });
    await esperar(800);
  }
  const exacta = p.locator("ng-dropdown-panel .ng-option").filter({ hasText: new RegExp(`^\\s*${texto.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*$`) });
  await (((await exacta.count()) ? exacta : opcion()).first()).click();
  await esperar(1200);
  const quedo = await p.locator(`ng-select[formcontrolname=${nombre}] .ng-value`).innerText().catch(() => "");
  if (normalizar(quedo) !== normalizar(texto)) throw new ErrorCotizacion(`Afirme no aceptó «${texto}».`);
}

/** Escribe en un campo de fecha (dd/mm/aaaa) con el teclado. */
async function escribirFecha(loc, ddmmaa, { enVentana = false } = {}) {
  await loc.click();
  await loc.press("Control+A");
  await loc.pressSequentially(ddmmaa, { delay: 40 });
  // El calendario (ngbDatepicker) se queda con el foco: se cierra con Escape y se suelta el campo. Dentro de una
  // ventana de Afirme se usa Tab, porque Escape cerraría la ventana.
  await loc.press(enVentana ? "Tab" : "Escape");
  await loc.evaluate((e) => e.blur());
  await esperar(400);
}

/** Clic en un radio de Afirme (label con el texto). */
async function clicRadio(p, fc, texto) {
  await p.locator(`label:has(input[formcontrolname=${fc}])`, { hasText: texto }).first().click();
  await esperar(500);
}

const FORMA = { CONTADO: "ANUAL", SEMESTRAL: "SEMESTRAL", TRIMESTRAL: "TRIMESTRAL", MENSUAL: "MENSUAL" };
const TIPOS = { AUTO: "AUTO", PICKUP: "PICK UP", CAMION: "CAMION" };

/** Clave de `extras` del CRM → renglón opcional de Afirme. */
const EXTRAS = {
  AUTO_AGENCIA: "AUTO AGENCIA",
  ROBO_PARCIAL: "ROBO PARCIAL PLUS",
  AUTO_SUSTITUTO: "AUTO SUSTITUTO",
  RC_CRUZADA: "RC CRUZADA",
  ARRASTRE_REMOLQUE: "RC POR ARRASTRE DE REMOLQUE",
  GASTOS_TRANSPORTE_PT: "GASTOS DE TRANSPORTE POR PÉRDIDA TOTAL",
};

const casilla = (p, nombre) => p.locator("tr", { hasText: nombre }).locator("input[type=checkbox]").first();

// ───────────────────────────── cotizar ─────────────────────────────

async function cotizarAutos(page, datos, { registrar = () => {} } = {}) {
  const v = datos.vehiculo ?? {};
  const cob = datos.coberturas ?? {};
  const conductor = datos.conductor ?? {};
  const avisos = [];
  const paso = (t) => registrar(`  Afirme: ${t}`);

  const tipo = v.tipo ?? "AUTO";
  if (!TIPOS[tipo]) throw new ErrorCotizacion("Afirme no cotiza motocicletas en este cotizador.");
  const procedencia = v.procedencia ?? "RESIDENTE";
  if (procedencia === "LEGALIZADO") throw new ErrorCotizacion("Afirme no tiene autos legalizados en este cotizador.");
  if (!conductor.codigoPostal) throw new ErrorCotizacion("Falta el código postal.");

  paso("abriendo el cotizador");
  const p = await abrirCotizador(page);
  try {
    // 1. Vehículo
    if (procedencia === "FRONTERIZO") await clicRadio(p, "nationality", "FRONTERIZO");
    await p.locator("label.image-box", { hasText: TIPOS[tipo] }).first().click();
    await esperar(1500);
    paso(`buscando ${v.anio} ${v.marca} ${v.modelo}`);
    const anio = p.locator("[formcontrolname=yearInput]");
    await anio.click();
    await anio.fill("");
    await anio.pressSequentially(String(v.anio), { delay: 50 });
    await anio.press("Tab");
    await esperar(2000);

    const marcas = await abrirMenu(p, "brandId");
    const marca = elegirMarca(
      marcas.map((t) => ({ valor: t, texto: t })),
      v.marca ?? ""
    );
    if (!marca) {
      await p.keyboard.press("Escape");
      throw new ErrorCotizacion(`Afirme no tiene la marca «${v.marca}».`);
    }
    await elegirOpcion(p, "brandId", marca.texto);

    const tipos = await abrirMenu(p, "subrandId");
    const sub = elegirTipo(
      tipos.map((t) => ({ valor: t, texto: t })),
      v.modelo ?? "",
      v.version ?? ""
    );
    if (!sub.elegida) {
      await p.keyboard.press("Escape");
      const lista = (sub.empatadas.length ? sub.empatadas.map((o) => o.texto) : tipos).slice(0, 15).join(", ");
      throw new ErrorCotizacion(`No se encontró el modelo «${v.modelo}» de ${marca.texto} ${v.anio} en Afirme. Modelos que tiene: ${lista}.`);
    }
    await elegirOpcion(p, "subrandId", sub.elegida.texto);

    const versiones = await abrirMenu(p, "versionId");
    if (!versiones.length) throw new ErrorCotizacion(`Afirme no tiene ${marca.texto} ${sub.elegida.texto} ${v.anio}.`);
    const sinClave = (t) => t.replace(/^\d+\s*-\s*/, "");
    const { elegida, empatadas } = mejorOpcion(versiones.map(sinClave), v.version ?? "", { transmision: v.transmision });
    const ia = await versionConIA("Afirme", versiones.map(sinClave), v, paso);
    if (ia.aviso) avisos.push(ia.aviso);
    let version = ia.elegida ?? elegida;
    if (!version && empatadas.length > 1) {
      const pv = normalizar(v.version ?? "");
      const puertas = v.puertas ?? (/\bSEDAN\b/.test(pv) ? 4 : /\b(HATCHBACK|HATCH|HB)\b/.test(pv) ? 5 : null);
      const conPuertas = puertas ? empatadas.filter((t) => t.includes(`${puertas} PUERTAS`)) : [];
      if (conPuertas.length === 1) version = conPuertas[0];
      else if (empatadas.length <= 4 && normalizar(v.version ?? "")) {
        version = empatadas[0];
        avisos.push(`Afirme tiene varias versiones parecidas; se usó «${version}». Otras: ${empatadas.slice(1).join(" · ")}.`);
      }
    }
    if (!version) {
      await p.keyboard.press("Escape");
      throw new ErrorCotizacion(`Hay varias versiones posibles de ${marca.texto} ${sub.elegida.texto} ${v.anio} en Afirme; indica cuál: ${versiones.slice(0, 12).join(" · ")}.`);
    }
    const versionCompleta = versiones.find((t) => sinClave(t) === version);
    await elegirOpcion(p, "versionId", versionCompleta);

    // 2. Conductor y cotización
    await clicRadio(p, "tipoPersona", (datos.tipoPersona ?? "FISICA") === "MORAL" ? "Moral" : "Física");
    const nacimiento = conductor.fechaNacimiento ? ddmmaaaa(conductor.fechaNacimiento) : null;
    const cpResp = p.waitForResponse((r) => r.url().includes("suburbs?zipcode="), { timeout: 30_000 }).catch(() => null);
    const cp = p.locator("[formcontrolname=zipCode]");
    await cp.click();
    await cp.fill("");
    await cp.pressSequentially(String(conductor.codigoPostal).trim(), { delay: 50 });
    await cp.press("Tab");
    await cpResp;
    await esperar(1500);
    const lugar = await p.evaluate(() =>
      [...document.querySelectorAll("input")]
        .filter((i) => i.offsetParent && /Estado|Municipio/.test(i.closest(".form-group")?.querySelector("label")?.innerText ?? ""))
        .map((i) => i.value.trim())
        .filter(Boolean)
        .join(", ")
    );
    if (!lugar) throw new ErrorCotizacion(`Afirme no reconoció el código postal ${conductor.codigoPostal}.`);
    // La fecha de nacimiento va después del C.P. (su calendario se queda con el foco).
    if (nacimiento) {
      const f = p.locator(".form-group", { hasText: "Fecha de Nacimiento" }).locator("input[placeholder='DD/MM/AAAA']").first();
      if (await f.count()) {
        await escribirFecha(f, nacimiento);
        if ((await f.inputValue()) !== nacimiento) avisos.push("Afirme no aceptó la fecha de nacimiento del conductor.");
      }
    }
    if (datos.vigenciaInicio && datos.vigenciaInicio !== new Date().toLocaleDateString("en-CA", { timeZone: "America/Mexico_City" })) {
      avisos.push("Afirme: se cotizó con vigencia desde hoy.");
    }
    const valor = v.valor ?? "COMERCIAL";
    const tipoSuma = valor === "CONVENIDO" ? "Valor Convenido" : "Valor Comercial";
    if (valor === "FACTURA") avisos.push("Afirme no tiene valor factura; se cotizó a valor comercial.");
    await abrirMenu(p, "insuredAmountTypeId");
    await elegirOpcion(p, "insuredAmountTypeId", tipoSuma);

    paso("cotizando");
    await p.getByRole("button", { name: "Cotizar" }).click();
    const t0 = Date.now();
    let listo = false;
    while (Date.now() - t0 < 90_000) {
      await esperar(1000);
      const msg = await textoModal(p);
      if (msg) throw new ErrorCotizacion(`Afirme no cotizó: «${msg.slice(0, 200)}»`);
      if ((await p.getByText("Prima Total").count()) >= 3) {
        listo = true;
        break;
      }
    }
    if (!listo) throw new ErrorCotizacion("Afirme no mostró precios en 90 segundos.");
    await esperar(1500);

    // 3. Tarjeta del paquete (modalidad «Reparación y/o Pago de daños»)
    const paquete = cob.paquete ?? "AMPLIA";
    const textoPaquete = { AMPLIA: "AMPLIA", LIMITADA: "LIMITADA", RC: "RC" }[paquete] ?? "AMPLIA";
    const pagoDanos = await p.evaluate((pq) => {
      const t = document.body.innerText.replace(/\s+/g, " ");
      const i = t.indexOf("Pago de Daños", t.indexOf("Reparación") + 20);
      const m = t.slice(i).match(new RegExp(`${pq} Prima Total \\$ ([\\d,]+\\.\\d\\d)`));
      return m ? m[1] : null;
    }, textoPaquete);
    await p.getByText(textoPaquete, { exact: true }).first().click();
    await p.getByText("Detalle de coberturas").first().waitFor({ state: "visible", timeout: 30_000 });
    await esperar(2500);

    // 4. Opcionales: se marcan aquí y entran al precio en el siguiente recálculo
    const opcionales = [];
    if (cob.muerteConductor) {
      if (!nacimiento) avisos.push("Afirme pide la fecha de nacimiento del conductor para «Accidentes al conductor»: se cotizó sin ella.");
      else opcionales.push(["ACCIDENTES AUTOMOVILÍSTICOS AL CONDUCTOR", cob.muerteConductor !== 100_000 ? `Accidentes al conductor: Afirme da $100,000 (se pidió $${cob.muerteConductor.toLocaleString("es-MX")}).` : null]);
    }
    if (cob.rcDanosOcupantes) opcionales.push(["RC OCUPANTES", "RC ocupantes en Afirme va «Amparada» (sin suma que elegir)."]);
    if (cob.rcComplementariaPersonas) avisos.push("Afirme ya incluye RC en exceso por muerte ($3,000,000); la RC complementaria pedida no se cambió.");
    for (const extra of new Set(cob.extras ?? [])) {
      const nombre = EXTRAS[extra];
      if (!nombre) avisos.push(`El extra «${extra}» no existe en Afirme o requiere capturar datos en el portal.`);
      else if (!opcionales.some(([n]) => n === nombre)) opcionales.push([nombre, null]);
    }
    const marcadas = [];
    for (const [nombre, nota] of opcionales) {
      const k = casilla(p, nombre);
      if (!(await k.count()) || (await k.isDisabled())) {
        avisos.push(`«${nombre}» no está disponible en este paquete de Afirme.`);
        continue;
      }
      if (!(await k.isChecked())) await k.click();
      await esperar(600);
      if (await k.isChecked()) {
        marcadas.push(nombre);
        if (nota) avisos.push(nota);
      } else avisos.push(`No se pudo activar «${nombre}» en Afirme.`);
    }
    if (datos.notas) avisos.push(`El robot no aplica las notas escritas a mano: «${String(datos.notas).slice(0, 150)}». Revísalas.`);

    // 5. Descuento (y recálculo): se escribe y se lee la respuesta de /quotes
    const campo = p.getByPlaceholder("Ingrese descuento");
    let ultima = null;
    p.on("response", async (r) => {
      if (r.request().method() === "POST" && /\/vehicleinsurance-api\/v3\/quotes$/.test(r.url())) {
        try {
          const j = await r.json();
          if (j?.data?.totalPremium) ultima = j.data;
        } catch {}
      }
    });
    let recalcular = false;
    let erroresServicio = 0;
    /**
     * «Error MID0001 … ROBO PARCIAL PLUS no puede ser contratada ya que excede la antigüedad permitida de 5 años»
     * (visto el 2026-12-22, Fusion 2016): esa cobertura viene marcada de fábrica. Se cierra el aviso, se desmarca la
     * casilla que nombra y se pide recalcular. Devuelve true si la quitó.
     */
    const quitarNoPermitida = async (msg) => {
      if (!/no puede ser contratad|excede la antig/i.test(msg)) return false;
      const marcadasAhora = await p.evaluate(() =>
        [...document.querySelectorAll("tr")]
          .filter((tr) => tr.querySelector("input[type=checkbox]:checked"))
          .map((tr) => [...tr.cells].map((c) => c.innerText.trim()).find((t) => t.length > 3) ?? "")
          .filter(Boolean),
      );
      const cual = marcadasAhora.filter((n) => normalizar(msg).includes(normalizar(n))).sort((a, b) => b.length - a.length)[0];
      if (!cual) return false;
      await modal(p).getByRole("button", { name: /Aceptar|Cerrar|OK|Entendido/i }).first().click({ timeout: 5000 }).catch(() => {});
      await esperar(800);
      const k = casilla(p, cual);
      if (await k.isChecked().catch(() => false)) await k.click().catch(() => {});
      await esperar(600);
      if (await k.isChecked().catch(() => true)) return false;
      const motivo = (msg.match(/excede la antig[uü]edad permitida[^.«»]*/i) ?? [])[0];
      avisos.push(`Afirme no deja contratar «${cual}» para este auto${motivo ? ` (${motivo.trim()})` : ""}; se cotizó sin ella.`);
      const j = marcadas.indexOf(cual);
      if (j >= 0) marcadas.splice(j, 1);
      recalcular = true;
      return true;
    };
    const atender = async () => {
      // Ventanas que salen al recalcular: tope de descuento, fecha de nacimiento o cobertura no permitida.
      for (let i = 0; i < 3; i++) {
        const msg = await textoModal(p);
        if (!msg) return null;
        if (await quitarNoPermitida(msg)) continue;
        const tope = msg.match(/maximo permitido[^\d]*(\d+(?:\.\d+)?)/i);
        if (tope) {
          await modal(p).getByRole("button", { name: "Aceptar" }).click();
          await esperar(800);
          return Number(tope[1]);
        }
        if (/fecha de nacimiento/i.test(msg) && nacimiento) {
          await escribirFecha(modal(p).locator("input").first(), nacimiento, { enVentana: true });
          await esperar(400);
          await modal(p).getByRole("button", { name: "Continuar" }).click();
          await esperar(5000);
          continue;
        }
        // Falla pasajera de Afirme («Error al ejecutar servicio de descuento», 2026-12-22): se acepta y se recalcula.
        if (/error al ejecutar/i.test(msg) && erroresServicio < 2) {
          erroresServicio++;
          paso("Afirme falló al calcular el descuento; se intenta otra vez");
          await modal(p).getByRole("button", { name: "Aceptar" }).click({ timeout: 5000 }).catch(() => {});
          await esperar(3000);
          recalcular = true;
          return null;
        }
        throw new ErrorCotizacion(`Afirme dijo: «${msg.slice(0, 200)}»`);
      }
      return null;
    };
    const poner = async (valor) => {
      ultima = null;
      await campo.fill(String(valor));
      await campo.press("Tab");
      for (let i = 0; i < 25 && !ultima; i++) {
        await esperar(800);
        const tope = await atender();
        if (tope !== null) return { tope };
        if (recalcular) {
          // Se quitó una cobertura no permitida: se vuelve a escribir el descuento para que recalcule sin ella.
          recalcular = false;
          ultima = null;
          await campo.fill("");
          await campo.fill(String(valor));
          await campo.press("Tab");
        }
      }
      await esperar(1500);
      await atender();
      return { ok: Boolean(ultima) };
    };

    paso("descuento y recálculo");
    let descuento = 0;
    if (cob.bonificacionMaxima !== false) {
      // Se pide más de lo posible; Afirme contesta con su máximo y se escribe ese.
      const r = await poner(50);
      descuento = r.tope ?? 50;
      if (r.tope !== undefined) await poner(descuento);
      else avisos.push("Afirme aceptó 50 % de descuento sin decir su máximo; revísalo.");
    } else {
      // Sin descuento: cambiarlo y regresarlo a 0 para que recalcule con las opcionales.
      await poner(1);
      await poner(0);
    }
    if (!ultima) throw new ErrorCotizacion("Afirme no devolvió el precio al recalcular.");
    const aplicado = aNumero(await campo.inputValue());
    for (const nombre of marcadas) {
      if (!ultima.coveragesList?.some((c) => normalizar(c.description) === normalizar(nombre))) avisos.push(`Afirme no incluyó «${nombre}» en el precio.`);
    }

    // 6. Resultado desde la respuesta de Afirme
    const pagos = Object.fromEntries((ultima.paymentSchemaList ?? []).map((s) => [s.paymentMethod, s]));
    const totalDe = (s) => (s ? Math.round(((aNumero(s.initialPayment) ?? 0) + (Number(s.numSubsequentReceipts) || 0) * (aNumero(s.subsequentPayment) ?? 0)) * 100) / 100 : null);
    const formaPago = datos.formaPago ?? "CONTADO";
    const mio = pagos[FORMA[formaPago]];
    const primaTotal = formaPago === "CONTADO" ? Math.round(ultima.totalPremium * 100) / 100 : totalDe(mio);
    if (!primaTotal) throw new ErrorCotizacion(`Afirme no dio precio en forma de pago ${formaPago.toLowerCase()}.`);
    if (formaPago !== "CONTADO" && mio) avisos.push(`Primer pago ${mio.initialPayment} y ${mio.numSubsequentReceipts} pagos subsecuentes de ${mio.subsequentPayment}.`);
    if (pagoDanos) avisos.push(`En modalidad «Pago de daños» la ${textoPaquete} sale en $${pagoDanos} anual sin descuento.`);
    if (cob.paquete !== "RC") {
      const ded = (n) => ultima.coveragesList?.find((c) => normalizar(c.description).startsWith(normalizar(n)))?.deductible;
      if (cob.deducibleDM && paquete === "AMPLIA" && ded("DAÑOS MATERIALES PERDIDA PARCIAL") !== undefined && Number(ded("DAÑOS MATERIALES PERDIDA PARCIAL")) !== cob.deducibleDM) {
        avisos.push(`Afirme dejó deducible de daños materiales en ${ded("DAÑOS MATERIALES PERDIDA PARCIAL")} %.`);
      }
      if (cob.deducibleRT && ded("ROBO TOTAL") !== undefined && Number(ded("ROBO TOTAL")) !== cob.deducibleRT) avisos.push(`Afirme dejó deducible de robo total en ${ded("ROBO TOTAL")} %.`);
    }
    const sumaDe = (n) => aNumero(ultima.coveragesList?.find((c) => normalizar(c.description).startsWith(normalizar(n)))?.sumInsured);
    if (cob.responsabilidadCivil && sumaDe("RESPONSABILIDAD CIVIL DAÑOS A TERCEROS") && sumaDe("RESPONSABILIDAD CIVIL DAÑOS A TERCEROS") !== cob.responsabilidadCivil) {
      avisos.push(`Afirme da RC de $${sumaDe("RESPONSABILIDAD CIVIL DAÑOS A TERCEROS").toLocaleString("es-MX")} (se pidió $${cob.responsabilidadCivil.toLocaleString("es-MX")}).`);
    }
    if (cob.gastosMedicosOcupantes && sumaDe("GASTOS MÉDICOS OCUPANTES") && sumaDe("GASTOS MÉDICOS OCUPANTES") !== cob.gastosMedicosOcupantes) {
      avisos.push(`Afirme da gastos médicos de $${sumaDe("GASTOS MÉDICOS OCUPANTES").toLocaleString("es-MX")} (se pidió $${cob.gastosMedicosOcupantes.toLocaleString("es-MX")}).`);
    }
    // 7. Guardar la cotización y bajar su PDF (autorizado el 2026-12-16)
    const guardada = await guardarConPdf(p, paso).catch((e) => {
      paso(`no se pudo guardar ni bajar el PDF: ${e instanceof Error ? e.message.split("\n")[0] : e}`);
      return { folio: null, pdf: null, total: null };
    });
    if (!guardada.pdf) await capturar(p, "AFIRME_pdf");
    if (guardada.folio && guardada.total && formaPago === "CONTADO" && Math.abs(guardada.total - primaTotal) > 1) {
      avisos.push(`Ojo: la cotización guardada en Afirme dice $${guardada.total.toLocaleString("es-MX")} y la pantalla $${primaTotal.toLocaleString("es-MX")}.`);
    }
    avisos.push(guardada.folio ? `Cotización guardada en Afirme con número ${guardada.folio}.` : "Precio de pantalla de Afirme; no se pudo guardar la cotización.");

    const resultado = {
      numeroCotizacion: guardada.folio,
      paquete: `${textoPaquete[0]}${textoPaquete.slice(1).toLowerCase()} Afirme (reparación y/o pago de daños)`.replace("Rc ", "RC "),
      formaPago,
      primaTotal,
      primaNeta: aNumero(ultima.netPremium),
      derechoPoliza: aNumero(ultima.rightPayment),
      iva: ultima.vat ? Math.round(ultima.vat * 100) / 100 : null,
      bonificacion: aplicado ?? (descuento || null),
      sumaAseguradaVehiculo: null,
      otrasFormasPago: Object.entries(FORMA)
        .filter(([f]) => f !== formaPago)
        .map(([f, etq]) => ({ formaPago: f, primaTotal: f === "CONTADO" ? Math.round(ultima.totalPremium * 100) / 100 : totalDe(pagos[etq]) }))
        .filter((o) => o.primaTotal > 0),
      coberturas: (ultima.coveragesList ?? []).slice(0, 40).map((c) => ({
        cobertura: c.description,
        sumaAsegurada:
          c.sumInsured === undefined || c.sumInsured === null
            ? null
            : /^\d+(\.\d+)?$/.test(String(c.sumInsured).trim())
              ? `$${Number(c.sumInsured).toLocaleString("es-MX")}`
              : String(c.sumInsured).trim(),
        deducible: c.deductible ? `${c.deductible} %` : null,
        prima: typeof c.netPremium === "number" ? Math.round(c.netPremium * 100) / 100 : null,
      })),
      avisos: [`Vehículo en Afirme: ${versionCompleta}; circula en ${lugar}.`, ...avisos].slice(0, 10),
    };
    return { resultado, pdf: guardada.pdf };
  } finally {
    await p.close().catch(() => {});
  }
}

export default {
  clave: "AFIRME",
  nombre: "Afirme",
  urlGuardia: `${CERCANIA}/#/inicio`,
  mantenerCadaMin: 10,
  esperaCarga: 7000,
  estaDentro,

  async mantener(page) {
    await page.goto(this.urlGuardia, { waitUntil: "domcontentloaded", timeout: 60_000 }).catch(() => {});
    await page.waitForTimeout(this.esperaCarga);
    await cerrarAvisoCorreo(page);
    return estaDentro(page);
  },

  camposClave: camposUsuario("Usuario de Cercanía"),
  entrar(page, claves) {
    return entrarConFormulario(page, this, claves, {
      urlEntrada: `${CERCANIA}/#/login`,
      usuario: (p) => p.locator("#usuario"),
      contrasena: (p) => p.locator("#contrasena"),
      boton: (p) => p.getByRole("button", { name: "Entrar", exact: true }),
      // Nunca «Enviar código»: el aviso de confirmar correo se cierra con «Omitir por ahora».
      estorbosDespues: [(p) => p.getByText("Omitir por ahora", { exact: true })],
    });
  },
  cotizar: { AUTOS: cotizarAutos },
};
