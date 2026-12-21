// GNP — «Cotizador GMM Tarifa Actual» (gmm-cotizadorunico.gnp.com.mx), Planes Individuales, Seguro Médico GNP
// Personaliza Fija. Lo usa portales/gnp.mjs para `cotizar.GMM`.
//
// Escaneado el 2026-12-02 con la sesión abierta en la ventana del robot:
//  - Tablero del Portal de Intermediarios (/home/dashboard) → «Cotizador GMM Tarifa Actual». El cotizador llega en un
//    iframe de otro dominio; su dirección lleva datos del agente (NUNCA se imprime ni se guarda) y se abre en pestaña
//    propia. Ahí: «Fuerza Productora Regular» (button#NOP0002000) → menú «Planes Individuales».
//  - Formulario en React con Material UI: cada menú es un `div[role=button]` con id tipo «6#24» que abre una lista
//    `[role=option]`; las secciones (Titular, Familiares, Plan, Coberturas) son acordeones que hay que abrir para
//    tocar sus campos. Los familiares se agregan con el botón `aria-label=add`, que sólo aparece cuando el último
//    familiar ya tiene edad; cada tarjeta repite los mismos ids (se toma el n-ésimo `input[name=edad]`).
//  - «Cotizar» hace POST /orquestador-cotizador/generar-cotizacion. Su JSON trae las 4 formas de pago (1 anual,
//    2 semestral, 3 trimestral, 4 mensual) con prima base, recargo, derechos, IVA, total y parcialidad, por póliza y
//    por asegurado, y la prima de cada cobertura opcional. De ahí se lee todo. También trae comisiones: NO se reportan.
//  - Tipo de plan «Internacional» es otro producto (planes VIP, Vínculo Mundial… en dólares): no se cotiza aquí.
//  - Prueba: H 49, M 46, M 16, H 12; C.P. 45110; valores de fábrica (tabulador B, suma $174,900,000, deducible
//    $21,000, coaseguro 10 %, acceso Esencial, con emergencia en el extranjero, cero deducible por accidente y
//    ampliación hospitalaria) → $148,636.20 anual (igual que el 2026-11-18).
//  - PDF (revisado en vivo el 2026-12-21, cotizaciones 10322368 y 10322447): en el paso 2 («Elige») la tarjeta
//    «Propuesta 1» tiene un menú con la forma de pago (Anual/Semestral/Trimestral/Mensual) y el botón «Ver formato de
//    cotización». Ese botón guarda la cotización (POST persisteCotizaciones-gmm/guardaCotizacion, da número) y abre un
//    diálogo «Formato Cotización N» con `object[data^=blob:]` = el PDF (6 páginas, ~2 MB: precio de la forma de pago
//    elegida, coberturas, asistencias, exclusiones y desglose; sin comisiones). A veces responde «Network Error» la
//    primera vez: se da «Aceptar» y se vuelve a pedir. El diálogo tiene «send» (correo) y «download»: nunca se tocan;
//    se cierra con aria-label=close.
//  - Nunca «Guardar», «Ver formato de comisión», «Agregar Cotización» ni «Mis cotizaciones».

import { ErrorCotizacion, SesionCerrada, edad, esperar } from "../lib/pagina.mjs";
import { esPdf } from "../lib/pdf-portal.mjs";

const PORTAL = "https://portalintermediarios.gnp.com.mx";

const TABULADOR = { ALTO: "A", MEDIO: "B", BASICO: "C", ECONOMICO: "D" };
const ACCESO = { ALTO: "Amplio", MEDIO: "Esencial", BASICO: "Esencial", ECONOMICO: "Esencial" };
const FORMA = { 1: "CONTADO", 2: "SEMESTRAL", 3: "TRIMESTRAL", 4: "MENSUAL" };
// Coberturas opcionales de la sección «Coberturas» (name del checkbox) ↔ clave del CRM. Las que no están en el CRM
// (ampliación hospitalaria, cláusula familiar, alta tecnología) se desmarcan.
const OPCIONAL = {
  "emergenciaExtranjero-3": "EMERGENCIA_EXTRANJERO",
  "ceroDeducibleAccidente-4": "REDUCCION_DEDUCIBLE",
  "enfermedadesCatastroficasExtra-5": "CATASTROFICAS_EXTRANJERO",
  "saludFamiliar-11": null,
  "ampliacionHospNacional-39": null,
  "medicinaVanguardia-42": null,
};
const SIN_EQUIVALENTE = ["DENTAL", "VISION", "PROTECCION_GARANTIZADA", "ESTUDIANTES_EXTRANJERO"];

const pesos = (n) => `$${Number(n).toLocaleString("es-MX", { maximumFractionDigits: 2 })}`;
const redondo = (n) => (n === null || n === undefined || Number.isNaN(Number(n)) ? null : Math.round(Number(n) * 100) / 100);
const numero = (t) => Number(String(t).replace(/[^\d.]/g, ""));

/** Tablero → «Cotizador GMM Tarifa Actual» y devuelve la dirección del marco (lleva datos del agente: no se imprime). */
async function direccionCotizador(page, estaDentro) {
  await page.goto(`${PORTAL}/home/dashboard`, { waitUntil: "domcontentloaded", timeout: 60_000 }).catch(() => {});
  await page.waitForTimeout(8000);
  if (!(await estaDentro(page))) throw new SesionCerrada("GNP pide volver a entrar al Portal de Intermediarios.");
  const enlace = page.getByText("Cotizador GMM Tarifa Actual", { exact: true }).first();
  if (!(await enlace.isVisible().catch(() => false))) return null;
  await enlace.click();
  for (let i = 0; i < 30; i++) {
    await page.waitForTimeout(1000);
    const src = await page
      .evaluate(() => [...document.querySelectorAll("iframe")].find((f) => f.offsetWidth > 400 && /^https:\/\/gmm-/.test(f.src))?.src ?? null)
      .catch(() => null);
    if (src) return src;
  }
  return null;
}

/** Abre el cotizador en pestaña propia y llega al formulario de Planes Individuales. */
async function abrirCotizador(page, estaDentro) {
  // A veces el formulario no termina de cargar: se repite todo el camino una vez.
  try {
    return await abrirCotizadorUnaVez(page, estaDentro);
  } catch (e) {
    if (e instanceof SesionCerrada || e instanceof ErrorCotizacion) throw e;
    return abrirCotizadorUnaVez(page, estaDentro);
  }
}

async function abrirCotizadorUnaVez(page, estaDentro) {
  let src = null;
  for (let intento = 0; intento < 2 && !src; intento++) src = await direccionCotizador(page, estaDentro);
  if (!src) throw new ErrorCotizacion("El cotizador de gastos médicos de GNP no cargó en el portal.");

  const q = await page.context().newPage();
  q.on("dialog", (d) => d.dismiss().catch(() => {}));
  try {
    await q.goto(src, { waitUntil: "domcontentloaded", timeout: 60_000 });
    await q.locator("button#NOP0002000").waitFor({ state: "visible", timeout: 60_000 });
    await q.waitForTimeout(1000);
    await q.locator("button#NOP0002000").click();
    await q.getByRole("menuitem", { name: /Planes Individuales/ }).click({ timeout: 15_000 });
    await q.locator("input[name=edad]").first().waitFor({ state: "attached", timeout: 60_000 });
    await q.waitForTimeout(2000);
  } catch (e) {
    const etapa = (await q.locator("button#NOP0002000").isVisible().catch(() => false)) ? "el menú Planes Individuales" : "la pantalla de negocio";
    await q.close().catch(() => {});
    throw new Error(`No abrió ${etapa} de GNP: ${e.message.split("\n")[0]}`);
  }
  return q;
}

const NOMBRE_FORMA = { CONTADO: "Anual", SEMESTRAL: "Semestral", TRIMESTRAL: "Trimestral", MENSUAL: "Mensual" };

/**
 * «Ver formato de cotización» de la Propuesta 1, con la forma de pago pedida. Devuelve { folio, pdf } (pdf = Buffer) o
 * { folio: null, pdf: null, motivo } si no se pudo. Nunca «Ver formato de comisión», «send» ni «download».
 */
async function formatoCotizacion(q, formaPago, paso) {
  try {
    const nombre = NOMBRE_FORMA[formaPago] ?? "Anual";
    if (nombre !== "Anual") {
      await q.getByRole("button", { name: /^\s*Anual\s*$/ }).first().click({ timeout: 10_000 });
      await q.getByRole("menuitem", { name: nombre, exact: true }).click({ timeout: 10_000 });
      await q.waitForTimeout(1500);
    }
    const ver = q.getByRole("button", { name: /Ver\s+formato\s+de\s+cotizaci/i }).first();
    for (let intento = 1; intento <= 2; intento++) {
      await ver.click({ timeout: 10_000 });
      let estado = null;
      for (let i = 0; i < 120 && !estado; i++) {
        await q.waitForTimeout(500);
        estado = await q
          .evaluate(() => {
            const d = document.querySelector("[role=dialog]");
            if (!d) return null;
            if (d.querySelector("object[data^='blob:']")) return "pdf";
            return /\bError\b/.test(d.innerText) ? "error" : null;
          })
          .catch(() => null);
      }
      if (estado === "error") {
        paso(`«Ver formato de cotización» dio error (intento ${intento})`);
        await q.locator("[role=dialog] button", { hasText: /Aceptar/ }).first().click({ timeout: 5000 }).catch(() => {});
        await q.waitForTimeout(1500);
        continue;
      }
      if (estado !== "pdf") return { folio: null, pdf: null, motivo: "GNP no abrió el formato de cotización." };
      const leido = await q.evaluate(async () => {
        const d = document.querySelector("[role=dialog]");
        const folio = (d.innerText.match(/Formato Cotizaci[oó]n\s+(\d+)/i) ?? [])[1] ?? null;
        const o = d.querySelector("object[data^='blob:']");
        const bytes = new Uint8Array(await fetch(o.data).then((r) => r.arrayBuffer()));
        let bin = "";
        for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
        return { folio, b64: btoa(bin) };
      });
      await q.locator("[role=dialog] button[aria-label=close]").first().click({ timeout: 5000 }).catch(() => {});
      const pdf = Buffer.from(leido.b64, "base64");
      if (!esPdf(pdf)) return { folio: leido.folio, pdf: null, motivo: "El formato de GNP no es un PDF válido o pesa más de 4 MB." };
      paso(`PDF de GNP: cotización ${leido.folio}, ${Math.round(pdf.length / 1024)} KB`);
      return { folio: leido.folio, pdf };
    }
    return { folio: null, pdf: null, motivo: "GNP respondió «Network Error» al generar el formato." };
  } catch (e) {
    return { folio: null, pdf: null, motivo: `No se pudo bajar el formato de GNP (${e instanceof Error ? e.message.split("\n")[0].slice(0, 100) : e}).` };
  }
}

/** Abre un acordeón por el texto de su encabezado si está cerrado. */
async function abrirSeccion(q, re) {
  const h = q.locator("#panel1bh-header").filter({ hasText: re }).first();
  if ((await h.getAttribute("aria-expanded")) !== "true") {
    await h.click();
    await q.waitForTimeout(800);
  }
}

/** Opciones de un menú MUI (abre la lista, la lee y la cierra). */
async function opcionesDe(q, id) {
  await q.locator(`[id='${id}']`).click();
  await q.locator("[role=option]").first().waitFor({ timeout: 10_000 });
  const ops = await q.locator("[role=option]").allInnerTexts();
  await q.keyboard.press("Escape");
  await q.waitForTimeout(400);
  return ops.map((t) => t.trim());
}

/** Elige una opción de un menú MUI por su texto exacto y comprueba que quedó. */
async function elegir(q, id, texto) {
  const sel = q.locator(`[id='${id}']`);
  if ((await sel.innerText()).trim() === texto) return;
  await sel.click();
  await q.getByRole("option", { name: texto, exact: true }).click({ timeout: 10_000 });
  await q.waitForTimeout(1000);
  const quedo = (await sel.innerText()).trim();
  if (quedo !== texto) throw new Error(`GNP no dejó «${texto}» en ${id} (quedó «${quedo}»).`);
}

/** Escribe en un input con teclado real (React no ve los cambios por JavaScript). */
async function escribir(q, input, valor) {
  await input.click();
  await q.keyboard.press("Control+A");
  await q.keyboard.press("Backspace");
  await q.keyboard.type(String(valor), { delay: 30 });
  await q.keyboard.press("Tab");
}

/** Marca o desmarca una casilla MUI por su name. Devuelve si quedó como se pidió. */
async function casilla(q, name, marcar, n = 0) {
  const c = q.locator(`input[type=checkbox][name='${name}']`).nth(n);
  if (!(await c.count())) return false;
  if ((await c.isChecked()) !== marcar) {
    await c.click({ force: true });
    await q.waitForTimeout(600);
  }
  return (await c.isChecked()) === marcar;
}

/** Mensajes de validación visibles (texto de ayuda en rojo o ventana de aviso). */
async function mensajesError(q) {
  return q
    .evaluate(() =>
      [...document.querySelectorAll(".Mui-error.MuiFormHelperText-root, .MuiDialog-root .MuiDialogContent-root, .MuiSnackbar-root, [role=alert]")]
        .filter((e) => e.offsetParent || e.closest(".MuiDialog-root"))
        .map((e) => e.innerText.replace(/\s+/g, " ").trim())
        .filter(Boolean),
    )
    .then((a) => [...new Set(a)])
    .catch(() => []);
}

export async function cotizarGMM(page, datos, { registrar } = {}, { estaDentro }) {
  const paso = (m) => registrar?.(`  GNP GMM: ${m}`);
  const avisos = [];

  if (datos.plan === "INTERNACIONAL") {
    throw new ErrorCotizacion("GNP cotiza los planes internacionales en dólares con otros productos (VIP, Vínculo Mundial…): el robot no los cotiza. Pide nivel Alto para Personaliza Fija con emergencia en el extranjero, o cotízalo a mano.");
  }
  const asegurados = datos.asegurados ?? [];
  const titular = asegurados[0];
  if (!titular?.fechaNacimiento) throw new ErrorCotizacion("Falta la fecha de nacimiento del titular.");
  const familiares = asegurados.slice(1);
  if (familiares.length > 6) throw new ErrorCotizacion("GNP acepta hasta 6 familiares además del titular.");
  if (!/^\d{5}$/.test(String(datos.codigoPostal ?? ""))) throw new ErrorCotizacion("GNP pide el código postal del titular.");
  const nivel = TABULADOR[datos.plan] ? datos.plan : "MEDIO";
  if (!TABULADOR[datos.plan]) avisos.push(`Nivel «${datos.plan}» sin equivalente en GNP; se cotizó tabulador B.`);

  const q = await abrirCotizador(page, estaDentro);
  try {
    paso("cotizador abierto");
    // Por si el formulario recuerda datos de otra cotización.
    const borrar = q.locator("#btn1borrardatos");
    if (await borrar.isVisible().catch(() => false)) {
      await borrar.click();
      await q.waitForTimeout(1500);
      const si = q.getByRole("button", { name: /^(S[ií]|Aceptar|Borrar)$/i }).last();
      if (await si.isVisible().catch(() => false)) await si.click();
      await q.waitForTimeout(1500);
    }

    // Tipo de plan y plan (Nacional, Personaliza Fija).
    await elegir(q, "1#18#1#1", "Nacional");
    const planSel = q.locator("[id^='1#18#1#1#']").first();
    if ((await planSel.innerText()).trim() !== "Seguro Médico GNP Personaliza Fija") {
      await planSel.click();
      await q.getByRole("option", { name: "Seguro Médico GNP Personaliza Fija", exact: true }).click({ timeout: 10_000 });
      await q.waitForTimeout(1500);
    }

    // Titular: género, edad y C.P. Nunca «Contratante».
    await abrirSeccion(q, /^\s*Titular/);
    await elegir(q, "2#7", titular.sexo === "M" ? "Femenino" : "Masculino");
    await escribir(q, q.locator("input[name=edad]").first(), edad(titular.fechaNacimiento));
    await escribir(q, q.locator("input[name=cp]").first(), datos.codigoPostal);
    await q.waitForTimeout(1500);
    const pideMuerte = (datos.adicionales ?? []).includes("MUERTE_ACCIDENTAL");
    if (!(await casilla(q, "respaldoFallecimiento-6", pideMuerte, 0)) && pideMuerte) avisos.push("GNP no dejó contratar «Respaldo por Fallecimiento».");
    for (const n of ["respaldoHospitalario-7", "maternidadPlusNueva-38", "atencionExtranjero-41"]) await casilla(q, n, false, 0);

    // Familiares: una tarjeta por persona (edad y género; el C.P. lo copia del titular).
    if (familiares.length) {
      await abrirSeccion(q, /^\s*Familiares/);
      const edades = q.locator("input[name=edad]");
      const generos = q.locator("div[role=button]:has(+ input[name=sexo])");
      for (const [i, f] of familiares.entries()) {
        if ((await edades.count()) < i + 2) {
          const add = q.locator("button[aria-label=add]");
          await add.waitFor({ state: "visible", timeout: 15_000 });
          await add.click();
          for (let k = 0; k < 20 && (await edades.count()) < i + 2; k++) await esperar(300);
        }
        await escribir(q, edades.nth(i + 1), edad(f.fechaNacimiento));
        const g = generos.nth(i + 1);
        const texto = f.sexo === "H" ? "Masculino" : "Femenino";
        if ((await g.innerText()).trim() !== texto) {
          await g.click();
          await q.getByRole("option", { name: texto, exact: true }).click({ timeout: 10_000 });
          await q.waitForTimeout(800);
        }
      }
      const cps = await Promise.all((await q.locator("input[name=cp]").all()).map((x) => x.inputValue()));
      for (const [i, cp] of cps.entries()) if (i > 0 && !cp) await escribir(q, q.locator("input[name=cp]").nth(i), datos.codigoPostal);
      paso(`${familiares.length} familiares`);
    }
    const n = await q.locator("input[name=edad]").count();
    if (n !== asegurados.length) throw new Error(`GNP quedó con ${n} personas y se pidieron ${asegurados.length}.`);

    // Plan: tabulador, suma, deducible, acceso hospitalario y coaseguro.
    await abrirSeccion(q, /^\s*Plan - /);
    await elegir(q, "6#24", TABULADOR[nivel]);
    const cercano = (ops, buscado) => ops.reduce((m, o) => (Math.abs(numero(o) - buscado) < Math.abs(numero(m) - buscado) ? o : m));
    if (datos.sumaAsegurada) {
      const o = cercano(await opcionesDe(q, "6#25#1#26"), datos.sumaAsegurada);
      await elegir(q, "6#25#1#26", o);
      if (numero(o) !== datos.sumaAsegurada) avisos.push(`Suma asegurada GNP: ${pesos(numero(o))} (se pidió ${pesos(datos.sumaAsegurada)}).`);
    }
    if (datos.deducible) {
      const o = cercano(await opcionesDe(q, "6#25#1#27"), datos.deducible);
      await elegir(q, "6#25#1#27", o);
      if (numero(o) !== datos.deducible) avisos.push(`GNP no tiene deducible de ${pesos(datos.deducible)}; se cotizó con ${pesos(numero(o))}.`);
    }
    if (await q.locator("[id='6#79']").isVisible().catch(() => false)) await elegir(q, "6#79", ACCESO[nivel]);
    if (datos.coaseguro !== null && datos.coaseguro !== undefined) {
      const o = cercano(await opcionesDe(q, "6#29"), datos.coaseguro);
      await elegir(q, "6#29", o);
      if (numero(o) !== datos.coaseguro) avisos.push(`GNP no tiene coaseguro de ${datos.coaseguro} %; se cotizó con ${o}.`);
    }
    const plan = {
      tabulador: (await q.locator("[id='6#24']").innerText()).trim(),
      suma: numero(await q.locator("[id='6#25#1#26']").innerText()),
      deducible: numero(await q.locator("[id='6#25#1#27']").innerText()),
      acceso: (await q.locator("[id='6#79']").innerText().catch(() => "")).trim(),
      coaseguro: (await q.locator("[id='6#29']").innerText()).trim(),
    };

    // Coberturas opcionales: sólo las pedidas (GNP trae varias marcadas de fábrica).
    await abrirSeccion(q, /^\s*Coberturas/);
    const pedidos = new Set(datos.adicionales ?? []);
    for (const [name, clave] of Object.entries(OPCIONAL)) {
      const quiere = clave ? pedidos.has(clave) : false;
      if (!(await casilla(q, name, quiere))) {
        const etiqueta = await q.locator(`label:has(input[name='${name}'])`).innerText().catch(() => name);
        avisos.push(quiere ? `GNP no dejó contratar «${etiqueta.trim()}».` : `GNP incluye «${etiqueta.trim()}» y no deja quitarla.`);
      }
    }
    for (const c of pedidos) if (SIN_EQUIVALENTE.includes(c)) avisos.push(`GNP no tiene el adicional «${c}» en Personaliza Fija; no va incluido.`);
    paso(`plan ${JSON.stringify(plan)}`);

    // Cotizar y leer la respuesta del servidor.
    const respuesta = q.waitForResponse((r) => /generar-cotizacion/.test(r.url()) && r.request().method() === "POST", { timeout: 60_000 });
    await q.locator("#button-Cotizar").click();
    const r = await Promise.race([respuesta, esperar(8000).then(() => null)]);
    let resp = r;
    if (!resp) {
      const errores = await mensajesError(q);
      if (errores.length) throw new ErrorCotizacion(`GNP no cotizó: «${errores.join(" / ").slice(0, 200)}».`);
      resp = await respuesta.catch(() => null);
    }
    if (!resp) throw new Error("GNP no respondió al cotizar.");
    const json = await resp.json().catch(() => null);
    const formas = json?.motorDinamicoResponse?.formasPago;
    if (!resp.ok() || !Array.isArray(formas) || !formas.length) {
      const errores = await mensajesError(q);
      const msg = errores.join(" / ") || json?.mensaje || json?.message || `respuesta ${resp.status()}`;
      throw new ErrorCotizacion(`GNP no cotizó: «${String(msg).slice(0, 200)}».`);
    }

    const formaPago = Object.values(FORMA).includes(datos.formaPago) ? datos.formaPago : "CONTADO";
    const porForma = Object.fromEntries(formas.map((f) => [FORMA[f.idFormaPago], f.detalleFormaPago]));
    const d = porForma[formaPago];
    if (!d) throw new Error(`GNP no devolvió la forma de pago ${formaPago}.`);
    paso(`prima total ${d.primaTotal}`);

    const deducibleTexto = `${pesos(plan.deducible)} · coaseguro ${plan.coaseguro}`;
    const personas = d.asegurados ?? [];
    const opcionales = new Map();
    for (const a of personas) {
      for (const c of a.coberturas ?? []) {
        if (/^B[aá]sica/i.test(c.nombreCobertura)) continue;
        opcionales.set(c.nombreCobertura, (opcionales.get(c.nombreCobertura) ?? 0) + Number(c.primaCobertura ?? 0));
      }
    }
    const coberturas = [
      ...personas.map((a, i) => ({
        cobertura: `${i === 0 ? "Titular" : `Familiar ${i}`} ${a.genero === 1 ? "M" : "H"} ${a.edad}`,
        sumaAsegurada: pesos(plan.suma),
        deducible: deducibleTexto,
        prima: redondo(a.primaTotal),
      })),
      ...[...opcionales].map(([nombre, prima]) => ({ cobertura: nombre, sumaAsegurada: null, deducible: null, prima: redondo(prima) })),
    ];
    if (d.recargoPagoFraccionado) avisos.push(`Incluye ${pesos(redondo(d.recargoPagoFraccionado))} de recargo por pago ${formaPago.toLowerCase()}.`);
    if (d.numeroPagos > 1) avisos.push(`${d.numeroPagos} pagos de ${pesos(redondo(d.parcialidad))}.`);
    if (opcionales.size) avisos.push("La prima de cada cobertura opcional es neta (sin derechos, recargo ni IVA), sumando a todas las personas.");
    if (datos.notas) avisos.push(`El robot no aplica las notas escritas a mano: «${String(datos.notas).slice(0, 150)}». Revísalas.`);
    const formato = await formatoCotizacion(q, formaPago, paso);
    if (formato.folio) avisos.push(`Cotización guardada en GNP con el número ${formato.folio}.`);
    if (!formato.pdf) avisos.push(`${formato.motivo ?? "No se pudo bajar el PDF de GNP."} El precio es el de la pantalla.`);

    return {
      pdf: formato.pdf,
      resultado: {
        numeroCotizacion: formato.folio,
        paquete: `GNP Personaliza Fija Nacional · tabulador ${plan.tabulador}${plan.acceso ? ` · acceso ${plan.acceso}` : ""}`,
        formaPago,
        primaTotal: redondo(d.primaTotal),
        primaNeta: redondo(d.primaBase),
        derechoPoliza: redondo(d.derechoPoliza),
        iva: redondo(d.iva),
        bonificacion: null,
        sumaAseguradaVehiculo: null,
        otrasFormasPago: Object.entries(porForma)
          .filter(([f, x]) => f !== formaPago && x?.primaTotal)
          .map(([f, x]) => ({ formaPago: f, primaTotal: redondo(x.primaTotal) })),
        coberturas: coberturas.slice(0, 40),
        avisos: avisos.slice(0, 10),
      },
    };
  } finally {
    await q.close().catch(() => {});
  }
}
