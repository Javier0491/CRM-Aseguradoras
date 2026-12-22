// Mapfre — ZonAliados → «Cotiza y Emite Autos» (app Angular en zonaliados.mapfre.com.mx/cotiza_autos).
//
// Escaneado el 2026-11-25 con la sesión abierta en la ventana del robot:
//  - El enlace «Cotiza y Emite Autos» de ZonAliados lleva una llave de sesión que cambia: se lee cada vez.
//  - step1, «Datos del vehículo»: tipo (Autos/Camiones/Pickups/Motos), Residentes/No residentes, vigencia
//    (#calendar-element-vigencia, dd/mm/aaaa) y 5 select sin id propio, en orden: año, marca, descripción
//    («VERSA ADVANCE T/M»: T/A automática, T/M estándar), uso (401 particular) y valor (1 comercial, 5 factura).
//    «Continuar».
//  - «Datos del conductor»: Física/Moral, «Nombre(s)» (obligatorio), fecha de nacimiento (calendario de solo
//    lectura: setter nativo), Masculino/Femenino, «Escribe código postal» (llena estado y población solo).
//    «Cotizar» (~15 s; a veces el primer clic no hace nada) → step2.
//  - step2: pestañas PREMIUM / PLUS AMPLIO / TÚ ELIGES con su tabla de coberturas (selects de deducible y
//    sumas; en TÚ ELIGES casillas #red-checkbox-…), casilla #descuento-radio con su campo, botón «Recotizar»
//    (~18 s) y el panel «Periodos de pago» con los 3 paquetes y las 4 formas (primer pago y subsecuentes).
//  - El descuento máximo no se muestra: si se pasa, sale «Estás superando el descuento máximo aprobado»
//    (25 % el 2026-11-25, 36 % el 2026-11-18). Nunca se tocan Recargo, Promocode, Integralidad ni Cesión de
//    comisión. Nunca «Guardar», «Enviar» ni «Emitir». «Imprimir» sí, para el PDF original (autorizado el 2026-12-16).

import { ErrorCotizacion, SesionCerrada, aNumero, ddmmaaaa, esperar, mejorOpcion, normalizar } from "../lib/pagina.mjs";
import { versionConIA } from "../lib/version-ia.mjs";
import { camposUsuario, entrarConFormulario } from "../lib/entrada.mjs";
import { elegirMarca } from "../lib/vehiculo.mjs";
import { pdfOriginal } from "../lib/pdf-portal.mjs";

const ZONA = "https://zonaliados.mapfre.com.mx/zonaliados/Index.aspx";

async function estaDentro(page) {
  if (!page.url().startsWith("https://zonaliados.mapfre.com.mx/zonaliados/Index.aspx")) return false;
  // «Cerrar sesión» está en un menú escondido: se busca en el texto de la página.
  const texto = await page.evaluate(() => document.body?.innerText ?? "").catch(() => "");
  return texto.includes("Cerrar sesión") && texto.includes("ZONA DE TRABAJO");
}

// ───────────────────────────── ayudas ─────────────────────────────

const visible = (loc) => loc.filter({ visible: true }).first();
const selectN = (page, i) => page.locator("select").filter({ visible: true }).nth(i);
const opcionesN = (page, i) =>
  selectN(page, i).evaluate((s) => [...s.options].filter((o) => o.value).map((o) => ({ valor: o.value, texto: o.text.trim() })));

async function esperarOpcionesN(page, i, ms = 20_000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    const o = await opcionesN(page, i).catch(() => []);
    if (o.length) return o;
    await esperar(300);
  }
  return [];
}

/** Escribe en un input de Angular con el setter nativo (sirve para los calendarios de solo lectura). */
async function poner(page, selector, valor) {
  await page.evaluate(
    ([s, v]) => {
      const e = [...document.querySelectorAll(s)].find((x) => x.offsetParent);
      const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
      set.call(e, v);
      for (const t of ["input", "change", "blur"]) e.dispatchEvent(new Event(t, { bubbles: true }));
    },
    [selector, valor]
  );
}

/** «VERSA ADVANCE T/M» → «VERSA ADVANCE STD» para comparar transmisiones. */
const conTransmision = (t) => t.replace(/\bT\/A\b|\bCVT\b|\bAUT\.?\b/gi, " AUT ").replace(/\bT\/M\b|\bSTD\.?\b|\bMANUAL\b/gi, " STD ");

const PAQUETE = { AMPLIA: "PLUS AMPLIO", LIMITADA: "TÚ ELIGES", RC: "TÚ ELIGES" };
const COLUMNA = { PREMIUM: 1, "PLUS AMPLIO": 2, "TÚ ELIGES": 3 };
const FORMAS = { ANUAL: "CONTADO", SEMESTRAL: "SEMESTRAL", TRIMESTRAL: "TRIMESTRAL", MENSUAL: "MENSUAL" };

/** Lee el panel «Periodos de pago»: { CONTADO: {primer, subsecuente, pagos, total}, … } para la columna dada. */
async function periodos(page, columna) {
  return page.evaluate((col) => {
    const t = [...document.querySelectorAll("table")].find((x) => x.offsetParent && /PLUS AMPLIO/.test(x.rows[0]?.innerText || "") && /#/.test(x.rows[0]?.innerText || ""));
    if (!t) return null;
    const num = (s) => Number(String(s).replace(/[^0-9.]/g, "")) || 0;
    const out = {};
    let seccion = null;
    for (const tr of [...t.rows].slice(1)) {
      const celdas = [...tr.cells].map((c) => c.innerText.trim());
      if (celdas.length === 1 || (celdas.length && /^(ANUAL|SEMESTRAL|TRIMESTRAL|MENSUAL)$/.test(celdas.join(" ").trim()))) {
        seccion = celdas.join(" ").trim();
        continue;
      }
      if (!seccion || celdas.length <= col) continue;
      const pagos = celdas[0].split(/\s+/).map(Number);
      const montos = celdas[col].split(/\n+/).map(num);
      const total = montos.reduce((s, m, i) => s + m * (pagos[i] || 1), 0);
      out[seccion] = { primer: montos[0] ?? null, subsecuente: montos[1] ?? null, pagos: pagos.reduce((a, b) => a + b, 0), total: Math.round(total * 100) / 100 };
    }
    return out;
  }, columna);
}

/** Recotizar y esperar a que Mapfre responda. */
async function recotizar(page) {
  const boton = visible(page.getByRole("button", { name: "Recotizar" }));
  if (!(await boton.isVisible().catch(() => false))) {
    await esperar(1500);
    if (!(await boton.isVisible().catch(() => false))) return false;
  }
  const resp = page.waitForResponse((r) => /Recotizar/i.test(r.url()), { timeout: 60_000 }).catch(() => null);
  await boton.click();
  const r = await resp;
  await esperar(3000);
  if (!r) throw new ErrorCotizacion("Mapfre no respondió al recotizar.");
  return true;
}

/** Aplica el descuento más alto que Mapfre acepte (búsqueda binaria entre 0 y 50). */
async function descuentoMaximo(page) {
  const chk = page.locator("#descuento-radio");
  if (!(await chk.count())) return null;
  if (!(await chk.isChecked())) await chk.click();
  await esperar(600);
  await page.evaluate(() => {
    let d = document.querySelector("#descuento-radio");
    for (let i = 0; i < 6 && d && !d.querySelector("input[type=text],input[type=number]"); i++) d = d.parentElement;
    d?.querySelector("input[type=text],input[type=number]")?.setAttribute("data-zs", "descuento");
  });
  const campo = page.locator("[data-zs=descuento]");
  const aviso = () => visible(page.getByText("Estás superando el descuento máximo aprobado"));
  const probar = async (n) => {
    await campo.click();
    await campo.press("Control+a");
    await campo.pressSequentially(String(n), { delay: 40 });
    await campo.press("Tab");
    await esperar(1100);
    if (await aviso().isVisible().catch(() => false)) {
      await visible(page.getByRole("button", { name: "Aceptar" })).click();
      await esperar(500);
      return false;
    }
    return true;
  };
  let bien = 0;
  let mal = 51;
  while (mal - bien > 1) {
    const medio = Math.floor((bien + mal) / 2);
    if (await probar(medio)) bien = medio;
    else mal = medio;
  }
  await probar(bien);
  return bien;
}

/** Datos de un renglón de la tabla de coberturas visible, por nombre. */
async function renglon(page, nombre) {
  return page.evaluate((nombre) => {
    const norm = (s) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toUpperCase().replace(/\s+/g, " ").trim();
    for (const t of document.querySelectorAll("table")) {
      if (!t.offsetParent || !/Coberturas/.test(t.rows[0]?.innerText || "")) continue;
      for (const tr of t.rows) {
        if (norm(tr.cells[0]?.innerText || "") !== norm(nombre)) continue;
        const marca = (el, k) => el && el.setAttribute("data-zs", k);
        marca(tr.cells[1]?.querySelector("select"), `suma-${nombre}`);
        marca(tr.cells[2]?.querySelector("select"), `ded-${nombre}`);
        marca(tr.querySelector("input[type=checkbox]"), `chk-${nombre}`);
        return { suma: !!tr.cells[1]?.querySelector("select"), deducible: !!tr.cells[2]?.querySelector("select"), casilla: tr.querySelector("input[type=checkbox]")?.id ?? null };
      }
    }
    return null;
  }, nombre);
}

/**
 * Ojo (visto el 2026-11-25): la primera opción de cada select es un «placeholder» con valor vacío que solo
 * muestra el valor de fábrica («5 %»). Si se elige, Mapfre manda un código vacío y al recotizar responde
 * «CODIGO INEXISTENTE». Por eso: se ignoran las opciones sin valor y, si lo que se ve ya es lo pedido, no se toca.
 */
async function elegirEnSelect(page, sel, elegir) {
  const { ops, actual } = await page.locator(sel).evaluate((s) => ({
    ops: [...s.options].filter((o) => o.value !== "").map((o) => ({ valor: o.value, texto: o.text.trim() })),
    actual: (s.selectedIndex >= 0 ? s.options[s.selectedIndex] : s.options[0])?.text.trim() ?? "",
  }));
  const o = elegir(ops);
  if (!o) return null;
  if (o.texto === actual) return o;
  await page.locator(sel).selectOption(o.valor);
  await esperar(700);
  return o;
}

const montoDe = (o) => aNumero(o.texto) ?? 0;
function masCercanaArriba(ops, pedida) {
  const exacta = ops.find((o) => montoDe(o) === pedida);
  return exacta ?? ops.filter((o) => montoDe(o) >= pedida).sort((a, b) => montoDe(a) - montoDe(b))[0] ?? ops.sort((a, b) => montoDe(b) - montoDe(a))[0];
}

// ───────────────────────────── cotizar ─────────────────────────────

async function cotizarAutos(page, datos, { registrar = () => {} } = {}) {
  const v = datos.vehiculo ?? {};
  const cob = datos.coberturas ?? {};
  const conductor = datos.conductor ?? {};
  const avisos = [];
  const paso = (t) => registrar(`  Mapfre: ${t}`);

  if (!conductor.nombre) throw new ErrorCotizacion("Mapfre necesita el nombre del conductor.");
  if (!conductor.fechaNacimiento) throw new ErrorCotizacion("Mapfre necesita la fecha de nacimiento del conductor.");
  if (!conductor.codigoPostal) throw new ErrorCotizacion("Falta el código postal.");

  // 0. Entrar al cotizador desde ZonAliados (el enlace lleva una llave que cambia)
  paso("abriendo el cotizador");
  await page.goto(ZONA, { waitUntil: "domcontentloaded", timeout: 60_000 });
  await esperar(3000);
  if (!(await estaDentro(page))) throw new SesionCerrada("Mapfre pide volver a entrar.");
  const enlace = await page.evaluate(() => [...document.querySelectorAll("a")].find((a) => a.innerText.trim() === "Cotiza y Emite Autos")?.href ?? null);
  if (!enlace) throw new ErrorCotizacion("No apareció «Cotiza y Emite Autos» en ZonAliados (el portal pudo cambiar).");
  await page.goto(enlace, { waitUntil: "domcontentloaded", timeout: 60_000 });
  await visible(page.getByText("Datos del vehículo")).waitFor({ timeout: 45_000 });
  await esperar(3000);

  // 1. Datos del vehículo
  const tipo = { AUTO: "Autos", PICKUP: "Pickups", CAMION: "Camiones", MOTO: "Motos" }[v.tipo ?? "AUTO"];
  if (tipo !== "Autos") {
    await visible(page.getByText(tipo, { exact: true })).click();
    await esperar(2500);
  }
  if ((v.procedencia ?? "RESIDENTE") !== "RESIDENTE") {
    await visible(page.getByText("No residentes", { exact: true })).click();
    await esperar(2500);
  }
  if (datos.vigenciaInicio && (await page.inputValue("#calendar-element-vigencia").catch(() => "")) !== ddmmaaaa(datos.vigenciaInicio)) {
    await poner(page, "#calendar-element-vigencia", ddmmaaaa(datos.vigenciaInicio));
    await esperar(800);
  }

  paso(`buscando ${v.anio} ${v.marca} ${v.modelo}`);
  const anios = await esperarOpcionesN(page, 0);
  if (!anios.some((o) => o.valor === String(v.anio))) throw new ErrorCotizacion(`Mapfre no tiene el año ${v.anio}.`);
  await selectN(page, 0).selectOption(String(v.anio));
  const marcas = await esperarOpcionesN(page, 1);
  const marca = elegirMarca(marcas, v.marca ?? "");
  if (!marca) throw new ErrorCotizacion(`Mapfre no tiene la marca «${v.marca}» en ${v.anio}.`);
  await selectN(page, 1).selectOption(marca.valor);
  await esperar(800);
  const descripciones = await esperarOpcionesN(page, 2);
  const modelo = normalizar(v.modelo ?? "");
  const delModelo = descripciones.filter((o) => {
    const t = normalizar(o.texto);
    return t.startsWith(modelo + " ") || t === modelo || t.replace(/ /g, "").startsWith(modelo.replace(/ /g, ""));
  });
  if (!delModelo.length) {
    const lista = [...new Set(descripciones.map((o) => o.texto.split(" ")[0]))].slice(0, 20).join(", ");
    throw new ErrorCotizacion(`No se encontró el modelo «${v.modelo}» de ${marca.texto} ${v.anio} en Mapfre. Tiene: ${lista}.`);
  }
  const { elegida, empatadas } = mejorOpcion(
    delModelo.map((o) => conTransmision(o.texto)),
    `${v.version ?? ""}`,
    { transmision: v.transmision }
  );
  const ia = await versionConIA("Mapfre", delModelo.map((o) => o.texto), v, paso);
  if (ia.aviso) avisos.push(ia.aviso);
  if (!ia.elegida && !elegida && delModelo.length > 1) {
    const lista = (empatadas.length > 1 ? delModelo.filter((o) => empatadas.includes(conTransmision(o.texto))) : delModelo).map((o) => o.texto).slice(0, 10).join(" · ");
    throw new ErrorCotizacion(`Hay varias versiones posibles de ${marca.texto} ${v.modelo} ${v.anio} en Mapfre; indica cuál: ${lista}.`);
  }
  const desc = ia.elegida
    ? delModelo.find((o) => o.texto === ia.elegida)
    : elegida
      ? delModelo.find((o) => conTransmision(o.texto) === elegida)
      : delModelo[0];
  await selectN(page, 2).selectOption(desc.valor);
  await esperar(1000);
  await selectN(page, 3).selectOption("401");
  const valor = v.valor ?? "COMERCIAL";
  if (valor === "CONVENIDO") avisos.push("Mapfre no tiene valor convenido; se cotizó a valor comercial.");
  await selectN(page, 4).selectOption(valor === "FACTURA" ? "5" : "1");
  await esperar(1000);
  await visible(page.getByRole("button", { name: "Continuar" })).click();

  // 2. Datos del conductor
  paso("datos del conductor");
  const nombre = visible(page.locator("input[placeholder='Nombre(s)']"));
  await nombre.waitFor({ timeout: 30_000 });
  await visible(page.getByText((datos.tipoPersona ?? "FISICA") === "MORAL" ? "Moral" : "Física", { exact: true })).click();
  await nombre.fill(String(conductor.nombre).slice(0, 30));
  await poner(page, "#calendar-element-nacimientoconductor", ddmmaaaa(conductor.fechaNacimiento));
  await esperar(800);
  if (conductor.sexo) await visible(page.getByText(conductor.sexo === "M" ? "Femenino" : "Masculino", { exact: true })).click();
  const cp = visible(page.locator("input[placeholder='Escribe código postal']"));
  await cp.click();
  await cp.fill("");
  await cp.pressSequentially(String(conductor.codigoPostal), { delay: 80 });
  await esperar(4500);

  paso("cotizando (~15 s)");
  // Solo se vuelve a presionar si el primer clic ni siquiera mandó la petición: si se presiona mientras
  // Mapfre trabaja, crea la cotización dos veces y responde «CODIGO EXISTENTE».
  for (let intento = 0; intento < 2 && !page.url().includes("/step2"); intento++) {
    const pidio = page.waitForRequest((r) => /OfertaComercial/.test(r.url()), { timeout: 8000 }).catch(() => null);
    await visible(page.getByRole("button", { name: "Cotizar", exact: true })).click();
    if (!(await pidio)) continue;
    for (let i = 0; i < 120 && !page.url().includes("/step2"); i++) {
      await esperar(500);
      if (await visible(page.getByText("Error - Cotización")).isVisible().catch(() => false)) {
        const detalle = await page.evaluate(() => [...document.querySelectorAll("[role=dialog], .cdk-overlay-pane, .modal")].map((e) => e.innerText).join(" ").replace(/\s+/g, " ").slice(0, 220));
        throw new ErrorCotizacion(`Mapfre respondió con error: «${detalle}»`);
      }
    }
    break;
  }
  if (!page.url().includes("/step2")) {
    const a = await page.evaluate(() => (window.__alertas ?? []).join(" · "));
    throw new ErrorCotizacion(a ? `Mapfre no cotizó: «${a.slice(0, 200)}»` : "Mapfre no cotizó (revisa el C.P. y los datos del conductor).");
  }
  await visible(page.getByText("Periodos de pago")).waitFor({ timeout: 30_000 });
  await esperar(3000);

  // 3. Paquete y coberturas
  paso("coberturas");
  const paquete = cob.paquete ?? "AMPLIA";
  const pestaña = PAQUETE[paquete];
  await visible(page.getByText(pestaña, { exact: true })).click();
  await esperar(2500);
  const anotar = (a) => a && avisos.push(a);

  if (pestaña === "TÚ ELIGES") {
    // Limitada: sin daños materiales. RC: sin daños materiales ni robo total. Con accidentes al conductor.
    const casillas = { "red-checkbox-daniosMateriales": false, "red-checkbox-roboTotal": paquete !== "RC", "red-checkbox-accidenteConductor": true };
    for (const [id, quiero] of Object.entries(casillas)) {
      const c = page.locator(`#${id}`);
      if (!(await c.count())) continue;
      if ((await c.isChecked()) !== quiero) await c.click();
      await esperar(800);
      // Al marcar accidentes al conductor sale «Cláusula Accidentes al Conductor» (Sí marcado): se acepta.
      const clausula = visible(page.getByText("Cláusula Accidentes al Conductor", { exact: false }));
      if (await clausula.isVisible().catch(() => false)) {
        await visible(page.getByRole("button", { name: "Aceptar" })).click();
        await esperar(800);
      }
      if ((await c.isChecked()) !== quiero) throw new ErrorCotizacion(`Mapfre no dejó armar el paquete ${paquete.toLowerCase()} en «Tú eliges».`);
    }
  }

  const pct = (o) => aNumero(o.texto) ?? -1;
  for (const [nombre, pedido] of [["Daños Materiales", cob.deducibleDM ?? 5], ["Robo Total", cob.deducibleRT ?? 10]]) {
    const r = await renglon(page, nombre);
    if (!r?.deducible) continue;
    const o = await elegirEnSelect(page, `[data-zs="ded-${nombre}"]`, (ops) => ops.find((x) => pct(x) === pedido) ?? ops.slice().sort((a, b) => Math.abs(pct(a) - pedido) - Math.abs(pct(b) - pedido))[0]);
    if (o && pct(o) !== pedido) avisos.push(`${nombre}: Mapfre no tiene deducible de ${pedido}%; se usó ${o.texto}.`);
  }
  if (cob.responsabilidadCivil) {
    const mitad = Math.round(cob.responsabilidadCivil / 2);
    for (const nombre of ["Responsabilidad Civil Bienes", "Responsabilidad Civil Personas"]) {
      const r = await renglon(page, nombre);
      if (!r?.suma) continue;
      const o = await elegirEnSelect(page, `[data-zs="suma-${nombre}"]`, (ops) => masCercanaArriba(ops, mitad));
      if (o && montoDe(o) !== mitad) anotar(`${nombre}: Mapfre no tiene $${mitad.toLocaleString("es-MX")}; se usó ${o.texto}.`);
    }
    avisos.push(`Mapfre separa la RC en bienes y personas: $${(cob.responsabilidadCivil / 2).toLocaleString("es-MX")} en cada una.`);
  }
  if (cob.gastosMedicosOcupantes) {
    const r = await renglon(page, "Gastos Médicos");
    if (r?.suma) {
      const o = await elegirEnSelect(page, `[data-zs="suma-Gastos Médicos"]`, (ops) => masCercanaArriba(ops, cob.gastosMedicosOcupantes));
      if (o && montoDe(o) !== cob.gastosMedicosOcupantes) anotar(`Gastos médicos: Mapfre no tiene $${cob.gastosMedicosOcupantes.toLocaleString("es-MX")}; se usó ${o.texto}.`);
    }
  }
  if (cob.muerteConductor && cob.muerteConductor !== 100_000) avisos.push("Mapfre tiene accidentes al conductor fijo en $100,000.");
  if (cob.rcDanosOcupantes) avisos.push("Mapfre no tiene RC por daños a ocupantes en este cotizador.");
  if (cob.rcComplementariaPersonas) avisos.push("Mapfre no tiene RC complementaria de personas en este cotizador.");
  const incluidos = { AUTO_SUSTITUTO: "Auto Sustituto", ROBO_PARCIAL: "Robo Parcial", AUTO_AGENCIA: "Reparación en Agencia" };
  const casillaExtra = { ROBO_PARCIAL: "red-checkbox-roboParcial", AUTO_AGENCIA: "red-checkbox-reparacionAgencia" };
  for (const extra of cob.extras ?? []) {
    if (pestaña === "PLUS AMPLIO" && incluidos[extra]) continue; // ya viene en Plus Amplio
    const id = casillaExtra[extra];
    if (pestaña === "TÚ ELIGES" && id && (await page.locator(`#${id}`).count())) {
      if (!(await page.locator(`#${id}`).isChecked())) await page.locator(`#${id}`).click();
      await esperar(600);
      continue;
    }
    avisos.push(`El extra «${extra}» no se puede agregar en Mapfre con el robot.`);
  }
  if (datos.notas) avisos.push(`El robot no aplica las notas escritas a mano: «${String(datos.notas).slice(0, 150)}». Revísalas.`);

  let bonificacion = null;
  if (cob.bonificacionMaxima !== false) {
    bonificacion = await descuentoMaximo(page);
    if (bonificacion !== null) avisos.push(`Mapfre con ${bonificacion} % de descuento (el máximo que aceptó hoy).`);
  }
  paso("recotizando (~20 s)");
  if (!(await recotizar(page))) paso("no apareció «Recotizar»");

  // 4. Leer
  const col = COLUMNA[pestaña];
  const p = await periodos(page, col);
  if (!p) throw new ErrorCotizacion("No se pudo leer «Periodos de pago» de Mapfre.");
  const formaPago = datos.formaPago ?? "CONTADO";
  const porForma = Object.fromEntries(Object.entries(p).map(([k, x]) => [FORMAS[k], x]));
  const elegidaPago = porForma[formaPago];
  if (!elegidaPago?.total) throw new ErrorCotizacion("No se pudo leer la prima de Mapfre.");
  if (formaPago !== "CONTADO" && elegidaPago.subsecuente) {
    avisos.push(`Primer pago $${elegidaPago.primer.toLocaleString("es-MX")} y ${elegidaPago.pagos - 1} pagos de $${elegidaPago.subsecuente.toLocaleString("es-MX")}.`);
  }
  const coberturas = await page.evaluate(() => {
    const out = [];
    for (const t of document.querySelectorAll("table")) {
      if (!t.offsetParent || !/Coberturas/.test(t.rows[0]?.innerText || "")) continue;
      for (const tr of t.rows) {
        const c = [...tr.cells];
        if (c.length < 4 || /^Coberturas/.test(c[0].innerText.trim())) continue;
        const chk = c[3].querySelector("input[type=checkbox]");
        const incluida = chk ? chk.checked : !!c[3].querySelector("svg,img");
        if (!incluida) continue;
        const val = (x) => {
          const s = x.querySelector("select");
          const i = x.querySelector("input:not([type=checkbox])");
          return String((s ? s.options[s.selectedIndex]?.text : i ? i.value : x.innerText) ?? "").trim();
        };
        out.push({ cobertura: c[0].innerText.trim(), sumaAsegurada: val(c[1]) || null, deducible: val(c[2]) || null, prima: null });
      }
    }
    return out;
  });
  // PDF original (autorizado el 2026-12-16): «Imprimir» de la cotización. Nunca «Enviar» ni «Emitir».
  const pdf = await pdfOriginal(page, [/^\s*Imprimir\s*$/i], { paso, nombre: "MAPFRE" });
  if (!pdf) avisos.push("Precio de pantalla de Mapfre; no se pudo bajar su PDF.");

  return {
    resultado: {
      numeroCotizacion: null,
      paquete: pestaña === "PLUS AMPLIO" ? "Plus Amplio" : `Tú Eliges (${paquete === "RC" ? "RC" : "Limitada"})`,
      formaPago,
      primaTotal: elegidaPago.total,
      primaNeta: null,
      derechoPoliza: null,
      iva: null,
      bonificacion,
      sumaAseguradaVehiculo: null,
      otrasFormasPago: Object.entries(porForma).filter(([f, x]) => f !== formaPago && x?.total > 0).map(([f, x]) => ({ formaPago: f, primaTotal: x.total })),
      coberturas: coberturas.slice(0, 40),
      avisos: [`Vehículo en Mapfre: ${marca.texto} ${desc.texto} ${v.anio}.`, ...avisos].slice(0, 10),
    },
    pdf,
  };
}

export default {
  clave: "MAPFRE",
  nombre: "Mapfre",
  urlGuardia: ZONA,
  mantenerCadaMin: 10,
  esperaCarga: 5000,
  estaDentro,
  async mantener(page) {
    await page.goto(ZONA, { waitUntil: "domcontentloaded", timeout: 60_000 }).catch(() => {});
    await page.waitForTimeout(this.esperaCarga);
    return estaDentro(page);
  },
  camposClave: camposUsuario("Usuario de ZonAliados"),
  entrar(page, claves) {
    return entrarConFormulario(page, this, claves, {
      urlEntrada: "https://zonaliados.mapfre.com.mx/zonaliados/Login.aspx",
      estorbos: [(p) => p.locator("input[type=button][value=Aceptar]").filter({ visible: true })],
      usuario: (p) => p.locator("#txtUsuario"),
      contrasena: (p) => p.locator("#txtPassword"),
      boton: (p) => p.locator("#butIngresar"),
    });
  },
  cotizar: { AUTOS: cotizarAutos },
};
