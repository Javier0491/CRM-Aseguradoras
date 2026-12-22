// Plan Seguro — Oficina Virtual (oficina.planseguro.com.mx) y su cotizador de gastos médicos (cotizador.planseguro.com.mx).
//
// Escaneado el 2026-12-03 con la sesión abierta en la ventana del robot (el portal cambió desde el 2026-11-18):
//  - Una persona entra a la Oficina Virtual (aquí no se guardan sus claves). El cotizador NO tiene sesión propia: se abre
//    desde «Emisión Digital» → enlace «Cotizador», cuya dirección lleva `?c=…` (llave de acceso: no imprimir). El cotizador
//    guarda su llave en `sessionStorage`, que es por pestaña: por eso se abre ese enlace en la misma pestaña cada vez.
//    Las direcciones internas (/cotizador/holder…) dan «Not Found» si se abren directo: hay que navegar dentro de la app.
//  - Angular 18. «Productos Individuales» → «Individual y Familiar» (/holder). Titular: #name (máx. 30), #gender (M/F),
//    #date-of-birthday (se teclea ddmmaaaa), #state → «Agregar». Familiares: button.add-button, mismos campos sin estado.
//    Con más de una persona aparece «Asignar titular» (select). «Cotizar» → POST /api/pre-cotizaciones con todos los
//    planes y su precio de fábrica (tarifa del 1-dic-2026: Óptimo, Avanzado, Intermedio, Esencial, Esencial para Gente
//    Joven y Esencial Mayores 64; ya no existe Óptimo Plus).
//  - «Personaliza el plan» (/product): acordeones «Parámetros flexibles» y «Protección con costo adicional» que se abren con
//    su ⊕. Selects nativos #sumaaseguradaId y #deducibleId (en UMAM), #coaseguroId, #pago. Coberturas con costo: casillas
//    tipo interruptor (se hace clic en el `span.slider` de al lado). **Atención Dental + viene prendida de fábrica**
//    (unos $8,000 en la familia de prueba): el robot la apaga si no se pidió. «Actualizar costo» → POST
//    /api/update-cotizacion con el total. «Ver resumen» → POST /api/generar-cotizacion: folio COD…, prima neta, recargo,
//    derecho de póliza, IVA, primer pago, subsecuentes y prima neta por persona. Queda en «Cotizaciones guardadas».
//  - Prueba: familia H 49, M 46, M 16, H 12 en Jalisco; Intermedio 1000 UMAM, deducible 7 UMAM, 10 %, anual, sin dental
//    → $76,914.32 (folio COD2026120309314602…).
//  - Nunca «Llenar Solicitud» ni «Compartir». «Descargar» sí, para el PDF original (autorizado el 2026-12-16). La cesión de comisión no aparece en pantalla y no se toca.

import { ErrorCotizacion, SesionCerrada, aNumero, edad, esperar, normalizar } from "../lib/pagina.mjs";
import { camposUsuario, entrarConFormulario } from "../lib/entrada.mjs";
import { estadoDeCP } from "../lib/estados.mjs";
import { bajarPdf, botonALaVista } from "../lib/pdf-portal.mjs";
import { capturar } from "../lib/capturas.mjs";

const OFICINA = "https://oficina.planseguro.com.mx";
const INICIO = `${OFICINA}/Portal/Inicio`;
const EMISION = `${OFICINA}/Portal/EmisionDigital`;

// Del más completo al más sencillo; el nivel del CRM elige uno.
const PLANES = [
  "Plan Seguro Óptimo",
  "Plan Seguro Avanzado",
  "Plan Seguro Intermedio",
  "Plan Seguro Esencial",
  "Plan Seguro Esencial para Gente Joven",
];
const MAYORES = "Plan Seguro Esencial Mayores 64";
const NIVEL = { INTERNACIONAL: 0, ALTO: 1, MEDIO: 2, BASICO: 3, ECONOMICO: 4 };
const PAGO = { CONTADO: "Anual", SEMESTRAL: "Semestral", TRIMESTRAL: "Trimestral", MENSUAL: "Mensual" };
const NUM_PAGOS = { Anual: 1, Semestral: 2, Trimestral: 4, Mensual: 12 };
const FORMA_CRM = { Anual: "CONTADO", Semestral: "SEMESTRAL", Trimestral: "TRIMESTRAL", Mensual: "MENSUAL" };
// Adicional del CRM → interruptor del portal.
const CASILLA = {
  EMERGENCIA_EXTRANJERO: { id: "emergenciaExtranjero", nombre: "Emergencia en el Extranjero (EMER)" },
  CATASTROFICAS_EXTRANJERO: { id: "coberturaExtranjero", nombre: "Cobertura en el Extranjero (CE)" },
  DENTAL: { id: "primaCoberturaDentalBool", nombre: "Atención Dental +" },
  REDUCCION_DEDUCIBLE: { id: "eliminacionDeducibleAccidente", nombre: "Eliminación de Deducible por Accidente" },
};
// Interruptores que el CRM no pide: siempre apagados.
const OTRAS_CASILLAS = [
  "indemnizacionDiariaHospitalizacion",
  "indemnizacionCancerFemenino",
  "reduccionCoaseguroNarizAccidente",
  "eliminacionCoaseguroAccidente",
];
const SIN_EQUIVALENTE = {
  VISION: "visión",
  PROTECCION_GARANTIZADA: "protección garantizada",
  ESTUDIANTES_EXTRANJERO: "estudiantes en el extranjero",
  MUERTE_ACCIDENTAL: "muerte accidental",
};

/**
 * PDF original (autorizado el 2026-12-16): «Descargar», hasta abajo del resumen, abre una ventanita a la derecha con otro
 * «Descargar», que es el que entrega el archivo (lo indicó el dueño el 2026-12-22). Nunca «Compartir» ni «Llenar Solicitud».
 */
export async function descargarPdf(p, paso) {
  const primero = await botonALaVista(p, /^Descargar$/i);
  if (!primero) {
    paso("sin PDF: no apareció «Descargar» en el resumen");
    return null;
  }
  // Se marcan los que ya estaban, para distinguir el de la ventanita.
  await p.evaluate(() => {
    for (const b of document.querySelectorAll("button, a")) if (b.innerText.trim().toLowerCase() === "descargar" && b.getClientRects().length > 0) b.setAttribute("data-zs-visto", "");
  });
  await p.locator("[data-zs-visto]").first().click({ timeout: 15_000 });
  const segundo = await botonALaVista(p, /^Descargar( PDF)?$/i, 20_000);
  if (!segundo) {
    paso("sin PDF: no se abrió la ventanita con el segundo «Descargar»");
    await capturar(p, "PLAN_SEGURO_pdf");
    return null;
  }
  await p.waitForTimeout(800); // termina de deslizarse
  const { pdf, como } = await bajarPdf(p, segundo);
  paso(pdf ? `PDF original de Plan Seguro (${Math.round(pdf.length / 1024)} KB, ${como})` : `sin PDF de Plan Seguro: ${como}`);
  if (!pdf) await capturar(p, "PLAN_SEGURO_pdf");
  return pdf;
}

const esApi = (r, nombre) => r.request().method() === "POST" && new URL(r.url()).pathname.endsWith(`/api/${nombre}`);
const pesos = (n) => `$${Number(n).toLocaleString("es-MX", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const corto = (nombre) => nombre.replace(/^Plan Seguro /, "");

async function estaDentro(page) {
  if (!page.url().startsWith(`${OFICINA}/Portal`)) return false;
  const texto = await page.locator("body").innerText({ timeout: 5000 }).catch(() => "");
  return /Cerrar sesi[oó]n/i.test(texto) && !/Inicio de sesi[oó]n/i.test(texto);
}

/** Texto de errores visibles del cotizador (validaciones, ventanas). */
const mensajesError = (p) =>
  p
    .evaluate(() =>
      [...document.querySelectorAll(".invalid-feedback, .text-danger, .error, .alert, [role=alert], .swal2-popup, .modal.show")]
        .filter((e) => e.offsetParent !== null)
        .map((e) => e.innerText.trim().replace(/\s+/g, " "))
        .filter(Boolean)
        .join(" · "),
    )
    .catch(() => "");

/** Abre el cotizador en esta pestaña desde la Oficina Virtual y llega al formulario de «Individual y Familiar». */
async function abrirCotizador(p, registrar) {
  let ultimo;
  for (let intento = 1; intento <= 2; intento++) {
    let etapa = "Oficina Virtual";
    try {
      await p.goto(EMISION, { waitUntil: "domcontentloaded", timeout: 60_000 });
      await p.waitForTimeout(2500);
      if (!(await estaDentro(p))) throw new SesionCerrada("Plan Seguro: la sesión de la Oficina Virtual está cerrada.");
      etapa = "enlace del Cotizador";
      const enlace = p.locator("a", { hasText: /^\s*Cotizador\s*$/ }).first();
      const href = await enlace.getAttribute("href", { timeout: 10_000 });
      if (!href || !href.includes("cotizador.planseguro.com.mx")) throw new Error("sin enlace al cotizador");
      etapa = "cotizador";
      await p.goto(href, { waitUntil: "domcontentloaded", timeout: 60_000 });
      await p.locator("text=Productos Individuales").first().waitFor({ timeout: 30_000 });
      await p.locator("text=Productos Individuales").first().click();
      etapa = "Individual y Familiar";
      await p.locator("a.dropdown-item", { hasText: "Individual y Familiar" }).click({ timeout: 10_000 });
      await p.locator("#name").waitFor({ timeout: 30_000 });
      return;
    } catch (e) {
      if (e instanceof SesionCerrada || e instanceof ErrorCotizacion) throw e;
      ultimo = new ErrorCotizacion(`Plan Seguro no abrió el cotizador (se quedó en: ${etapa}). ${e.message.split("\n")[0]}`);
      registrar?.(`Plan Seguro: intento ${intento} de abrir el cotizador falló en ${etapa}`);
    }
  }
  throw ultimo;
}

/** Nombre que se captura por persona (el portal lo exige; máx. 30 letras, sin repetir). */
function nombres(asegurados) {
  const usados = new Set();
  let hijo = 0;
  return asegurados.map((a) => {
    let base =
      (a.nombre ?? "").trim() ||
      (a.parentesco === "TITULAR" ? "Titular" : a.parentesco === "CONYUGE" ? "Conyuge" : `${a.sexo === "M" ? "Hija" : "Hijo"} ${++hijo}`);
    base = base.replace(/\s+/g, " ").slice(0, 30);
    let n = base;
    for (let i = 2; usados.has(normalizar(n)); i++) n = `${base.slice(0, 27)} ${i}`;
    usados.add(normalizar(n));
    return n;
  });
}

async function agregarPersona(p, persona, nombre, estadoValor, primera, municipio) {
  if (!primera) {
    await p.locator("button.add-button").click();
    await p.locator("#name").waitFor({ timeout: 10_000 });
  }
  await p.fill("#name", nombre);
  await p.selectOption("#gender", persona.sexo === "M" ? "F" : "M");
  await p.click("#date-of-birthday");
  await p.keyboard.type(persona.fechaNacimiento.split("-").reverse().join(""));
  if (estadoValor !== null) {
    await p.selectOption("#state", estadoValor);
    await p.waitForTimeout(800);
    // En algunos estados (Edo. de México, CDMX…) pide también alcaldía o municipio.
    if (await p.locator("#municipality").count()) {
      const ops = await p.$$eval("#municipality option", (os) => os.map((o) => ({ value: o.value, texto: o.textContent.trim() })).filter((o) => o.texto && !/^Seleccionar/i.test(o.texto)));
      const quiere = normalizar(municipio);
      const o =
        ops.find((x) => normalizar(x.texto) === quiere) ??
        (quiere ? ops.find((x) => normalizar(x.texto).startsWith(quiere) || quiere.startsWith(normalizar(x.texto))) : null);
      if (!o)
        throw new ErrorCotizacion(
          municipio
            ? `Plan Seguro no tiene el municipio «${municipio}» en su lista para ese estado.`
            : "Plan Seguro pide el municipio o alcaldía para ese estado.",
        );
      await p.selectOption("#municipality", o.value);
    }
  }
  const boton = p.locator("form button.button-confirm");
  for (let i = 0; i < 15 && (await boton.isDisabled()); i++) await p.waitForTimeout(200);
  if (await boton.isDisabled()) {
    const err = await mensajesError(p);
    const malos = await p.$$eval("form .ng-invalid[id]", (es) => es.map((e) => `${e.id}=«${e.value}»`).join(", "));
    throw new ErrorCotizacion(`Plan Seguro no aceptó los datos de ${nombre}${err ? `: ${err}` : ""} (campos: ${malos || "?"}).`);
  }
  await boton.click();
  await p.locator("#name").waitFor({ state: "detached", timeout: 10_000 }).catch(async () => {
    const err = await mensajesError(p);
    throw new ErrorCotizacion(`Plan Seguro no agregó a ${nombre}${err ? `: ${err}` : "."}`);
  });
}

/** Valor del `option` cuya cantidad (UMAM o %) queda más cerca de lo pedido. */
async function masCercano(p, selector, objetivo, aValor) {
  const ops = await p.$$eval(`${selector} option`, (os) =>
    os.map((o) => ({ value: o.value, texto: o.textContent.trim() })).filter((o) => /\d/.test(o.texto)),
  );
  let mejor = null;
  for (const o of ops) {
    const n = aValor(o.texto);
    if (n === null) continue;
    const d = Math.abs(n - objetivo);
    if (!mejor || d < mejor.d - 1e-9) mejor = { ...o, n, d };
  }
  return mejor;
}

const umam = (texto) => {
  const m = texto.match(/([\d,.]+)\s*UMAM/i);
  return m ? Number(m[1].replace(/,/g, "")) : null;
};

/** Pone un interruptor como se pide. Devuelve false si el plan no lo tiene. */
async function interruptor(p, id, prender) {
  const caja = p.locator(`#${id}`);
  if (!(await caja.count())) return false;
  if ((await caja.isChecked()) !== prender) {
    await p.locator(`#${id} + span.slider`).click();
    await p.waitForTimeout(300);
  }
  if ((await caja.isChecked()) !== prender) throw new ErrorCotizacion(`Plan Seguro: no se pudo ${prender ? "prender" : "apagar"} «${id}».`);
  return true;
}

/** «Actualizar costo» y espera el total que devuelve Plan Seguro. */
async function actualizarCosto(p) {
  const [resp] = await Promise.all([
    p.waitForResponse((r) => esApi(r, "update-cotizacion"), { timeout: 30_000 }),
    p.locator("button", { hasText: "Actualizar costo" }).first().click(),
  ]);
  if (!resp.ok()) throw new ErrorCotizacion(`Plan Seguro no actualizó el costo (HTTP ${resp.status()}).`);
  const json = await resp.json();
  const c = Array.isArray(json) ? json[0] : json;
  return { primaTotal: aNumero(c?.primaTotal), formaDePago: c?.formaDePago ?? null };
}

async function cotizarGMM(page, datos, { registrar } = {}) {
  const p = page;
  const avisos = [];
  const asegurados = datos.asegurados ?? [];
  if (!asegurados.length) throw new ErrorCotizacion("Faltan los asegurados.");
  if (asegurados.some((a) => !a.fechaNacimiento)) throw new ErrorCotizacion("Plan Seguro necesita la fecha de nacimiento de cada asegurado.");

  // Estado del titular (lo pide el portal; define la tarifa).
  await abrirCotizador(p, registrar);
  // La lista de estados llega después de pintar el formulario: se espera a que traiga opciones (el 2026-12-21
  // se leyó vacía y dijo que no tenía JALISCO).
  let estados = [];
  for (let i = 0; i < 20; i++) {
    estados = await p
      .$$eval("#state option", (os) => os.map((o) => ({ value: o.value, texto: o.textContent.trim() })))
      .catch(() => []);
    estados = estados.filter((o) => o.value && o.texto && !/^selecciona/i.test(o.texto));
    if (estados.length > 5) break;
    await p.waitForTimeout(1000);
  }
  const buscado = normalizar(datos.estado || estadoDeCP(datos.codigoPostal) || "");
  const unico = (xs) => (xs.length === 1 ? xs[0] : undefined);
  const sinPrefijo = (t) => normalizar(t).replace(/^ESTADO DE /, "").replace(/\s+/g, " ").trim();
  const estado =
    estados.find((o) => normalizar(o.texto) === buscado) ??
    estados.find((o) => sinPrefijo(o.texto) === sinPrefijo(buscado)) ??
    unico(estados.filter((o) => buscado.length >= 4 && sinPrefijo(o.texto).includes(sinPrefijo(buscado))));
  if (!estado) {
    const muestra = estados.length ? `Tiene: ${estados.slice(0, 8).map((o) => o.texto).join(", ")}…` : "La lista de estados no cargó.";
    throw new ErrorCotizacion(`Plan Seguro no tiene el estado «${datos.estado ?? datos.codigoPostal ?? "?"}» en su lista. ${muestra}`);
  }

  // Personas.
  const ns = nombres(asegurados);
  const iTitular = Math.max(0, asegurados.findIndex((a) => a.parentesco === "TITULAR"));
  const orden = [iTitular, ...asegurados.map((_, i) => i).filter((i) => i !== iTitular)];
  for (const [k, i] of orden.entries()) await agregarPersona(p, asegurados[i], ns[i], k === 0 ? estado.value : null, k === 0, datos.municipio);
  // «Asignar titular» solo aparece cuando hay más de un adulto.
  if (asegurados.length > 1) {
    const sel = p.locator("select").filter({ has: p.locator("option", { hasText: ns[iTitular] }) }).first();
    if (await sel.waitFor({ timeout: 2500 }).then(() => true, () => false)) await sel.selectOption({ label: ns[iTitular] });
  }

  // Cotizar → todos los planes con su precio de fábrica.
  const [resp] = await Promise.all([
    p.waitForResponse((r) => esApi(r, "pre-cotizaciones"), { timeout: 60_000 }).catch(() => null),
    p.locator("button.quote-action-button").click(),
  ]);
  if (!resp) {
    const err = await mensajesError(p);
    throw new ErrorCotizacion(`Plan Seguro no cotizó${err ? `: ${err}` : " (no respondió en 60 s)."}`);
  }
  if (!resp.ok()) throw new ErrorCotizacion(`Plan Seguro rechazó la cotización (HTTP ${resp.status()}).`);
  const lista = (await resp.json()).filter((x) => x?.producto?.nombre && x?.cotizacion);
  if (!lista.length) {
    const edades = asegurados.map((a) => edad(a.fechaNacimiento)).join(", ");
    throw new ErrorCotizacion(`Plan Seguro no ofrece ningún plan para estas personas (edades ${edades}).`);
  }
  const deFabrica = lista
    .map((x) => ({ nombre: x.producto.nombre.trim(), precio: aNumero(x.cotizacion.primaTotal), umam: x.producto.umam }))
    .sort((a, b) => b.precio - a.precio);
  await p.waitForURL(/\/cotizador\/plans/, { timeout: 30_000 });

  // Plan según el nivel pedido.
  const hay = (n) => deFabrica.some((x) => normalizar(x.nombre) === normalizar(n));
  const quiere = NIVEL[datos.plan] ?? 2;
  let plan = PLANES[quiere];
  if (!hay(plan)) {
    const alterno =
      quiere >= 3 && hay(MAYORES)
        ? MAYORES
        : [...PLANES.keys()]
            .filter((i) => hay(PLANES[i]))
            .sort((a, b) => Math.abs(a - quiere) - Math.abs(b - quiere) || b - a)
            .map((i) => PLANES[i])[0] ?? deFabrica[deFabrica.length - 1].nombre;
    avisos.push(`Plan Seguro no ofrece ${corto(plan)} para estas personas; se cotizó ${corto(alterno)}.`);
    plan = alterno;
  }
  if (datos.plan === "INTERNACIONAL")
    avisos.push("Plan Seguro no tiene plan internacional: se cotizó Óptimo, su plan más alto (pide «Cobertura en el Extranjero» para atención fuera de México).");
  const valorUmam = deFabrica.find((x) => normalizar(x.nombre) === normalizar(plan))?.umam ?? null;

  // «Personaliza el plan» de esa tarjeta (los menos vendidos están en «Ver todos los productos»).
  const buscarBoton = () =>
    p.evaluate((titulo) => {
      const norm = (s) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").trim().toUpperCase();
      const bs = [...document.querySelectorAll("button")].filter((b) => /Personaliza el plan/.test(b.innerText));
      return bs.findIndex((b) => {
        const card = b.closest(".card-body") ?? b.parentElement?.parentElement;
        const primera = (card?.innerText ?? "").split("\n").map((s) => s.trim()).filter(Boolean)[0] ?? "";
        return norm(primera) === norm(titulo);
      });
    }, plan);
  let idx = await buscarBoton();
  if (idx < 0) {
    await p.locator("text=Ver todos los productos").click({ timeout: 5000 }).catch(() => {});
    await p.waitForTimeout(1500);
    idx = await buscarBoton();
  }
  if (idx < 0) throw new ErrorCotizacion(`Plan Seguro: no encontré la tarjeta de «${plan}».`);
  await p.locator("button", { hasText: "Personaliza el plan" }).nth(idx).click();
  await p.waitForURL(/\/cotizador\/product/, { timeout: 30_000 });
  for (const t of ["Parámetros flexibles", "Protección con costo adicional"]) {
    const fila = p.locator(".PSOP-div-row", { hasText: t });
    await fila.waitFor({ timeout: 30_000 });
    const marca = t.startsWith("Par") ? "#sumaaseguradaId" : "#emergenciaExtranjero, #primaCoberturaDentalBool, #eliminacionDeducibleAccidente";
    if (!(await p.locator(marca).count())) {
      await fila.locator(".svg-container").click();
      await p.waitForTimeout(800);
    }
  }
  await p.locator("#sumaaseguradaId").waitFor({ timeout: 15_000 });

  // Parámetros flexibles.
  const ajustes = [];
  if (datos.sumaAsegurada && valorUmam) {
    const o = await masCercano(p, "#sumaaseguradaId", datos.sumaAsegurada / valorUmam, umam);
    if (o) {
      await p.selectOption("#sumaaseguradaId", o.value);
      if (Math.abs(o.n * valorUmam - datos.sumaAsegurada) > datos.sumaAsegurada * 0.01)
        ajustes.push(`suma asegurada ${o.texto} (${pesos(o.n * valorUmam)}) en vez de ${pesos(datos.sumaAsegurada)}`);
    }
  }
  if (datos.deducible && valorUmam) {
    const o = await masCercano(p, "#deducibleId", datos.deducible / valorUmam, umam);
    if (o) {
      await p.selectOption("#deducibleId", o.value);
      if (Math.abs(o.n * valorUmam - datos.deducible) > datos.deducible * 0.01)
        ajustes.push(`deducible ${o.texto} (${pesos(o.n * valorUmam)}) en vez de ${pesos(datos.deducible)}`);
    }
  }
  if (datos.coaseguro !== null && datos.coaseguro !== undefined) {
    const o = await masCercano(p, "#coaseguroId", datos.coaseguro, (t) => aNumero(t));
    if (o) {
      await p.selectOption("#coaseguroId", o.value);
      if (o.n !== datos.coaseguro) ajustes.push(`coaseguro ${o.n} % en vez de ${datos.coaseguro} %`);
    }
  }
  if (ajustes.length) avisos.push(`Plan Seguro no tiene lo pedido exacto: ${ajustes.join("; ")}.`);

  // Coberturas con costo: solo las pedidas.
  const pedidos = new Set(datos.adicionales ?? []);
  const incluidos = [];
  const noDisponibles = [];
  for (const [clave, c] of Object.entries(CASILLA)) {
    const ok = await interruptor(p, c.id, pedidos.has(clave));
    if (pedidos.has(clave)) (ok ? incluidos : noDisponibles).push(c.nombre);
  }
  for (const id of OTRAS_CASILLAS) await interruptor(p, id, false);
  if (pedidos.has("EMERGENCIA_EXTRANJERO") && (await p.locator("#emergenciaExtranjeroFactor").count())) {
    const ops = await p.$$eval("#emergenciaExtranjeroFactor option", (os) => os.map((o) => ({ value: o.value, texto: o.textContent.trim() })));
    const pide100 = /100\s*,?\s*000/.test(datos.notas ?? "");
    const o = ops.find((x) => (pide100 ? /100,000/ : /50,000/).test(x.texto)) ?? ops.find((x) => /dlls/i.test(x.texto));
    if (o) {
      await p.selectOption("#emergenciaExtranjeroFactor", o.value);
      avisos.push(`Emergencia en el Extranjero con ${o.texto}${pide100 ? "" : " (también hay 100,000 dlls)"}.`);
    }
  }
  if (pedidos.has("CATASTROFICAS_EXTRANJERO") && (await p.locator("#coberturaExtranjeroFactor").count())) {
    const zona = await p.$eval("#coberturaExtranjeroFactor", (s) => s.options[s.selectedIndex]?.textContent.trim() ?? "");
    if (!zona) {
      const primera = await p.$$eval("#coberturaExtranjeroFactor option", (os) => os.find((o) => o.textContent.trim())?.value ?? null);
      if (primera) await p.selectOption("#coberturaExtranjeroFactor", primera);
    }
  }
  if (noDisponibles.length) avisos.push(`${corto(plan)} no ofrece: ${noDisponibles.join(", ")}.`);
  const sinEq = [...pedidos].filter((a) => SIN_EQUIVALENTE[a]).map((a) => SIN_EQUIVALENTE[a]);
  if (sinEq.length) avisos.push(`Plan Seguro no tiene ${sinEq.join(", ")}: no incluido.`);

  // Precio en las 4 formas de pago; la pedida al final.
  const pedida = PAGO[datos.formaPago] ?? "Anual";
  const otras = [];
  for (const forma of Object.values(PAGO).filter((f) => f !== pedida)) {
    await p.selectOption("#pago", { label: forma });
    const r = await actualizarCosto(p);
    if (r.primaTotal) otras.push({ formaPago: FORMA_CRM[forma], primaTotal: r.primaTotal });
  }
  await p.selectOption("#pago", { label: pedida });
  await actualizarCosto(p);

  // «Ver resumen» genera la cotización con folio y desglose.
  const [gen] = await Promise.all([
    p.waitForResponse((r) => esApi(r, "generar-cotizacion"), { timeout: 60_000 }).catch(() => null),
    p.locator("button", { hasText: "Ver resumen" }).click(),
  ]);
  if (!gen || !gen.ok()) {
    const err = await mensajesError(p);
    throw new ErrorCotizacion(`Plan Seguro no generó el resumen${err ? `: ${err}` : "."}`);
  }
  const g = (await gen.json())?.[0]?.cotizacion;
  const d = g?.parcializacionDePago;
  if (!g || !d) throw new ErrorCotizacion("Plan Seguro devolvió un resumen sin precio.");
  await p.waitForURL(/\/cotizador\/resumen/, { timeout: 30_000 }).catch(() => {});
  await p.waitForTimeout(1500);
  const texto = await p.locator("main").innerText().catch(() => "");
  const leer = (re) => texto.match(re)?.[1]?.trim() ?? null;
  const sumaTxt = leer(/Suma Asegurada:\s*\n?\s*([^\n]+)/);
  const dedTxt = leer(/Deducible:\s*\n?\s*([^\n]+)/);
  const coaTxt = leer(/Coaseguro:\s*\n?\s*([^\n]+)/);
  const topeTxt = leer(/Tope M[aá]ximo de Coaseguro:\s*\n?\s*([^\n]+)/);
  const nivelTxt = leer(/Nivel Hospitalario:\s*\n?\s*([^\n]+)/);
  const thqTxt = leer(/T\.H\.Q\.:\s*\n?\s*([^\n]+)/);
  const enPesos = (t) => aNumero(t?.match(/\(\$([\d,.]+)\)/)?.[1]);

  const forma = g.formaDePago ?? pedida;
  if (normalizar(forma) !== normalizar(pedida)) throw new ErrorCotizacion(`Plan Seguro quedó en pago ${forma} y se pidió ${pedida}.`);
  const primaTotal = aNumero(d.primaTotal?.total ?? g.primaTotal);
  const recargo = aNumero(d.interes?.total) ?? 0;
  const pagos = NUM_PAGOS[forma] ?? 1;

  const coberturas = [];
  const porPersona = d.solicitantes ?? [];
  orden.forEach((i, k) => {
    const s = porPersona[k];
    const a = asegurados[i];
    const rol = a.parentesco === "TITULAR" ? "Titular" : a.parentesco === "CONYUGE" ? "Cónyuge" : a.sexo === "M" ? "Hija" : "Hijo";
    coberturas.push({
      cobertura: `${rol} ${a.sexo} ${s?.edad ?? edad(a.fechaNacimiento)}`,
      sumaAsegurada: null,
      deducible: null,
      prima: aNumero(s?.primaNeta),
    });
  });
  coberturas.push({
    cobertura: `Gastos médicos ${sumaTxt ?? ""} · coaseguro ${coaTxt ?? "?"} (tope ${topeTxt ?? "?"}) · ${nivelTxt ?? ""} · THQ ${thqTxt ?? "?"}`.replace(/\s+/g, " ").trim(),
    sumaAsegurada: enPesos(sumaTxt),
    deducible: enPesos(dedTxt),
    prima: null,
  });
  for (const n of incluidos) coberturas.push({ cobertura: n, sumaAsegurada: null, deducible: null, prima: null });

  const fin = [];
  if (recargo) fin.push(`Incluye recargo por pago fraccionado de ${pesos(recargo)}.`);
  if (pagos > 1)
    fin.push(`Primer pago ${pesos(aNumero(d.primaTotal?.primerPago))} y ${pagos - 1} pagos de ${pesos(aNumero(d.primaTotal?.pagosSubsecuentes))}.`);
  fin.push(`Planes de fábrica: ${deFabrica.map((x) => `${corto(x.nombre)} ${pesos(x.precio)}`).join(" · ")}.`);
  fin.push("La prima por persona es prima neta (incluye las coberturas con costo).");
  if (datos.notas) fin.push(`Notas: ${datos.notas}`);
  fin.push("Precio de pantalla de Plan Seguro; la cotización queda en «Cotizaciones guardadas» del portal.");

  const avisar = (t) => registrar?.(`  Plan Seguro: ${t}`);
  const pdf = await descargarPdf(p, avisar).catch((e) => {
    avisar(`sin PDF de Plan Seguro: ${e instanceof Error ? e.message.split("\n")[0] : e}`);
    return null;
  });

  registrar?.(`Plan Seguro: ${plan} ${forma} ${pesos(primaTotal)} (${g.numeroCotizacion})`);
  return {
    resultado: {
      numeroCotizacion: g.numeroCotizacion ?? null,
      paquete: plan,
      formaPago: FORMA_CRM[forma] ?? datos.formaPago,
      primaTotal,
      primaNeta: aNumero(d.primaNetaAgregada?.total ?? g.primaNeta),
      derechoPoliza: aNumero(d.derechoDePoliza?.total),
      iva: aNumero(d.montoIva?.total),
      bonificacion: null,
      sumaAseguradaVehiculo: null,
      otrasFormasPago: otras,
      coberturas,
      avisos: [...avisos, ...fin].slice(0, 10),
    },
    pdf,
  };
}

export default {
  clave: "PLAN_SEGURO",
  nombre: "Plan Seguro",
  urlGuardia: INICIO,
  mantenerCadaMin: 10,
  esperaCarga: 3000,
  estaDentro,

  async mantener(page) {
    await page.goto(this.urlGuardia, { waitUntil: "domcontentloaded", timeout: 60_000 }).catch(() => {});
    await page.waitForTimeout(this.esperaCarga);
    return estaDentro(page);
  },

  camposClave: camposUsuario("Usuario de la Oficina Virtual"),
  entrar(page, claves) {
    return entrarConFormulario(page, this, claves, {
      urlEntrada: `${OFICINA}/`,
      // Al abrir sale una promoción en ventana: se cierra con su «×».
      estorbos: [(p) => p.locator("button.promo-close")],
      usuario: (p) => p.locator("#inputUsuario"),
      contrasena: (p) => p.locator("#inputPassword"),
      boton: (p) => p.locator("#btnLogin"),
    });
  },
  cotizar: { GMM: cotizarGMM },
};
