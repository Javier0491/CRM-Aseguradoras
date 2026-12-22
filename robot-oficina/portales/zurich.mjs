// Zurich — Portal de Agentes (www.zurich.com.mx/PortalAgentes), cotizador de Autos.
//
// Escaneado el 2026-11-25 con la sesión abierta en la ventana del robot:
//  - Se entra por el portal nuevo (miportal.zurich.com.mx/agente/inicio) → «Seguro de Daños», que abre el
//    Portal de Agentes de siempre en otra pestaña (a veces antes sale un aviso con «Continuar»). Si el Portal
//    de Agentes se cae pero el portal nuevo sigue abierto, la guardia lo vuelve a abrir así, sin claves.
//  - Búsqueda: #cmbProgComers, #cmbAutomovil, #cmbMarca → #cmbSubMarca → #cmbModelo y #btbSubmit («Buscar»),
//    que lista «Claves Zurich» con su descripción completa (enlace = clave).
//  - Pre-cotización: #checkPF/#checkPM, #edad_id, #genero_id (H/M), #cmbEsquemaAseguramiento (7 comercial,
//    6 convenido), #txtCP, #cmbTipoUso (1 particular), #fechaInicial (aaaa-mm-dd) y #btbSubmit2 («Cotizar»).
//  - Resultado: pestañas #tabs-1 (Amplio), #tabs-2 (Limitado), #tabs-3 (R.C.). En cada una, «Detalle de
//    coberturas» (renglones: casilla, nombre «Daños Materiales > 341», suma, deducible, prima) que se recalcula
//    solo al cambiar (xhr doReCotizacionCobertura), las 4 formas de pago ya calculadas y el desglose.
//    El descuento máximo (40 % ese día) ya viene aplicado.
//  - «Guardar» pide el beneficiario de «Accidentes al Conductor» (se escribe el titular) y el nombre del cliente;
//    da folio y «Imprimir» trae el PDF (ver guardarConPdf). Nunca «Emitir» ni «Enviar Correo».

import { ErrorCotizacion, SesionCerrada, aNumero, edad, esperar, mejorOpcion, normalizar } from "../lib/pagina.mjs";
import { versionConIA } from "../lib/version-ia.mjs";
import { camposUsuario, entrarConFormulario } from "../lib/entrada.mjs";
import { elegirMarca, elegirTipo } from "../lib/vehiculo.mjs";
import { pdfOriginal } from "../lib/pdf-portal.mjs";
import { capturar } from "../lib/capturas.mjs";

const PORTAL = "https://www.zurich.com.mx/PortalAgentes";
const NUEVO = "https://miportal.zurich.com.mx/agente/inicio";
const COTIZADOR = `${PORTAL}/produccion/autos/nuevaCotizacion`;

async function estaDentro(page) {
  if (!page.url().startsWith(PORTAL)) return false;
  return page
    .getByText("Salir del Portal", { exact: false })
    .first()
    .isVisible()
    .catch(() => false);
}

/**
 * Abre el Portal de Agentes desde el portal nuevo («Seguro de Daños»). Funciona mientras la sesión del portal
 * nuevo siga viva. Devuelve true si quedó dentro.
 */
async function abrirDesdePortalNuevo(page, { navegar = true } = {}) {
  const ctx = page.context();
  if (navegar || !page.url().startsWith("https://miportal.zurich.com.mx/agente")) {
    await page.goto(NUEVO, { waitUntil: "domcontentloaded", timeout: 60_000 }).catch(() => {});
    await page.waitForTimeout(6000);
  }
  const daños = page.getByText("Seguro de Daños", { exact: true }).first();
  if (!(await daños.isVisible().catch(() => false))) return false;
  const nueva = ctx.waitForEvent("page", { timeout: 25_000 }).catch(() => null);
  await daños.click().catch(() => {});
  await page.waitForTimeout(2500);
  const continuar = page.getByRole("button", { name: "Continuar" }).filter({ visible: true }).first();
  if (await continuar.isVisible().catch(() => false)) await continuar.click().catch(() => {});
  const p = await nueva;
  if (p) {
    await p.waitForLoadState("domcontentloaded").catch(() => {});
    await p.waitForTimeout(5000);
    await p.close().catch(() => {});
  }
  await page.goto(`${PORTAL}/index`, { waitUntil: "domcontentloaded", timeout: 60_000 }).catch(() => {});
  await page.waitForTimeout(4000);
  return estaDentro(page);
}

// ───────────────────────────── ayudas ─────────────────────────────

const opciones = (page, sel) =>
  page.$eval(sel, (s) => [...s.options].map((o) => ({ valor: o.value, texto: o.text.trim() })).filter((o) => o.valor && o.valor !== "NA"));

async function cambiar(page, sel, valor) {
  await page.evaluate(
    ([s, v]) => {
      const e = document.querySelector(s);
      e.value = v;
      e.dispatchEvent(new Event("change", { bubbles: true }));
    },
    [sel, valor]
  );
}

async function esperarOpciones(page, sel, ms = 20_000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    const o = await opciones(page, sel);
    if (o.length) return o;
    await esperar(300);
  }
  return [];
}

async function revisarSesion(page) {
  if (!page.url().startsWith(PORTAL) || (await page.locator("input[type=password]").filter({ visible: true }).count()) > 0) {
    throw new SesionCerrada("Zurich pide volver a entrar.");
  }
}

const alertas = (page) => page.evaluate(() => (window.__alertas ?? []).splice(0));

/** Espera el recálculo de Zurich después de cambiar algo en el detalle de coberturas. */
async function recalcular(page, accion) {
  const resp = page.waitForResponse((r) => /doReCotizacionCobertura|getPaqueteCotizacion/.test(r.url()), { timeout: 20_000 }).catch(() => null);
  await accion();
  await resp;
  await esperar(1500);
}

/** ¿Ya se ve la tabla de coberturas de la pestaña (llegó y está desplegada)? Espera hasta `ms`. */
async function hayCoberturas(page, tab, ms) {
  const t0 = Date.now();
  do {
    const n = await page
      .evaluate((t) => [...document.querySelectorAll(`#tabs-${t} tr`)].filter((tr) => !tr.querySelector("tr") && tr.cells.length >= 5 && tr.getClientRects().length > 0 && tr.cells[1].textContent.includes(">")).length, tab)
      .catch(() => 0);
    if (n > 0) return true;
    await esperar(500);
  } while (Date.now() - t0 < ms);
  return false;
}

/** Datos de un renglón del detalle de coberturas en la pestaña activa, buscado por su nombre. */
async function renglon(page, tab, nombre) {
  return page.evaluate(
    ([tab, nombre]) => {
      const norm = (s) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toUpperCase().replace(/\s+/g, " ").trim();
      for (const tr of document.querySelectorAll(`#tabs-${tab} tr`)) {
        if (tr.querySelector("tr") || tr.cells.length < 5) continue;
        const n = norm(tr.cells[1].innerText.split(">")[0]);
        if (n !== norm(nombre)) continue;
        const sel = (i) => tr.cells[i].querySelector("select");
        return {
          casilla: tr.querySelector("input[type=checkbox]")?.id ?? null,
          marcada: tr.querySelector("input[type=checkbox]")?.checked ?? true,
          suma: sel(2)?.id ?? null,
          deducible: sel(3)?.id ?? null,
        };
      }
      return null;
    },
    [tab, nombre]
  );
}

/** Elige la suma pedida o la más cercana hacia arriba en un select de montos («$3,000,000.00»). */
async function elegirMonto(page, sel, pedida, nombre, minimoAviso) {
  const ops = await opciones(page, `#${sel}`);
  const monto = (o) => aNumero(o.valor) ?? aNumero(o.texto) ?? 0;
  const exacta = ops.find((o) => monto(o) === pedida);
  const arriba = ops.filter((o) => monto(o) >= pedida).sort((a, b) => monto(a) - monto(b))[0];
  const elegida = exacta ?? arriba ?? ops.sort((a, b) => monto(b) - monto(a))[0];
  if (!elegida) return `No apareció ${nombre} en Zurich.`;
  const actual = await page.$eval(`#${sel}`, (s) => s.value);
  if (actual !== elegida.valor) await recalcular(page, () => cambiar(page, `#${sel}`, elegida.valor));
  if (exacta) return null;
  return minimoAviso ?? `${nombre}: Zurich no tiene $${pedida.toLocaleString("es-MX")}; se usó ${elegida.texto}.`;
}

async function elegirPorcentaje(page, sel, pedido, nombre) {
  const ops = await opciones(page, `#${sel}`);
  const pct = (o) => aNumero(o.valor) ?? -1;
  const exacta = ops.find((o) => pct(o) === pedido);
  const cercana = exacta ?? ops.slice().sort((a, b) => Math.abs(pct(a) - pedido) - Math.abs(pct(b) - pedido))[0];
  if (!cercana) return null;
  const actual = await page.$eval(`#${sel}`, (s) => s.value);
  if (actual !== cercana.valor) await recalcular(page, () => cambiar(page, `#${sel}`, cercana.valor));
  return exacta ? null : `${nombre}: Zurich no tiene deducible de ${pedido}%; se usó ${cercana.texto}.`;
}

/** Marca o desmarca la casilla de un renglón opcional. Devuelve true si quedó como se pidió. */
async function marcar(page, id, quiero) {
  const esta = await page.$eval(`#${id}`, (c) => c.checked);
  if (esta !== quiero) await recalcular(page, () => page.click(`#${id}`));
  return (await page.$eval(`#${id}`, (c) => c.checked)) === quiero;
}

const PAQUETE = { AMPLIA: 1, LIMITADA: 2, RC: 3 };
const FORMAS = ["CONTADO", "SEMESTRAL", "TRIMESTRAL", "MENSUAL"];

/** Clave de `extras` del CRM → renglón opcional de Zurich. */
const EXTRAS = {
  AUTO_SUSTITUTO: "Auto Sustituto",
  ROBO_PARCIAL: "Robo Parcial",
  LLANTAS: "Llantas y Rines",
  RINES: "Llantas y Rines",
  AUTO_AGENCIA: "Reparación en Agencia",
  RC_CRUZADA: "Responsabilidad Civil Cruzada",
  GASTOS_TRANSPORTE_PT: "Apoyo para Pago de Transporte",
  GASTOS_TRANSPORTE_PP: "Apoyo para Pago de Transporte",
  ARRASTRE_REMOLQUE: "R.C. por Arrastre de Remolque",
};

// ───────────────────────────── cotizar ─────────────────────────────

async function cotizarAutos(page, datos, { registrar = () => {} } = {}) {
  const v = datos.vehiculo ?? {};
  const cob = datos.coberturas ?? {};
  const conductor = datos.conductor ?? {};
  const avisos = [];
  const paso = (t) => registrar(`  Zurich: ${t}`);
  const anotar = (a) => a && avisos.push(a);

  const tipo = v.tipo ?? "AUTO";
  if (tipo === "MOTO") throw new ErrorCotizacion("Zurich no cotiza motocicletas en este portal.");
  if (!conductor.fechaNacimiento || !conductor.sexo) throw new ErrorCotizacion("Zurich necesita la fecha de nacimiento y el sexo del conductor.");
  if (!conductor.codigoPostal) throw new ErrorCotizacion("Falta el código postal.");

  // 1. Búsqueda del vehículo
  paso("abriendo el cotizador");
  await page.goto(COTIZADOR, { waitUntil: "domcontentloaded", timeout: 60_000 });
  await esperar(3000);
  await revisarSesion(page);
  await page.locator("#cmbMarca").waitFor({ state: "visible", timeout: 30_000 });

  const programas = await opciones(page, "#cmbProgComers");
  const programa = (v.procedencia ?? "RESIDENTE") === "RESIDENTE" ? "TU_AUTOSEGURO" : "FRONTERIZOS";
  const prog = programas.find((o) => normalizar(o.texto).startsWith(programa.replace("_", " ")) || o.texto.startsWith(programa));
  if (prog && (await page.inputValue("#cmbProgComers")) !== prog.valor) {
    await cambiar(page, "#cmbProgComers", prog.valor);
    await esperar(2500);
  }
  const tipoZ = tipo === "AUTO" ? "1" : "2";
  if ((await page.inputValue("#cmbAutomovil")) !== tipoZ) {
    await cambiar(page, "#cmbAutomovil", tipoZ);
    await esperar(2500);
  }

  paso(`buscando ${v.anio} ${v.marca} ${v.modelo}`);
  const marcas = await esperarOpciones(page, "#cmbMarca");
  const marca = elegirMarca(marcas, v.marca ?? "");
  if (!marca) throw new ErrorCotizacion(`Zurich no tiene la marca «${v.marca}».`);
  await cambiar(page, "#cmbMarca", marca.valor);
  const submarcas = await esperarOpciones(page, "#cmbSubMarca");
  const sub = elegirTipo(submarcas, v.modelo ?? "", v.version ?? "");
  if (!sub.elegida) {
    const lista = (sub.empatadas.length ? sub.empatadas : submarcas).map((o) => o.texto).slice(0, 15).join(", ");
    throw new ErrorCotizacion(`No se encontró el modelo «${v.modelo}» de ${marca.texto} en Zurich. Modelos que tiene: ${lista}.`);
  }
  await cambiar(page, "#cmbSubMarca", sub.elegida.valor);
  const anios = await esperarOpciones(page, "#cmbModelo");
  if (!anios.some((o) => o.valor === String(v.anio))) throw new ErrorCotizacion(`Zurich no tiene ${marca.texto} ${sub.elegida.texto} ${v.anio}.`);
  await cambiar(page, "#cmbModelo", String(v.anio));
  await esperar(800);
  await page.click("#btbSubmit");
  try {
    await page.getByText("Lista de Claves Zurich").first().waitFor({ state: "visible", timeout: 30_000 });
  } catch {
    await revisarSesion(page);
    const a = await alertas(page);
    throw new ErrorCotizacion(a.length ? `Zurich dijo: «${a.join(" · ").slice(0, 200)}»` : "Zurich no mostró las versiones del vehículo.");
  }

  const claves = await page.evaluate(() =>
    [...document.querySelectorAll("a")]
      .filter((a) => /preCotizacionPoliza/.test(a.getAttribute("href") ?? ""))
      .map((a) => ({ clave: a.innerText.trim(), texto: a.closest("tr")?.innerText.replace(a.innerText, "").trim().replace(/\s+/g, " ") ?? "" }))
  );
  const { elegida: porPalabras, empatadas } = mejorOpcion(
    claves.map((c) => c.texto),
    v.version ?? "",
    { transmision: v.transmision }
  );
  const ia = await versionConIA("Zurich", claves.map((c) => c.texto), v, paso);
  if (ia.aviso) avisos.push(ia.aviso);
  const elegida = ia.elegida ?? porPalabras;
  if (!elegida) {
    const lista = (empatadas.length > 1 ? empatadas : claves.map((c) => c.texto)).slice(0, 10).join(" · ");
    throw new ErrorCotizacion(`Hay varias versiones posibles de ${marca.texto} ${sub.elegida.texto} ${v.anio} en Zurich; indica cuál: ${lista}.`);
  }
  const clave = claves.find((c) => c.texto === elegida);
  await page.getByText(clave.clave, { exact: true }).first().click();

  // 2. Pre-cotización
  paso("pre-cotización");
  await page.locator("#edad_id").waitFor({ state: "visible", timeout: 30_000 });
  await page.click((datos.tipoPersona ?? "FISICA") === "MORAL" ? "#checkPM" : "#checkPF");
  await page.fill("#edad_id", String(edad(conductor.fechaNacimiento)));
  await cambiar(page, "#genero_id", conductor.sexo === "M" ? "M" : "H");
  const valor = v.valor ?? "COMERCIAL";
  if (valor === "FACTURA") avisos.push("Zurich no tiene valor factura; se cotizó a valor comercial.");
  await cambiar(page, "#cmbEsquemaAseguramiento", valor === "CONVENIDO" ? "6" : "7");
  await page.fill("#txtCP", String(conductor.codigoPostal));
  await page.press("#txtCP", "Tab");
  await cambiar(page, "#cmbTipoUso", "1");
  if (datos.vigenciaInicio && (await page.inputValue("#fechaInicial")) !== datos.vigenciaInicio) {
    await page.evaluate((f) => {
      const e = document.querySelector("#fechaInicial");
      e.value = f;
      e.dispatchEvent(new Event("change", { bubbles: true }));
    }, datos.vigenciaInicio);
  }
  await esperar(1200);
  await page.click("#btbSubmit2");
  try {
    await page.getByText("FORMAS DE PAGO").first().waitFor({ state: "visible", timeout: 45_000 });
  } catch {
    await revisarSesion(page);
    const a = await alertas(page);
    throw new ErrorCotizacion(a.length ? `Zurich no cotizó: «${a.join(" · ").slice(0, 200)}»` : "Zurich no cotizó (revisa edad, C.P. y vigencia).");
  }
  await esperar(1500);

  // 3. Paquete y coberturas
  paso("coberturas");
  const paquete = cob.paquete ?? "AMPLIA";
  const tab = PAQUETE[paquete] ?? 1;
  const detalle = page.getByText("Detalle de Coberturas", { exact: true }).first();
  // La tabla de coberturas llega por separado y puede tardar (PC del robot, 2026-12-22: no había llegado, se leyó el
  // precio con las coberturas de fábrica y «Guardar» no avanzó). Sin tabla no hay precio confiable.
  for (let i = 0; i < 3 && !(await hayCoberturas(page, 1, i === 0 ? 0 : 20_000)); i++) {
    if (i === 0) await detalle.waitFor({ state: "visible", timeout: 20_000 }).catch(() => {});
    if (await detalle.isVisible().catch(() => false)) await detalle.click().catch(() => {});
  }
  if (!(await hayCoberturas(page, 1, 20_000))) {
    await revisarSesion(page);
    throw new ErrorCotizacion("Zurich no mostró la tabla de coberturas: no se da precio para no cotizar con coberturas distintas a las pedidas. Vuelve a intentarla.");
  }
  await esperar(1500);
  if (tab !== 1) {
    await recalcular(page, () => page.locator(`a[href='#tabs-${tab}']`).click());
    await page.locator(`#tabs-${tab}`).getByText("Prima Total").first().waitFor({ timeout: 30_000 }).catch(() => {});
    if (!(await hayCoberturas(page, tab, 20_000))) throw new ErrorCotizacion("Zurich no mostró las coberturas de ese paquete. Vuelve a intentarla.");
  }

  const fijos = [
    ["Daños Materiales", cob.deducibleDM ?? 5, "deducible"],
    ["Robo Total", cob.deducibleRT ?? 10, "deducible"],
    ["R.C. por daños a Terceros L.U.C.", cob.responsabilidadCivil, "suma"],
    ["Gastos Médicos Ocupantes (L.U.C.)", cob.gastosMedicosOcupantes, "suma"],
    ["Accidentes al Conductor y Ocupantes", cob.muerteConductor, "suma"],
  ];
  for (const [nombre, pedido, que] of fijos) {
    if (!pedido) continue;
    const r = await renglon(page, tab, nombre);
    if (!r) continue; // el paquete no la trae (p. ej. DM en Limitado)
    if (que === "deducible" && r.deducible) anotar(await elegirPorcentaje(page, r.deducible, pedido, nombre));
    if (que === "suma" && r.suma) {
      const minimo = nombre.startsWith("Gastos Médicos") && pedido < 250_000 ? "Gastos médicos ocupantes: el mínimo de Zurich es $250,000." : undefined;
      anotar(await elegirMonto(page, r.suma, pedido, nombre, minimo));
    }
  }

  const opcionales = [];
  if (cob.rcDanosOcupantes) opcionales.push(["R.C. por Daños a Ocupantes", cob.rcDanosOcupantes]);
  if (cob.rcComplementariaPersonas) avisos.push("Zurich no tiene RC complementaria de personas en este portal.");
  for (const extra of cob.extras ?? []) {
    const nombre = EXTRAS[extra];
    if (!nombre) avisos.push(`El extra «${extra}» no existe en Zurich o requiere capturar datos en el portal.`);
    else if (!opcionales.some(([n]) => n === nombre)) opcionales.push([nombre, null]);
  }
  for (const [nombre, suma] of opcionales) {
    const r = await renglon(page, tab, nombre);
    if (!r?.casilla) {
      avisos.push(`«${nombre}» no está disponible en este paquete de Zurich.`);
      continue;
    }
    if (!(await marcar(page, r.casilla, true))) {
      avisos.push(`No se pudo activar «${nombre}» en Zurich.`);
      continue;
    }
    if (suma && r.suma) anotar(await elegirMonto(page, r.suma, suma, nombre));
  }
  if (datos.notas) avisos.push(`El robot no aplica las notas escritas a mano: «${String(datos.notas).slice(0, 150)}». Revísalas.`);

  // 4. Leer la pestaña del paquete
  const leido = await page.evaluate((tab) => {
    const t = document.querySelector(`#tabs-${tab}`);
    const filaDe = (etq) => {
      for (const tr of t.querySelectorAll("tr")) if (!tr.querySelector("tr") && tr.cells[0]?.innerText.trim() === etq) return [...tr.cells].slice(1).map((c) => c.innerText.trim());
      return null;
    };
    const coberturas = [];
    for (const tr of t.querySelectorAll("tr")) {
      if (tr.querySelector("tr") || tr.cells.length < 5 || !tr.cells[1].innerText.includes(">")) continue;
      const chk = tr.querySelector("input[type=checkbox]");
      if (chk && !chk.checked) continue;
      const val = (c) => {
        const s = c.querySelector("select");
        return (s ? s.options[s.selectedIndex]?.text : c.innerText).trim().replace(/\s+/g, " ");
      };
      coberturas.push([tr.cells[1].innerText.split(">")[0].trim(), val(tr.cells[2]), val(tr.cells[3]), tr.cells[tr.cells.length - 1].innerText.trim()]);
    }
    return {
      total: filaDe("Prima Total"),
      inicial: filaDe("Inicial"),
      subsecuente: filaDe("Subsecuente"),
      neta: filaDe("Prima Neta"),
      derechos: filaDe("Derechos"),
      iva: filaDe("I.V.A"),
      descuento: (t.innerText.match(/Descuento Aplicado:\s*([\d.]+)\s*%/) || [])[1] ?? null,
      coberturas,
    };
  }, tab);

  const formaPago = datos.formaPago ?? "CONTADO";
  const i = FORMAS.indexOf(formaPago);
  const primaTotal = aNumero(leido.total?.[i]);
  if (!primaTotal) throw new ErrorCotizacion("No se pudo leer la prima total de Zurich.");
  if (formaPago !== "CONTADO" && aNumero(leido.subsecuente?.[i])) {
    avisos.push(`Primer pago ${leido.inicial[i]} y pagos subsecuentes de ${leido.subsecuente[i]}.`);
  }

  const resultado = {
    numeroCotizacion: null,
    paquete: { 1: "Amplio Zurich Autos", 2: "Limitado Zurich Autos", 3: "R.C. Zurich Autos" }[tab],
    formaPago,
    primaTotal,
    primaNeta: aNumero(leido.neta?.[i]),
    derechoPoliza: aNumero(leido.derechos?.[i]),
    iva: aNumero(leido.iva?.[i]),
    bonificacion: leido.descuento ? Number(leido.descuento) : null,
    sumaAseguradaVehiculo: null,
    otrasFormasPago: FORMAS.map((f, j) => ({ formaPago: f, primaTotal: aNumero(leido.total?.[j]) })).filter((o) => o.formaPago !== formaPago && o.primaTotal > 0),
    coberturas: leido.coberturas.slice(0, 40).map(([cobertura, suma, deducible, prima]) => ({
      cobertura,
      sumaAsegurada: suma || null,
      deducible: deducible || null,
      prima: aNumero(prima),
    })),
    avisos: [`Vehículo en Zurich: ${clave.texto} (clave ${clave.clave}).`, ...avisos].slice(0, 10),
  };

  // 5. Guardar la cotización y bajar su PDF (autorizado el 2026-12-16). Nunca «Emitir» ni «Enviar Correo».
  const guardada = await guardarConPdf(page, tab, datos, paso).catch((e) => {
    paso(`no se pudo guardar la cotización: ${e instanceof Error ? e.message.split("\n")[0] : e}`);
    return { pdf: null, folio: null };
  });
  if (guardada.folio) resultado.numeroCotizacion = guardada.folio;
  resultado.avisos = [
    ...resultado.avisos,
    guardada.folio
      ? `Cotización guardada en Zurich con folio ${guardada.folio}.`
      : guardada.aviso ?? "Precio de pantalla de Zurich; no se pudo guardar ni bajar su PDF.",
  ].slice(0, 10);
  return { resultado, pdf: guardada.pdf };
}

/**
 * Guarda la cotización en Zurich y baja su PDF (revisado en vivo el 2026-12-16, folio 58377295):
 *  - «Accidentes al Conductor» pide beneficiario: su ventana emergente solo escribe el nombre en un campo oculto
 *    («<n>|BENEFICIARIO») y en el texto #txtBeneficiario…; aquí se escribe directo el nombre del titular.
 *  - #btnGuardar<paquete> (submit name=action value=Guardar; el de al lado es «Emitir», que nunca se toca) →
 *    preGuardaCotizacionPoliza: nombre(s) y apellidos del cliente (máx. 25 c/u) → «Continuar» → aviso de éxito y
 *    «folio de cotización N». «Imprimir» abre generaPdfCotizacionPoliza en pestaña nueva: el PDF para el cliente.
 */
async function guardarConPdf(page, tab, datos, paso) {
  const titular = String(datos.conductor?.nombre ?? "").trim().toUpperCase().replace(/\s+/g, " ");
  if (!titular) {
    return { pdf: null, folio: null, aviso: "Para guardar en Zurich y bajar su PDF hace falta el nombre del conductor (titular) en la cotización." };
  }
  await page.evaluate((nombre) => {
    for (const h of document.querySelectorAll("input[type=hidden]")) {
      if (!/^\d+\|BENEFICIARIO$/.test(h.value)) continue;
      h.value = `${h.value.split("|")[0]}|${nombre.slice(0, 60)}`;
      h.closest("tr")?.querySelectorAll("[id^=txtBeneficiario]").forEach((s) => (s.textContent = nombre));
    }
  }, titular);

  paso("guardando la cotización (beneficiario: el titular)");
  const boton = page.locator(`#btnGuardar${tab}`);
  if ((await boton.getAttribute("value").catch(() => null)) !== "Guardar") throw new Error("no está el botón «Guardar»");
  await alertas(page).catch(() => []); // los de antes no cuentan
  const guardo = page.waitForURL(/preGuardaCotizacionPoliza/, { timeout: 60_000 }).then(() => true).catch(() => false);
  await boton.evaluate((b) => b.click());
  if (!(await guardo)) {
    // Se quedó en la misma pantalla (visto el 2026-12-22): se anota qué dijo Zurich, para saber qué faltó.
    const a = await alertas(page).catch(() => []);
    const enPantalla = await page
      .evaluate(() =>
        [...document.querySelectorAll(".modal, .ui-dialog, [role=dialog], .alert, .error, .has-error, .text-danger")]
          .filter((e) => e.getClientRects().length > 0)
          .map((e) => e.innerText.replace(/\s+/g, " ").trim())
          .filter(Boolean)
          .slice(0, 3)
      )
      .catch(() => []);
    await capturar(page, "ZURICH_pdf");
    throw new Error(`«Guardar» no avanzó${a.length || enPantalla.length ? `; Zurich dijo: «${[...a, ...enPantalla].join(" · ").slice(0, 180)}»` : " y Zurich no dijo por qué"} (sin PDF)`);
  }

  const moral = (datos.tipoPersona ?? "FISICA") === "MORAL";
  const partes = titular.split(" ");
  const campos = moral
    ? { "#txtRazonSocial": titular }
    : {
        "#txtNombre": (partes.length > 2 ? partes.slice(0, -2) : partes.slice(0, 1)).join(" "),
        "#txtApellidoPaterno": partes.length > 2 ? partes.at(-2) : (partes[1] ?? ""),
        "#txtApellidoMaterno": partes.length > 2 ? partes.at(-1) : "",
      };
  for (const [sel, valor] of Object.entries(campos)) {
    if (await page.locator(sel).isVisible().catch(() => false)) await page.fill(sel, valor.slice(0, 25));
  }
  await Promise.all([
    page.waitForURL(/doGuardaCotizacionPoliza/, { timeout: 60_000 }),
    page.getByRole("button", { name: "Continuar", exact: true }).first().click(),
  ]);
  await page.waitForTimeout(2000);
  const folio = ((await page.locator("body").innerText().catch(() => "")).match(/folio de cotizaci[oó]n\s*(\d+)/i) ?? [])[1] ?? null;
  if (!folio) throw new Error("Zurich no dio folio al guardar");
  paso(`cotización guardada con folio ${folio}`);
  const pdf = await pdfOriginal(page, [/^\s*Imprimir\s*$/i], { paso, nombre: "ZURICH" });
  return { pdf, folio };
}

export default {
  clave: "ZURICH",
  nombre: "Zurich",
  urlGuardia: `${PORTAL}/index`,
  mantenerCadaMin: 10,
  esperaCarga: 5000,
  estaDentro,

  /** Nivel 2: recargar el Portal de Agentes; si se cayó pero el portal nuevo sigue, reabrirlo desde ahí. */
  async mantener(page) {
    await page.goto(this.urlGuardia, { waitUntil: "domcontentloaded", timeout: 60_000 }).catch(() => {});
    await page.waitForTimeout(this.esperaCarga);
    if (await estaDentro(page)) return true;
    return abrirDesdePortalNuevo(page);
  },

  /**
   * Estando FUERA: si en la pestaña de guardia ya hay sesión del portal nuevo (alguien entró), abre el Portal
   * de Agentes desde ahí. Si la pestaña está en la pantalla de entrada, no la toca.
   */
  async reabrir(page) {
    const enNuevo = page.url().startsWith("https://miportal.zurich.com.mx/agente");
    const enViejo = page.url().startsWith(PORTAL);
    if (!enNuevo && !enViejo) return false;
    if (enNuevo && !(await page.getByText("Seguro de Daños", { exact: true }).first().isVisible().catch(() => false))) return false;
    return abrirDesdePortalNuevo(page, { navegar: enViejo });
  },

  // Nivel 3: entra al portal nuevo (miportal) y desde ahí abre el Portal de Agentes.
  camposClave: camposUsuario("Usuario del Portal de Agente"),
  entrar(page, claves) {
    return entrarConFormulario(page, this, claves, {
      urlEntrada: NUEVO,
      usuario: (p) => p.locator("input[name=username]"),
      contrasena: (p) => p.locator("input[name=password]"),
      boton: (p) => p.locator("button[type=submit]", { hasText: "Iniciar sesión" }),
      despues: (p) => abrirDesdePortalNuevo(p),
    });
  },
  cotizar: { AUTOS: cotizarAutos },
};
