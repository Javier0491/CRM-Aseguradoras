// Qualitas — cotizar AUTOS en el portal Agentes 360, con pasos fijos (sin Claude).
//
// Pantallas (escaneadas el 2026-11-25 con la sesión abierta en la ventana del robot):
//   1. Origen y uso      radios `origin` (Residentes = 1) y `vehicle` (Autos = 1, Pick ups = 5, Carga = 6)
//   2. Datos del vehículo menús en cascada #selectYear → #selectBrand → #selectType → #selectVersion,
//                         #serie (opcional) y #postalCode (autocompletado jQuery UI con las colonias)
//   3. Datos de cotización #selectAgreedValue (2 convenido, 1 factura, 3 comercial), #sumAssured,
//                         #BeginningOfValidity (dd/mm/aaaa), #insuredName
//   4. Coberturas         #selectCoveragePackage, selects Deductible1 (DM), Deductible3 (RT),
//                         InsuredAmount4 (RC), InsuredAmount5 (GMO), InsuredAmount6 (muerte del conductor),
//                         adicionales accesoryN + sumaN, #technicalBonus («Min. 0% - Max. N%»),
//                         tarjetas .paymentTypeItem (forma de pago) y «Guardar cambios»
//   5. Resumen            «Siguiente» guarda la cotización (saveQuote). Datos en #resumenNumCotizacion,
//                         #resumenPrimaNeta, #resumenExpedicionPoliza, #resumenIVA, #resumenPrimerPago…
//                         y el PDF en #descargarPDF.
//
// Trampas:
//  - Los menús NO reaccionan a selectOption de Playwright (se queda esperando): se cambia el valor y se
//    dispara «change» a mano; el portal entonces pide la lista siguiente (QuotationService.*.dwr).
//  - En Coberturas, los precios semestral/trimestral/mensual no se recalculan hasta guardar: solo se
//    reporta lo que dice el Resumen.
//  - Nunca se presiona «Emitir» ni «Enviar».

import { ErrorCotizacion, SesionCerrada, aNumero, ddmmaaaa, esperar, mejorOpcion, normalizar } from "../lib/pagina.mjs";
import { versionConIA } from "../lib/version-ia.mjs";
import { elegirMarca, elegirTipo } from "../lib/vehiculo.mjs";

const URL_COTIZADOR = "https://agentes360.qualitas.com.mx/group/guest/nueva-cotizacion";

const USO = { AUTO: "Autos", PICKUP: "Pick ups personales", CAMION: "Carga" };
const VALOR = { CONVENIDO: "2", FACTURA: "1", COMERCIAL: "3" };
const PAQUETE = { AMPLIA: "1", LIMITADA: "3", RC: "4" };
const PAGO = { CONTADO: "Contado", SEMESTRAL: "Semestral", TRIMESTRAL: "Trimestral", MENSUAL: "Mensual" };

/** Clave de `extras` del CRM → nombre de la tarjeta en «Coberturas accesorias». */
const EXTRAS = {
  AUTO_SUSTITUTO: "Auto Sustituto por PP y PT",
  EXENCION_DEDUCIBLE_PT_DM: "Exención de deducible X PT DM",
  EXENCION_DEDUCIBLE_RT: "Exención de Deducible RT",
  REDUCCION_DEDUCIBLE_RT_SAT: "Red. Ded. RT y Serv de Asis Sat",
  ROBO_PARCIAL: "Robo Parcial",
  LLANTAS: "Llantas",
  RINES: "Rines",
  GASTOS_TRANSPORTE_PT: "Gastos de Transporte X PTotal",
  GASTOS_TRANSPORTE_PP: "Gastos de Transporte X PParcial",
  AUTO_AGENCIA: "Auto Agencia",
  RC_CRUZADA: "RC Cruzada",
  ARRASTRE_REMOLQUE: "Arrastre de Remolque",
  EQUIPO_ESPECIAL: "Equipo Especial",
  ADAPTACIONES: "Adaptaciones",
};

// ───────────────────────────── ayudas de página ─────────────────────────────

async function revisarSesion(page) {
  const fuera =
    page.url().includes("LoginPortlet") ||
    (await page.locator("#_com_liferay_login_web_portlet_LoginPortlet_password").isVisible().catch(() => false)) ||
    (await page.getByText("La sesión expiró", { exact: false }).first().isVisible().catch(() => false));
  if (fuera) throw new SesionCerrada("Qualitas pide volver a entrar.");
}

/** Cambia un select y avisa al portal (selectOption no le sirve a este portal). */
async function elegir(page, selector, valor) {
  await loaderLibre(page);
  const ok = await page.evaluate(
    ([s, v]) => {
      const e = document.querySelector(s);
      if (!e || ![...e.options].some((o) => o.value === v)) return false;
      e.value = v;
      e.dispatchEvent(new Event("input", { bubbles: true }));
      e.dispatchEvent(new Event("change", { bubbles: true }));
      return true;
    },
    [selector, valor]
  );
  if (!ok) throw new Error(`No existe la opción ${valor} en ${selector}`);
}

/**
 * Espera a que se cierre la ventanita «cargando» (#loader, un modal de Bootstrap).
 *
 * Trampa vista el 2026-11-25: el portal manda cada petición del catálogo solo cuando el loader termina
 * de abrir (`shown.bs.modal`). Si la respuesta anterior llegó antes de que terminara la animación, el
 * `hide` se ignora y el loader queda «abierto»; entonces el siguiente `show` no hace nada y la petición
 * nunca sale. Si el loader sigue abierto sin animarse, se cierra a mano.
 */
async function loaderLibre(page, ms = 20_000) {
  const t0 = Date.now();
  let abiertoDesde = null;
  while (Date.now() - t0 < ms) {
    const e = await page.evaluate(() => {
      const $ = window.jQuery;
      const l = $ && $("#loader");
      if (!l || !l.length) return { libre: true };
      const d = l.data("bs.modal");
      const visible = getComputedStyle(l[0]).display !== "none";
      return { libre: !visible && !d?._isTransitioning, visible, animando: Boolean(d?._isTransitioning) };
    });
    if (e.libre) return;
    if (e.visible && !e.animando) {
      abiertoDesde ??= Date.now();
      // Una petición normal tarda menos de 1 s; abierto más de 2.5 s sin animarse = trabado.
      if (Date.now() - abiertoDesde > 2500) {
        await page.evaluate(() => window.jQuery("#loader").modal("hide"));
        abiertoDesde = null;
      }
    } else {
      abiertoDesde = null;
    }
    await esperar(250);
  }
}

/** Función del portal que carga el menú siguiente de la cascada. */
const CARGA = { "#selectYear": "actualizarModelo", "#selectBrand": "actualizarMarca", "#selectType": "actualizarTipo" };

/**
 * Elige en un menú de la cascada y espera a que se llene el siguiente.
 *  1. Espera a que el loader cierre y da 1 s de calma (así funciona a la primera).
 *  2. Si la lista no llega, la petición quedó colgada esperando `shown.bs.modal`: se dispara ese
 *     evento a mano para que salga.
 *  3. Último recurso: cerrar el loader y volver a pedirla con `datosDeVehiculo.actualizar…`.
 */
async function elegirYEsperar(page, selector, valor, siguienteSelector) {
  const empujar = () => page.evaluate(() => window.jQuery?.("#loader").trigger("shown.bs.modal"));
  for (let intento = 0; intento < 3; intento++) {
    if (intento === 0) {
      await loaderLibre(page);
      await esperar(1000);
      await elegir(page, selector, valor);
    } else if (intento === 1) {
      await empujar();
    } else {
      await page.evaluate(() => window.jQuery?.("#loader").modal("hide"));
      await loaderLibre(page);
      await esperar(1000);
      await page.evaluate(
        ([s, v, f]) => {
          document.querySelector(s).value = v;
          window.datosDeVehiculo?.[f]?.(v);
        },
        [selector, valor, CARGA[selector]]
      );
      await esperar(3000);
      if (!(await opciones(page, siguienteSelector)).length) await empujar();
    }
    const t0 = Date.now();
    while (Date.now() - t0 < 6000) {
      const o = await opciones(page, siguienteSelector);
      if (o.length) return o;
      await esperar(300);
    }
  }
  await revisarSesion(page);
  const menu = { "#selectBrand": "las marcas", "#selectType": "los modelos", "#selectVersion": "las versiones" }[siguienteSelector];
  throw new ErrorCotizacion(`Qualitas no cargó ${menu} a tiempo. Intenta de nuevo en unos minutos.`);
}

async function opciones(page, selector) {
  return page.$eval(selector, (s) => [...s.options].filter((o) => o.value).map((o) => ({ valor: o.value, texto: o.text.trim() })));
}

async function siguiente(page) {
  await loaderLibre(page);
  try {
    await page.getByRole("button", { name: "Siguiente" }).filter({ visible: true }).first().click({ timeout: 30_000 });
  } catch (e) {
    // Sin «Siguiente» a la vista: casi siempre hay un aviso o una ventana del portal encima.
    await revisarSesion(page);
    const avisos = [...(await erroresVisibles(page)), ...(await ventanasVisibles(page))];
    if (avisos.length) throw new ErrorCotizacion(`Qualitas no dejó avanzar: ${avisos.join(" · ").slice(0, 300)}`);
    throw e;
  }
}

/** Texto de las ventanas o avisos emergentes que estén abiertos en el portal. */
async function ventanasVisibles(page) {
  return page.evaluate(() =>
    [...document.querySelectorAll(".modal.show, .modal.in, [role=dialog], [role=alertdialog], .swal2-popup, .toast, .alert")]
      .filter((e) => e.offsetParent !== null || getComputedStyle(e).position === "fixed")
      .map((e) => e.innerText.trim().replace(/\s+/g, " ").slice(0, 160))
      .filter(Boolean)
      .slice(0, 3)
  );
}

async function esperarVisible(page, selector, ms = 40_000) {
  try {
    await page.locator(selector).first().waitFor({ state: "visible", timeout: ms });
  } catch {
    await revisarSesion(page);
    const errores = await erroresVisibles(page);
    throw new ErrorCotizacion(errores.length ? `Qualitas no dejó avanzar: ${errores.join(" · ")}` : "Qualitas no avanzó a la siguiente pantalla.");
  }
}

async function erroresVisibles(page) {
  return page.evaluate(() =>
    [...document.querySelectorAll("label.error, .error:not(form), .invalid-feedback, .alert-danger, .text-danger")]
      .filter((e) => e.offsetParent && e.innerText.trim())
      .map((e) => e.innerText.trim().replace(/\s+/g, " ").slice(0, 120))
      .slice(0, 4)
  );
}

/** "3,000,000" → 3000000 */
const monto = (t) => aNumero(t) ?? 0;

/**
 * Elige en un select de sumas la pedida o, si no existe, la más cercana hacia arriba (si no hay arriba,
 * la más alta). Devuelve un aviso cuando no fue exacta.
 */
async function elegirSuma(page, selector, pedida, nombre) {
  const ops = await opciones(page, selector);
  if (!ops.length) return `No apareció ${nombre} en Qualitas.`;
  const exacta = ops.find((o) => monto(o.texto) === pedida);
  const arriba = ops.filter((o) => monto(o.texto) >= pedida).sort((a, b) => monto(a.texto) - monto(b.texto))[0];
  const elegida = exacta ?? arriba ?? ops.sort((a, b) => monto(b.texto) - monto(a.texto))[0];
  await elegir(page, selector, elegida.valor);
  await esperar(600);
  return exacta ? null : `${nombre}: Qualitas no tiene $${pedida.toLocaleString("es-MX")}; se usó $${elegida.texto}.`;
}

async function elegirDeducible(page, selector, pedido, nombre) {
  const ops = await opciones(page, selector);
  if (!ops.length) return null;
  const pct = (o) => aNumero(o.texto) ?? -1;
  const exacta = ops.find((o) => pct(o) === pedido);
  const cercana = exacta ?? ops.slice().sort((a, b) => Math.abs(pct(a) - pedido) - Math.abs(pct(b) - pedido))[0];
  await elegir(page, selector, cercana.valor);
  await esperar(600);
  return exacta ? null : `${nombre}: Qualitas no tiene deducible de ${pedido}%; se usó ${cercana.texto}.`;
}

/** Activa una tarjeta de «Coberturas accesorias» por su nombre. Devuelve el número de la tarjeta o null. */
async function activarAccesoria(page, nombre) {
  const id = await page.evaluate((buscado) => {
    const norm = (s) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toUpperCase().replace(/\s+/g, " ").trim();
    for (const c of document.querySelectorAll("input[name=accessoryCoverages]")) {
      const lab = c.labels?.[0]?.innerText ?? c.closest("label,div")?.innerText ?? "";
      if (norm(lab.split("\n")[0]) === norm(buscado)) return c.id;
    }
    return null;
  }, nombre);
  if (!id) return null;
  const ya = await page.$eval(`#${id}`, (c) => c.checked);
  if (!ya) {
    const etiqueta = page.locator(`label[for="${id}"]`).first();
    if (await etiqueta.isVisible().catch(() => false)) await etiqueta.click();
    else await page.locator(`#${id}`).click({ force: true });
    await esperar(800);
  }
  const activa = await page.$eval(`#${id}`, (c) => c.checked);
  return activa ? id.replace("accesory", "") : null;
}

// ───────────────────────────── cotizar ─────────────────────────────

/**
 * @param page   pestaña nueva del Chrome del robot (con la sesión de Qualitas)
 * @param datos  `datos` de la solicitud AUTOS del CRM (ver lib/cotizador/reglas.ts → DatosCotizacionAuto)
 * @returns { resultado, pdf? }
 */
export async function cotizarAutos(page, datos, { registrar = () => {} } = {}) {
  const v = datos.vehiculo ?? {};
  const cob = datos.coberturas ?? {};
  const conductor = datos.conductor ?? {};
  const avisos = [];
  const paso = (t) => registrar(`  Qualitas: ${t}`);

  const tipo = v.tipo ?? "AUTO";
  const procedencia = v.procedencia ?? "RESIDENTE";
  if (procedencia !== "RESIDENTE" || tipo === "MOTO") {
    throw new ErrorCotizacion(`El robot de oficina por ahora solo cotiza en Qualitas vehículos residentes (no ${tipo === "MOTO" ? "motos" : "fronterizos ni legalizados"}). Cotízalo a mano.`);
  }
  if (!conductor.codigoPostal) throw new ErrorCotizacion("Falta el código postal.");

  // 1. Origen y uso
  paso("abriendo el cotizador");
  await page.goto(URL_COTIZADOR, { waitUntil: "domcontentloaded", timeout: 60_000 });
  await esperar(6000);
  await revisarSesion(page);
  await page.locator("label[for=negocio_1_origin]").first().waitFor({ state: "attached", timeout: 30_000 });
  await page.locator("label[for=negocio_1_origin]").first().click({ force: true });
  await esperar(1500);
  const idUso = await page.evaluate((texto) => {
    for (const r of document.querySelectorAll("input[name=vehicle]")) {
      const l = document.querySelector(`label[for="${r.id}"]`);
      if (l && l.innerText.trim() === texto) return r.id;
    }
    return null;
  }, USO[tipo] ?? "Autos");
  if (!idUso) throw new ErrorCotizacion(`Qualitas no ofreció el uso «${USO[tipo]}».`);
  await page.locator(`label[for="${idUso}"]`).first().click({ force: true });
  await esperar(1200);
  await siguiente(page);
  await esperarVisible(page, "#selectYear");

  // 2. Datos del vehículo
  paso(`buscando ${v.anio} ${v.marca} ${v.modelo}`);
  const anios = await opciones(page, "#selectYear");
  if (!anios.some((o) => o.valor === String(v.anio))) throw new ErrorCotizacion(`Qualitas no tiene el año ${v.anio}.`);
  await esperar(2000);
  const marcas = await elegirYEsperar(page, "#selectYear", String(v.anio), "#selectBrand");
  const marca = elegirMarca(marcas, v.marca ?? "");
  if (!marca) throw new ErrorCotizacion(`Qualitas no tiene la marca «${v.marca}» en ${v.anio}.`);

  const tipos = await elegirYEsperar(page, "#selectBrand", marca.valor, "#selectType");
  const t = elegirTipo(tipos, v.modelo ?? "", v.version ?? "");
  if (!t.elegida) {
    const lista = (t.empatadas.length ? t.empatadas : tipos).map((o) => o.texto).slice(0, 15).join(", ");
    throw new ErrorCotizacion(`No se encontró el modelo «${v.modelo}» de ${marca.texto} ${v.anio} en Qualitas. Modelos que tiene: ${lista}.`);
  }
  const versiones = await elegirYEsperar(page, "#selectType", t.elegida.valor, "#selectVersion");
  const { elegida: porPalabras, empatadas } = mejorOpcion(
    versiones.map((o) => o.texto),
    v.version ?? "",
    { transmision: v.transmision }
  );
  const ia = await versionConIA("Qualitas", versiones.map((o) => o.texto), v, paso);
  if (ia.aviso) avisos.push(ia.aviso);
  const elegida = ia.elegida ?? porPalabras;
  if (!elegida) {
    const lista = (empatadas.length > 1 ? empatadas : versiones.map((o) => o.texto)).slice(0, 10).join(" · ");
    throw new ErrorCotizacion(`Hay varias versiones posibles de ${marca.texto} ${t.elegida.texto} ${v.anio} en Qualitas; indica cuál: ${lista}.`);
  }
  const version = versiones.find((o) => o.texto === elegida);
  await elegir(page, "#selectVersion", version.valor);
  await esperar(1500);
  const descripcionVehiculo = `${marca.texto} ${t.elegida.texto} ${version.texto} ${v.anio}`;

  if (v.serie) {
    await page.fill("#serie", String(v.serie).trim().toUpperCase());
    await page.press("#serie", "Tab");
    await esperar(2000);
  }

  paso(`C.P. ${conductor.codigoPostal}`);
  await loaderLibre(page);
  const cp = page.locator("#postalCode");
  await cp.scrollIntoViewIfNeeded();
  await cp.click();
  await cp.fill("");
  const codigo = String(conductor.codigoPostal).trim();
  await cp.pressSequentially(codigo.slice(0, 4), { delay: 80 });
  await esperar(1200);
  await cp.pressSequentially(codigo.slice(4), { delay: 80 });
  const colonias = page.locator("ul.ui-autocomplete li.ui-menu-item").filter({ visible: true }).filter({ hasText: `CP ${codigo}` });
  try {
    await colonias.first().waitFor({ state: "visible", timeout: 15_000 });
  } catch {
    throw new ErrorCotizacion(`Qualitas no encontró el código postal ${codigo}.`);
  }
  await colonias.first().click();
  await esperar(1200);

  await siguiente(page);
  try {
    await page.locator("#selectAgreedValue").first().waitFor({ state: "visible", timeout: 25_000 });
  } catch {
    // Lo más común: la serie no pasó la validación. Se cotiza sin serie y se avisa.
    const errores = await erroresVisibles(page);
    if (v.serie && errores.some((e) => /serie|vin/i.test(e))) {
      avisos.push(`Qualitas no aceptó la serie (${errores.join(" · ")}); se cotizó sin serie.`);
      await page.fill("#serie", "");
      await page.press("#serie", "Tab");
      await esperar(1000);
      await siguiente(page);
    }
    await esperarVisible(page, "#selectAgreedValue");
  }
  const alertasSerie = await page.evaluate(() => window.__alertas ?? []);
  for (const a of alertasSerie) if (/amparad|vigente|p[oó]liza/i.test(a)) avisos.push(`Qualitas: «${a.slice(0, 200)}» (¿renovación?)`);

  // 3. Datos de cotización
  paso("datos de cotización");
  const valor = v.valor ?? "COMERCIAL";
  await elegir(page, "#selectAgreedValue", VALOR[valor] ?? VALOR.COMERCIAL);
  await esperar(2500);
  if (datos.vigenciaInicio) {
    const inicio = ddmmaaaa(datos.vigenciaInicio);
    const actual = await page.inputValue("#BeginningOfValidity");
    if (actual !== inicio) {
      await page.evaluate((f) => {
        const e = document.querySelector("#BeginningOfValidity");
        e.value = f;
        e.dispatchEvent(new Event("change", { bubbles: true }));
        if (window.jQuery) window.jQuery(e).trigger("change");
      }, inicio);
      await esperar(1200);
      if ((await page.inputValue("#BeginningOfValidity")) !== inicio) avisos.push(`No se pudo poner el inicio de vigencia ${inicio}; se cotizó desde ${actual}.`);
    }
  }
  if (conductor.nombre) await page.fill("#insuredName", String(conductor.nombre).slice(0, 80));
  const sumaVehiculo = aNumero(await page.inputValue("#sumAssured"));
  await siguiente(page);
  await esperarVisible(page, "#selectCoveragePackage");
  await esperar(2500);

  // 4. Coberturas
  paso("coberturas");
  const paquete = cob.paquete ?? "AMPLIA";
  if ((await page.inputValue("#selectCoveragePackage")) !== PAQUETE[paquete]) {
    await elegir(page, "#selectCoveragePackage", PAQUETE[paquete]);
    await esperar(4000);
  }

  // La forma de pago va ANTES de tocar coberturas: al elegir otra tarjeta, Qualitas vuelve a dibujar las
  // coberturas con las de fábrica (cambiarCotizacionAMostrar), y con cambios sin guardar las tarjetas
  // quedan bloqueadas.
  const formaPago = datos.formaPago ?? "CONTADO";
  if (formaPago !== "CONTADO") {
    await loaderLibre(page);
    const tarjeta = page.locator(".paymentTypeItem").filter({ hasText: PAGO[formaPago] }).first();
    if (await tarjeta.count()) {
      await tarjeta.click();
      await esperar(2000);
      await loaderLibre(page);
      const activa = await page.evaluate(() => document.querySelector(".paymentTypeItem.active")?.innerText ?? "");
      if (!activa.includes(PAGO[formaPago])) avisos.push(`No se pudo elegir pago ${PAGO[formaPago].toLowerCase()} en Qualitas.`);
    } else {
      avisos.push(`Qualitas no ofreció pago ${PAGO[formaPago]?.toLowerCase()}.`);
    }
  }

  const anotar = (a) => a && avisos.push(a);
  if (paquete !== "RC") {
    anotar(await elegirDeducible(page, "select[name=Deductible1]", cob.deducibleDM ?? 5, "Daños materiales"));
    anotar(await elegirDeducible(page, "select[name=Deductible3]", cob.deducibleRT ?? 10, "Robo total"));
  }
  if (cob.responsabilidadCivil) anotar(await elegirSuma(page, "select[name=InsuredAmount4]", cob.responsabilidadCivil, "Responsabilidad civil"));
  if (cob.gastosMedicosOcupantes) anotar(await elegirSuma(page, "select[name=InsuredAmount5]", cob.gastosMedicosOcupantes, "Gastos médicos ocupantes"));
  if (cob.muerteConductor) anotar(await elegirSuma(page, "select[name=InsuredAmount6]", cob.muerteConductor, "Muerte del conductor"));

  /** Tarjetas que se activaron, para confirmar después de «Guardar cambios». */
  const activadas = [];
  const adicionales = [
    ["RC. Daños a Ocupantes", cob.rcDanosOcupantes],
    ["RC Complementaria Personas", cob.rcComplementariaPersonas],
  ];
  for (const [nombre, suma] of adicionales) {
    if (!suma) continue;
    const n = await activarAccesoria(page, nombre);
    if (!n) {
      avisos.push(`No se pudo activar «${nombre}» en Qualitas.`);
      continue;
    }
    if (await page.locator(`select[name=suma${n}]`).count()) anotar(await elegirSuma(page, `select[name=suma${n}]`, suma, nombre));
    activadas.push({ nombre, n });
    paso(`${nombre} activada (tarjeta ${n}): ${await page.$eval(`#accesory${n}`, (c) => c.checked)}`);
  }
  for (const extra of cob.extras ?? []) {
    const nombre = EXTRAS[extra];
    if (!nombre) {
      avisos.push(`El extra «${extra}» no existe en Qualitas.`);
      continue;
    }
    const n = await activarAccesoria(page, nombre);
    if (!n) {
      avisos.push(`No se pudo activar «${nombre}» en Qualitas.`);
      continue;
    }
    activadas.push({ nombre, n });
    const conSuma = (await page.locator(`#suma${n}`).count()) || (await page.locator(`select[name=suma${n}]`).count());
    if (conSuma) avisos.push(`«${nombre}» se activó con la suma que trae Qualitas de fábrica; revísala si el cliente pidió otra.`);
  }
  if (datos.notas) avisos.push(`El robot no aplica las notas escritas a mano: «${String(datos.notas).slice(0, 150)}». Revísalas.`);

  let bonificacion = 0;
  if (cob.bonificacionMaxima !== false) {
    const texto = await page.evaluate(() => (document.body.innerText.match(/M[aá]x\.?\s*(\d+(?:\.\d+)?)\s*%/i) || [])[1] ?? null);
    bonificacion = texto ? Number(texto) : 0;
    const bono = page.locator("#technicalBonus");
    await bono.scrollIntoViewIfNeeded();
    await bono.click();
    await bono.fill(String(bonificacion));
    await bono.press("Tab");
    await esperar(800);
  }

  const recalculo = page.waitForResponse((r) => r.url().includes("recalculatePlans"), { timeout: 30_000 }).catch(() => null);
  await loaderLibre(page);
  await page.getByRole("button", { name: "Guardar cambios" }).filter({ visible: true }).first().click();
  await recalculo;
  await esperar(2500);
  const errores = await erroresVisibles(page);
  if (errores.length) throw new ErrorCotizacion(`Qualitas rechazó las coberturas: ${errores.join(" · ")}`);
  for (const { nombre, n } of activadas) {
    const sigue = await page.$eval(`#accesory${n}`, (c) => c.checked).catch(() => false);
    paso(`tras guardar, ${nombre}: ${sigue}`);
    if (!sigue) avisos.push(`Qualitas quitó «${nombre}» al guardar; no va incluida en el precio.`);
  }

  // 5. Resumen (aquí Qualitas guarda la cotización). Nunca «Emitir» ni «Enviar».
  paso("guardando la cotización");
  await siguiente(page);
  try {
    await page.waitForFunction(() => /\d{6,}/.test(document.querySelector("#resumenNumCotizacion")?.innerText ?? ""), null, { timeout: 45_000 });
  } catch {
    await revisarSesion(page);
    throw new ErrorCotizacion("Qualitas no guardó la cotización (no apareció el número).");
  }
  await esperar(1000);

  const leido = await page.evaluate(() => {
    const txt = (s) => document.querySelector(s)?.innerText?.trim() ?? null;
    const filas = [];
    for (const tabla of document.querySelectorAll("table")) {
      if (!tabla.offsetParent) continue;
      // La tabla básica trae renglón de títulos; la de «Coberturas accesorias», no.
      for (const r of tabla.rows) {
        const c = [...r.cells].map((x) => x.innerText.trim().replace(/\s+/g, " "));
        if (c.length >= 2 && c[0] && c[0] !== "Coberturas") filas.push(c);
      }
    }
    return {
      numero: txt("#resumenNumCotizacion"),
      primerPago: txt("#resumenPrimerPago"),
      primaNeta: txt("#resumenPrimaNeta"),
      expedicion: txt("#resumenExpedicionPoliza"),
      iva: txt("#resumenIVA"),
      modalidad: txt("#resumenModalidadPago"),
      primaTotal: txt("#resumenPrimaTotal"),
      subsecuente: txt("#resumenPagoSubsecuente"),
      paquete: txt("#resumenCobertura"),
      filas,
    };
  });

  const primaTotal = aNumero(leido.primaTotal) ?? aNumero(leido.primerPago);
  if (!primaTotal) throw new ErrorCotizacion("No se pudo leer la prima total del Resumen de Qualitas.");
  const modalidad = normalizar(leido.modalidad ?? "");
  const formaLeida = Object.keys(PAGO).find((k) => modalidad.includes(k)) ?? "CONTADO";
  if (formaLeida !== formaPago) avisos.push(`Qualitas la guardó como pago ${formaLeida.toLowerCase()}.`);
  if (aNumero(leido.subsecuente)) avisos.push(`Primer pago $${leido.primerPago?.replace("$", "")} y pagos subsecuentes de $${leido.subsecuente.replace("$", "")}.`);

  const resultado = {
    numeroCotizacion: leido.numero,
    paquete: leido.paquete || paquete,
    formaPago: formaLeida,
    primaTotal,
    primaNeta: aNumero(leido.primaNeta),
    derechoPoliza: aNumero(leido.expedicion),
    iva: aNumero(leido.iva),
    bonificacion,
    sumaAseguradaVehiculo: sumaVehiculo,
    otrasFormasPago: [],
    coberturas: leido.filas.slice(0, 40).map(([cobertura, suma, deducible, prima]) => ({
      cobertura,
      sumaAsegurada: suma || null,
      deducible: deducible || null,
      prima: aNumero(prima),
    })),
    avisos: [`Vehículo en Qualitas: ${descripcionVehiculo}.`, ...avisos].slice(0, 10),
  };

  // PDF oficial de la cotización (en pesos). Solo se descarga, nunca se envía.
  let pdf = null;
  try {
    const b64 = await page.evaluate(async () => {
      const a = document.querySelector("#descargarPDF");
      if (!a?.href) return null;
      const r = await fetch(a.href, { credentials: "include" });
      if (!r.ok) return null;
      const bytes = new Uint8Array(await r.arrayBuffer());
      if (new TextDecoder().decode(bytes.slice(0, 5)) !== "%PDF-") return null;
      let s = "";
      for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      return btoa(s);
    });
    if (b64) pdf = Buffer.from(b64, "base64");
  } catch {
    // sin PDF: la cotización ya quedó
  }

  return { resultado, pdf };
}
