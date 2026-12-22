// El Potosí — Oficina virtual → Cotizador → Seguro de Automóvil (autos.elpotosi.com.mx, controles Kendo).
//
// Escaneado el 2026-11-25 con la sesión abierta en la ventana del robot. Todo en una página:
//  - #TipoAnualidad (1 anual), #InicioVigenciaMultiAnual (dd/mm/aaaa), #Ubicaciones (autocompletado Kendo con
//    el MUNICIPIO; no acepta C.P.; lista #Ubicaciones_listbox «GUADALAJARA, JALISCO»). Sale un aviso del C.P. que
//    se cierra con #btnAceptarMensajeCheck. #EdadConductor, #Genero (M/F), #CP (select que llena el municipio).
//  - #cheEsLegalizado / #cheFronterizo, #AnioVehFiltro y #DescVeh (autocompletado: «NISSAN VERSA ADVANCE T/M,
//    STD 4 PTAS…»; al elegir se llena #txtClaveVehiculo). #TipoUso (22 particular), #NumRemolques,
//    #cboFormaAseguramiento (1 comercial, 3 convenido), radios TipoPersona F/M.
//  - Botones de paquete AMPLIA / AMPLIA MÁS / LIMITADA / BÁSICA / RC OBLIGATORIA: cotizan al momento.
//  - Tabla de coberturas: renglones con ids «CoberturasPaquete_<guid>__Deducible / __SumaAsegurada /
//    __SumaBaseOcupante / __PMA»; recalcula sola al cambiar (con selectOption; un change hecho a mano NO
//    recalcula). Valores de fábrica que NO son el paquete básico: GMO $50,000 y muerte del conductor $200,000
//    (mínimo). Opcionales: renglón #OPC<código> con «+» (a.agregarCobOpc) que muestra #COB<código>.
//  - Descuento: #btnVerDescuento abre «Desglose Descuento» con el «Porcentaje máximo de descuento» (15 % ese
//    día); se escribe en #DesctoCom.
//  - Formas de pago: #PlanesPago_{0..3}__NoRecibos / __PrimerRecibo / __OtrosRecibos / __Total (contado,
//    semestral, trimestral, mensual), ya recalculadas.
//  - PDF (revisado en vivo el 2026-12-22, folio 155933745): los botones de abajo son <i class="btn">. «Vista previa»
//    (VistaPrevia) manda la cotización (POST …/CotizadorAutos/Cotizacion, responde {FolioC}) y abre la ventana
//    #imprimirCotizacion con un <embed id="eDocumento"> que apunta a …/Temporal/Cotizaciones/CotizacionAuto_<folio>.pdf:
//    se pide ese archivo desde la página (2 páginas: datos, coberturas, formas de pago; sin comisiones) y se cierra con
//    «Cerrar». «Guardar» solo guarda y avisa el folio en una ventana (sweet-alert) que hay que aceptar; no da PDF.
//  - Nunca «Ir a emisión» ni «Enviar» (correo). El «Descargar» de la vista previa no hace falta.

import { ErrorCotizacion, SesionCerrada, aNumero, ddmmaaaa, edad, esperar, mejorOpcion, normalizar } from "../lib/pagina.mjs";
import { versionConIA } from "../lib/version-ia.mjs";
import { estadoDeCP } from "../lib/estados.mjs";
import { camposUsuario, prellenarFormulario } from "../lib/entrada.mjs";
import { esPdf } from "../lib/pdf-portal.mjs";
import { capturar } from "../lib/capturas.mjs";

const PORTAL = "https://portal.elpotosi.com.mx/Inicio/";
const FORMULARIO = {
  urlEntrada: "https://portal.elpotosi.com.mx/potosi/login.aspx",
  usuario: (p) => p.locator("#txtusuario"),
  contrasena: (p) => p.locator("#txtpassword"),
};
const COTIZADOR = "https://autos.elpotosi.com.mx/SeguroDeAutomovil/oficinavirtual/CotizadorAutos/Cotizacion";

// Dentro = una página del portal que no es la de entrada, sin contraseña a la vista y con «Salir» / «Cerrar
// sesión». (Antes solo valía /Inicio con «Oficina Virtual»: si el portal llevaba a otra página tras entrar, el
// robot no lo notaba y volvía a abrir la pantalla de entrada, que pide otra vez «No soy un robot».)
async function estaDentro(page) {
  const url = page.url();
  if (!/^https:\/\/[a-z0-9.-]*elpotosi\.com\.mx\//i.test(url) || /login\.aspx/i.test(url)) return false;
  if ((await page.locator("input[type=password]").filter({ visible: true }).count().catch(() => 1)) > 0) return false;
  const texto = await page.evaluate(() => document.body?.innerText ?? "").catch(() => "");
  return /\bSalir\b|Cerrar sesi[oó]n/i.test(texto) && /Oficina Virtual|Cotizador|Bienvenid/i.test(texto);
}

/** ¿La sesión sigue viva? Lo pregunta al portal sin mover la pestaña (no borra lo que alguien escribe). */
async function sesionViva(page) {
  if (!page.url().includes("elpotosi.com.mx")) return false;
  return page
    .evaluate(async (u) => {
      const r = await fetch(u, { credentials: "include", redirect: "follow" });
      if (!r.ok || /login\.aspx/i.test(r.url)) return false;
      const t = await r.text();
      return !/type=["']?password/i.test(t) && /Salir|Cerrar sesi/i.test(t);
    }, PORTAL)
    .catch(() => false);
}

// ───────────────────────────── ayudas ─────────────────────────────

/** Pone un valor en un control Kendo (numérico, lista, fecha) o en el input/select normal. */
async function kendo(page, id, valor) {
  await page.evaluate(
    ([id, v]) => {
      const $ = window.jQuery;
      const e = $("#" + id);
      const w = e.data("kendoNumericTextBox") || e.data("kendoDropDownList") || e.data("kendoComboBox") || e.data("kendoDatePicker");
      if (w) {
        w.value(e.data("kendoDatePicker") ? kendo.parseDate(v, "dd/MM/yyyy") : v);
        w.trigger("change");
      } else {
        e.val(v).trigger("change");
      }
    },
    [id, valor]
  );
}

async function cerrarAvisoCP(page) {
  const b = page.locator("#btnAceptarMensajeCheck").filter({ visible: true });
  if (await b.isVisible().catch(() => false)) {
    await b.click();
    await esperar(800);
  }
}

const total = (page) => page.evaluate(() => document.querySelector("#PlanesPago_0__Total")?.value ?? "");

/** Espera a que la tabla se recalcule (cambia el total o pasan unos segundos). */
async function despuesDe(page, accion, ms = 8000) {
  const antes = await total(page);
  await accion();
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    await esperar(500);
    if ((await total(page)) !== antes) break;
  }
  await esperar(1200);
}

/** Id del control de un renglón de la tabla de coberturas (por nombre de cobertura y sufijo del id). */
const idDe = (page, nombre, sufijo) =>
  page.evaluate(
    ([n, s]) => {
      for (const tr of document.querySelectorAll("tr")) {
        if (tr.classList.contains("hidden") || tr.querySelector("tr")) continue;
        if (!(tr.cells[1]?.innerText.trim() ?? "").startsWith(n)) continue;
        return tr.querySelector(`[id$='${s}']`)?.id ?? null;
      }
      return null;
    },
    [nombre, sufijo]
  );

const opcionesDe = (page, id) => page.$eval(`#${id}`, (s) => [...s.options].map((o) => ({ valor: o.value, texto: o.text.trim() })));

const EXTRAS = {
  GASTOS_TRANSPORTE_PT: "AGTA",
  GASTOS_TRANSPORTE_PP: "AGTA",
  EXENCION_DEDUCIBLE_PT_DM: "EDPT",
  AUTO_AGENCIA: "REPA",
  LLANTAS: "LLRI",
  RINES: "LLRI",
  AUTO_SUSTITUTO: "AUSU",
  ROBO_PARCIAL: "ROBP",
};

async function agregarOpcional(page, codigo) {
  const ya = await page.evaluate((c) => !document.querySelector(`#COB${c}`)?.classList.contains("hidden"), codigo);
  if (ya) return true;
  const mas = page.locator(`#OPC${codigo} a.agregarCobOpc`);
  if (!(await mas.count())) return false;
  await despuesDe(page, () => mas.click());
  return page.evaluate((c) => !document.querySelector(`#COB${c}`)?.classList.contains("hidden"), codigo);
}

// ───────────────────────────── cotizar ─────────────────────────────

/**
 * «Vista previa» → PDF de la cotización (lo guarda El Potosí con folio). Devuelve { pdf, folio } o lanza con el motivo.
 * Nunca «Ir a emisión» ni «Enviar».
 */
async function vistaPrevia(page, paso) {
  // Si quedó abierta una ventanita (p. ej. «Guardado exitoso»), se acepta antes.
  await page.evaluate(() => document.querySelector(".sweet-alert.visible button.confirm")?.click()).catch(() => {});
  const boton = page.locator("i.btn, button, input[type=button]").filter({ hasText: /^\s*Vista previa\s*$/i }).filter({ visible: true }).first();
  if (!(await boton.count())) throw new Error("no está el botón «Vista previa»");
  const folioResp = page
    .waitForResponse((r) => /\/CotizadorAutos\/Cotizacion$/i.test(r.url()) && r.request().method() === "POST", { timeout: 60_000 })
    .then((r) => r.json())
    .then((j) => (j?.FolioC ? String(j.FolioC) : null))
    .catch(() => null);
  await boton.scrollIntoViewIfNeeded().catch(() => {});
  await boton.click();
  let src = null;
  for (let i = 0; i < 60 && !src; i++) {
    await esperar(1000);
    src = await page.evaluate(() => {
      const e = document.querySelector("#eDocumento");
      const s = e?.getAttribute("src") ?? "";
      return /CotizacionAuto_[\w-]+\.pdf/i.test(s) ? s : null;
    });
    if (!src) {
      const aviso = await page.evaluate(() => document.querySelector(".sweet-alert.visible")?.innerText.replace(/\s+/g, " ").trim() ?? null).catch(() => null);
      if (aviso && !/exitoso/i.test(aviso)) throw new Error(`El Potosí dijo: «${aviso.slice(0, 150)}»`);
    }
  }
  if (!src) throw new Error("la vista previa no mostró el PDF");
  const b64 = await page.evaluate(async (u) => {
    const r = await fetch(u, { credentials: "include" });
    if (!r.ok) return null;
    const b = new Uint8Array(await r.arrayBuffer());
    let s = "";
    for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
    return btoa(s);
  }, src);
  const pdf = b64 ? Buffer.from(b64, "base64") : null;
  await page.locator("#imprimirCotizacion .cerrarVistaPrevia").first().click({ timeout: 5000 }).catch(() => {});
  if (!esPdf(pdf)) throw new Error("lo que mostró la vista previa no es un PDF");
  const folio = (await folioResp) ?? (src.match(/CotizacionAuto_([\w-]+)\.pdf/i) ?? [])[1] ?? null;
  paso(`PDF original de El Potosí (${Math.round(pdf.length / 1024)} KB, folio ${folio ?? "?"})`);
  return { pdf, folio };
}


async function cotizarAutos(page, datos, { registrar = () => {} } = {}) {
  const v = datos.vehiculo ?? {};
  const cob = datos.coberturas ?? {};
  const conductor = datos.conductor ?? {};
  const avisos = [];
  const paso = (t) => registrar(`  El Potosí: ${t}`);

  if (!conductor.municipio) throw new ErrorCotizacion("El Potosí necesita el municipio de circulación.");
  if (!conductor.fechaNacimiento || !conductor.sexo) throw new ErrorCotizacion("El Potosí necesita la fecha de nacimiento y el sexo del conductor.");
  if ((v.tipo ?? "AUTO") === "MOTO") throw new ErrorCotizacion("El robot no cotiza motos en El Potosí.");

  paso("abriendo el cotizador");
  // A veces El Potosí tarda más de un minuto en contestar (visto el 2026-12-22 en la PC del robot): un segundo intento.
  let abierto = false;
  for (let intento = 1; intento <= 2 && !abierto; intento++) {
    if (intento > 1) paso("El Potosí tardó en abrir el cotizador; se intenta otra vez");
    await page.goto(COTIZADOR, { waitUntil: "domcontentloaded", timeout: 90_000 }).catch(() => {});
    if (/login/i.test(page.url())) break;
    abierto = await page
      .locator("#Ubicaciones")
      .waitFor({ state: "visible", timeout: 30_000 })
      .then(() => true)
      .catch(() => false);
  }
  try {
    if (!abierto) throw new Error("sin cotizador");
  } catch {
    if (/login/i.test(page.url())) throw new SesionCerrada("El Potosí pide volver a entrar.");
    throw new ErrorCotizacion("No abrió el cotizador de El Potosí.");
  }
  await esperar(2500);

  // Vigencia
  await page.locator("#TipoAnualidad").selectOption("1").catch(() => {});
  if (datos.vigenciaInicio && (await page.inputValue("#InicioVigenciaMultiAnual")) !== ddmmaaaa(datos.vigenciaInicio)) {
    await kendo(page, "InicioVigenciaMultiAnual", ddmmaaaa(datos.vigenciaInicio));
    await esperar(1000);
  }

  // Municipio (autocompletado) → C.P.
  paso(`municipio ${conductor.municipio}`);
  const estado = estadoDeCP(conductor.codigoPostal);
  const u = page.locator("#Ubicaciones");
  await u.click();
  await u.pressSequentially(String(conductor.municipio).toUpperCase(), { delay: 90 });
  const lista = page.locator("#Ubicaciones_listbox li").filter({ visible: true });
  await lista.first().waitFor({ timeout: 15_000 }).catch(() => {});
  const sugerencias = await lista.allInnerTexts();
  const muni = normalizar(conductor.municipio);
  const candidatas = sugerencias.filter((s) => normalizar(s.split(",")[0]) === muni);
  const elegida = candidatas.find((s) => estado && normalizar(s).endsWith(normalizar(estado))) ?? (candidatas.length === 1 ? candidatas[0] : null);
  if (!elegida) {
    throw new ErrorCotizacion(`El Potosí no encontró el municipio «${conductor.municipio}»${estado ? ` en ${estado}` : ""}. Opciones: ${sugerencias.slice(0, 8).join(" · ") || "ninguna"}.`);
  }
  await lista.filter({ hasText: elegida }).first().click();
  await esperar(3000);
  await cerrarAvisoCP(page);

  await kendo(page, "EdadConductor", edad(conductor.fechaNacimiento));
  await kendo(page, "Genero", conductor.sexo === "M" ? "F" : "M");
  const cps = await opcionesDe(page, "CP");
  if (!cps.some((o) => o.valor === String(conductor.codigoPostal))) {
    throw new ErrorCotizacion(`El C.P. ${conductor.codigoPostal} no está en ${elegida} según El Potosí.`);
  }
  await kendo(page, "CP", String(conductor.codigoPostal));
  await esperar(1500);
  await cerrarAvisoCP(page);

  // Procedencia
  const procedencia = v.procedencia ?? "RESIDENTE";
  if (procedencia === "LEGALIZADO") await page.locator("#cheEsLegalizado").check();
  if (procedencia === "FRONTERIZO") await page.locator("#cheFronterizo").check();

  // Vehículo
  paso(`buscando ${v.anio} ${v.marca} ${v.modelo}`);
  await kendo(page, "AnioVehFiltro", Number(v.anio));
  await esperar(1500);
  const d = page.locator("#DescVeh");
  await d.click();
  await d.fill("");
  await d.pressSequentially(`${v.marca} ${v.modelo}`.toUpperCase(), { delay: 80 });
  const vehs = page.locator("#DescVeh_listbox li").filter({ visible: true });
  await vehs.first().waitFor({ timeout: 20_000 }).catch(() => {});
  const textos = (await vehs.allInnerTexts()).map((t) => t.trim().replace(/\s+/g, " "));
  if (!textos.length) throw new ErrorCotizacion(`El Potosí no encontró «${v.marca} ${v.modelo}» ${v.anio}.`);
  const { elegida: porPalabras, empatadas } = mejorOpcion(textos, `${v.modelo} ${v.version ?? ""}`, { transmision: v.transmision });
  const ia = await versionConIA("El Potosí", textos, v, paso);
  if (ia.aviso) avisos.push(ia.aviso);
  const version = ia.elegida ?? porPalabras;
  if (!version) {
    throw new ErrorCotizacion(`Hay varias versiones posibles de ${v.marca} ${v.modelo} ${v.anio} en El Potosí; indica cuál: ${(empatadas.length > 1 ? empatadas : textos).slice(0, 8).join(" · ")}.`);
  }
  // Por su lugar en la lista: «SE LUXURY» también es el principio de «SE LUXURY PLUS».
  const lugar = textos.indexOf(version);
  await (lugar >= 0 ? vehs.nth(lugar) : vehs.filter({ hasText: version.split(",")[0] }).first()).click();
  await esperar(3500);
  const clave = await page.inputValue("#txtClaveVehiculo");
  if (!clave) throw new ErrorCotizacion("El Potosí no asignó la clave del vehículo.");

  await page.locator("#NumRemolques").selectOption("0").catch(() => {});
  const valor = v.valor ?? "COMERCIAL";
  if (valor === "FACTURA") avisos.push("El Potosí no tiene valor factura; se cotizó a valor comercial.");
  await page.locator("#cboFormaAseguramiento").selectOption(valor === "CONVENIDO" ? "3" : "1").catch(() => {});
  await page.locator(`input[name=TipoPersona][value=${(datos.tipoPersona ?? "FISICA") === "MORAL" ? "M" : "F"}]`).check().catch(() => {});

  // Paquete
  paso("paquete y coberturas");
  const paquete = cob.paquete ?? "AMPLIA";
  const boton = { AMPLIA: "AMPLIA", LIMITADA: "LIMITADA", RC: "RC OBLIGATORIA" }[paquete];
  await page.locator("input[type=button], button, a").filter({ visible: true }).filter({ hasText: new RegExp(`^${boton}$`) }).first().click().catch(async () => {
    await page.locator(`input[type=button][value='${boton}']`).first().click();
  });
  for (let i = 0; i < 40 && !aNumero(await total(page)); i++) await esperar(500);
  if (!aNumero(await total(page))) throw new ErrorCotizacion("El Potosí no cotizó el paquete.");
  await esperar(2000);

  const anotar = (a) => a && avisos.push(a);
  const pct = (o) => aNumero(o.texto) ?? aNumero(o.valor) ?? -1;
  for (const [nombre, pedido] of [["DAÑOS MATERIALES", cob.deducibleDM ?? 5], ["ROBO TOTAL", cob.deducibleRT ?? 10]]) {
    if (paquete === "RC" || (paquete === "LIMITADA" && nombre === "DAÑOS MATERIALES")) continue;
    const id = await idDe(page, nombre, "__Deducible");
    if (!id) continue;
    const ops = await opcionesDe(page, id);
    const o = ops.find((x) => pct(x) === pedido) ?? ops.slice().sort((a, b) => Math.abs(pct(a) - pedido) - Math.abs(pct(b) - pedido))[0];
    if (!o) continue;
    await despuesDe(page, () => page.locator(`#${id}`).selectOption(o.valor));
    if (pct(o) !== pedido) anotar(`${nombre.toLowerCase()}: El Potosí no tiene deducible de ${pedido}%; se usó ${o.texto}%.`);
  }
  if (cob.responsabilidadCivil) {
    const id = await idDe(page, "RESPONSABILIDAD CIVIL", "__SumaAsegurada");
    if (id) {
      const ops = await opcionesDe(page, id);
      const m = (o) => aNumero(o.texto) ?? 0;
      const o = ops.find((x) => m(x) === cob.responsabilidadCivil) ?? ops.filter((x) => m(x) >= cob.responsabilidadCivil).sort((a, b) => m(a) - m(b))[0] ?? ops.sort((a, b) => m(b) - m(a))[0];
      await despuesDe(page, () => page.locator(`#${id}`).selectOption({ label: o.texto }));
      if (m(o) !== cob.responsabilidadCivil) anotar(`Responsabilidad civil: El Potosí llega hasta $${o.texto}.`);
    }
  }
  if (cob.gastosMedicosOcupantes) {
    const id = await idDe(page, "GASTOS MÉDICOS OCUPANTES", "__SumaBaseOcupante");
    if (id) {
      const suma = Math.min(Math.max(cob.gastosMedicosOcupantes, 50_000), 250_000);
      if (suma !== cob.gastosMedicosOcupantes) anotar(`Gastos médicos ocupantes: El Potosí acepta de $50,000 a $250,000; se usó $${suma.toLocaleString("es-MX")}.`);
      const g = page.locator(`#${id}`);
      await despuesDe(page, async () => {
        await g.click();
        await g.press("Control+a");
        await g.pressSequentially(String(suma), { delay: 50 });
        await g.press("Tab");
      });
    }
  }
  if (cob.muerteConductor) {
    const id = await idDe(page, "MUERTE ACCIDENTAL AL CONDUCTOR", "__SumaAsegurada");
    if (id) {
      const ops = await opcionesDe(page, id);
      const m = (o) => aNumero(o.texto) ?? 0;
      const o = ops.find((x) => m(x) === cob.muerteConductor) ?? ops.filter((x) => m(x) >= cob.muerteConductor).sort((a, b) => m(a) - m(b))[0];
      if (o) {
        await despuesDe(page, () => page.locator(`#${id}`).selectOption(o.valor));
        if (m(o) !== cob.muerteConductor) anotar(`Muerte accidental al conductor: el mínimo de El Potosí es $${o.texto}.`);
      }
    }
  }
  if (cob.rcDanosOcupantes) {
    if (await agregarOpcional(page, "RCOC")) avisos.push("RC ocupantes agregada con la suma que trae El Potosí de fábrica.");
    else avisos.push("No se pudo agregar RC ocupantes en El Potosí.");
  }
  if (cob.rcComplementariaPersonas) avisos.push("El Potosí trae «RC en exceso» de fábrica; la RC complementaria no se ajustó.");
  for (const extra of cob.extras ?? []) {
    const codigo = EXTRAS[extra];
    if (!codigo || !(await agregarOpcional(page, codigo))) avisos.push(`El extra «${extra}» no se pudo agregar en El Potosí.`);
  }
  if (datos.notas) avisos.push(`El robot no aplica las notas escritas a mano: «${String(datos.notas).slice(0, 150)}». Revísalas.`);

  // Descuento máximo
  let bonificacion = null;
  if (cob.bonificacionMaxima !== false) {
    await page.evaluate(() => document.querySelector("#btnVerDescuento")?.click());
    await esperar(2500);
    const max = await page.evaluate(() => (document.body.innerText.match(/Porcentaje máximo de descuento:\s*(\d+(?:\.\d+)?)\s*%/i) || [])[1] ?? null);
    const cerrar = page.locator(".modal button.close, .modal [data-dismiss=modal]").filter({ visible: true }).first();
    if (await cerrar.isVisible().catch(() => false)) await cerrar.click();
    await esperar(800);
    if (max) {
      bonificacion = Number(max);
      const c = page.locator("#DesctoCom");
      await despuesDe(page, async () => {
        await c.click();
        await c.press("Control+a");
        await c.pressSequentially(String(bonificacion), { delay: 60 });
        await c.press("Tab");
      });
    } else {
      avisos.push("No se pudo leer el descuento máximo de El Potosí; se cotizó sin descuento.");
    }
  }

  // Leer
  const planes = await page.evaluate(() =>
    [0, 1, 2, 3].map((i) => {
      const v = (s) => document.querySelector(`#PlanesPago_${i}__${s}`)?.value ?? null;
      return { recibos: v("NoRecibos"), primero: v("PrimerRecibo"), otros: v("OtrosRecibos"), total: v("Total"), nombre: document.querySelector(`#PlanesPago_${i}__Total`)?.closest("tr")?.cells[0]?.innerText.trim() ?? "" };
    })
  );
  const FORMAS = ["CONTADO", "SEMESTRAL", "TRIMESTRAL", "MENSUAL"];
  const formaPago = datos.formaPago ?? "CONTADO";
  const i = FORMAS.indexOf(formaPago);
  const primaTotal = aNumero(planes[i]?.total);
  if (!primaTotal) throw new ErrorCotizacion("No se pudo leer la prima de El Potosí.");
  if (formaPago !== "CONTADO" && aNumero(planes[i].otros)) avisos.push(`Primer pago ${planes[i].primero} y ${Number(planes[i].recibos) - 1} pagos de ${planes[i].otros}.`);
  const derecho = Number((planes[0].nombre.match(/GE\s*(\d+)/) || [])[1]) || null;

  const coberturas = await page.evaluate(() => {
    const out = [];
    for (const tr of document.querySelectorAll("tr")) {
      if (tr.classList.contains("hidden") || tr.querySelector("tr") || !tr.offsetParent) continue;
      const pma = tr.querySelector("[id$='__PMA']");
      if (!pma) continue;
      const sel = tr.querySelector("[id$='__SumaAsegurada']");
      const base = tr.querySelector("[id$='__SumaBaseOcupante']");
      const ded = tr.querySelector("[id$='__Deducible']");
      const suma = sel ? sel.options[sel.selectedIndex]?.text : base && Number(String(base.value).replace(/[^0-9.]/g, "")) > 0 ? base.value : tr.cells[3]?.innerText.trim();
      out.push({ cobertura: tr.cells[1].innerText.trim(), sumaAsegurada: suma || null, deducible: ded ? `${ded.value} %` : null, prima: pma.value });
    }
    return out;
  });
  // PDF original (autorizado el 2026-12-16): «Imprimir»/«Descargar» si está; si no, «Guardar» la cotización.
  // Nunca «Ir a emisión».
  // PDF original (autorizado el 2026-12-16) con «Vista previa». Nunca «Ir a emisión» ni «Enviar».
  const previa = await vistaPrevia(page, paso).catch(async (e) => {
    paso(`sin PDF de El Potosí: ${e instanceof Error ? e.message.split("\n")[0] : e}`);
    await capturar(page, "EL_POTOSI_pdf");
    return { pdf: null, folio: null };
  });
  const pdf = previa.pdf;
  if (previa.folio) avisos.push(`Cotización guardada en El Potosí con el folio ${previa.folio}.`);

  return {
    resultado: {
      numeroCotizacion: previa.folio,
      paquete: boton,
      formaPago,
      primaTotal,
      primaNeta: null,
      derechoPoliza: derecho,
      iva: null,
      bonificacion,
      sumaAseguradaVehiculo: null,
      otrasFormasPago: FORMAS.map((f, j) => ({ formaPago: f, primaTotal: aNumero(planes[j]?.total) })).filter((o) => o.formaPago !== formaPago && o.primaTotal > 0),
      coberturas: coberturas.slice(0, 40).map((c) => ({ ...c, prima: aNumero(c.prima) })),
      avisos: [`Vehículo en El Potosí: ${version} (clave ${clave}).`, ...avisos].slice(0, 10),
    },
    pdf,
  };
}

export default {
  clave: "EL_POTOSI",
  nombre: "El Potosí",
  urlGuardia: PORTAL,
  mantenerCadaMin: 10,
  esperaCarga: 5000,
  estaDentro,
  async mantener(page) {
    await page.goto(PORTAL, { waitUntil: "domcontentloaded", timeout: 60_000 }).catch(() => {});
    await page.waitForTimeout(this.esperaCarga);
    return estaDentro(page);
  },
  // Sin `entrar`: su pantalla de entrada pide «No soy un robot» (reCAPTCHA) y el robot no resuelve captchas.
  // Con claves guardadas, la guardia deja usuario y contraseña escritos y una persona solo marca la casilla y
  // da ENTRAR (ahí o por escritorio remoto).
  sinEntrar: "El Potosí pide «No soy un robot» al entrar: hay que entrar a mano.",
  camposClave: camposUsuario("Usuario de la Oficina Virtual"),
  async prellenar(page, claves, opciones) {
    // Solo se abre la pantalla de entrada si la pestaña no está ya en una página del portal: si alguien ya
    // entró, mandarla a la entrada cerraría su sesión y pediría otra vez «No soy un robot».
    const enPortal = page.url().includes("elpotosi.com.mx") && !/login\.aspx/i.test(page.url());
    return prellenarFormulario(page, claves, FORMULARIO, { ...opciones, navegar: Boolean(opciones?.navegar) && !enPortal });
  },

  /** Si alguien entró a mano y la pestaña quedó en otra página del portal, ir a la de guardia y revisar. */
  async reabrir(page) {
    if (!page.url().includes("elpotosi.com.mx")) return false;
    // En la pantalla de entrada solo se sale de ella si el portal confirma que la sesión ya está abierta
    // (alguien entró en otra pestaña): así no se le borra a nadie lo que está escribiendo.
    const enEntrada = /login\.aspx/i.test(page.url()) || (await page.locator("input[type=password]").filter({ visible: true }).count().catch(() => 1)) > 0;
    if (enEntrada && !(await sesionViva(page))) return false;
    await page.goto(PORTAL, { waitUntil: "domcontentloaded", timeout: 60_000 }).catch(() => {});
    await page.waitForTimeout(this.esperaCarga);
    return estaDentro(page);
  },
  cotizar: { AUTOS: cotizarAutos },
};
