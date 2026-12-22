// HDI — SmartOffice (smartoffice.hdi.com.mx) y su cotizador «Autos Web 3.0» (autos.hdi.com.mx).
//
// Escaneado el 2026-12-02 con la sesión abierta en la ventana del robot:
//  - Una persona entra a SmartOffice (usuario y contraseña; aquí no se guardan). Su botón «Abrir Cotizador» de
//    Autos abre autos.hdi.com.mx en otra pestaña con la misma sesión; después basta con ir directo a
//    /Paginas/Cotizador/CotizadorWeb.aspx. Si esa sesión se cae pero SmartOffice sigue abierto, se vuelve a abrir
//    desde ahí sin claves.
//  - C.P. con el teclado + Tab (xhr ObtenerEstadosMunicipiosAgenciaPorCodigoPostal) → llena Estado y Municipio.
//  - Vehículo con la guía de iconos (#btnTipoVehiculoGlm): globos `.popover` con enlaces de texto; cada clic pide el
//    siguiente catálogo (ObtenerCatalogoMarcaGLM → ModeloGLM (años) → SubmarcaGLM → VersionGLM) y al elegir versión se
//    llena la llave (p. ej. SEDMZ005008-2017) y se dibuja la tabla de coberturas (ObtenerPaquetesCoberturas).
//  - Paquetes: casillas #326 HDI EN MI AUTO (amplia), #328 HDI LIMITADA, #330 HDI RC; cada una trae su descuento
//    máximo en el atributo `topedescuento` (30, 15 y 10 ese día).
//  - Frecuencias: casillas ocultas #frecuencia-pago-326/327/325/324 (anual/semestral/trimestral/mensual); se marcan
//    con clic en su `label.check`.
//  - Coberturas: `.renglon-coberturas.coberturaGrid-<id>` con selects sin id (suma o deducible, cambian solo en la
//    página, sin xhr) y la casilla #cbCobertura<id>, oculta: se marca con clic en su label vacío (no el .spanLabel).
//  - «Calcular cotización» (#btnTarificar, xhr Tarificar). Después aparece «% de descuento»
//    (#txtDescuentoGeneradoPasoDos): se escribe con el teclado y se vuelve a calcular. «Cesión de comisión» siempre 0.
//  - Resultado: cada forma de pago en #divFormasPago trae en el atributo `contenido` su desglose (prima neta,
//    descuento, financiamiento, derecho, IVA, total, 1.ª exhibición, recibos subsecuentes e importe) y
//    #TablaDetalles2 trae las coberturas del paquete.
//  - Prueba: Mazda 3 i Touring 2017 aut., C.P. 45110, RC 3M, GMO 200k, conductor 100k, 30 % → $12,892.31 anual.
//  - Nunca «Guardar», «Enviar por correo» ni «Solicitar Póliza». «Imprimir» sí, para el PDF original (autorizado el 2026-12-16).
//  - PDF (revisado en vivo el 2026-12-22): «Imprimir» (#btnImprimirCotizacion) abre la ventana «IMPRIMIR COTIZACIÓN»
//    (#modalGuardarCotizacionImprimir) con datos del prospecto, ninguno obligatorio; su botón «Imprimir»
//    (#btnGuardarImprimirCotizacion) guarda la cotización (…/GuardaCotizacion), la exporta (…/ExportarPDF) y muestra
//    …/CotizadorWebPDF.aspx (application/pdf, 1 página, sin comisiones; el «30.00» junto a la clave es el descuento).

import { ErrorCotizacion, SesionCerrada, aNumero, esperar, mejorOpcion, normalizar } from "../lib/pagina.mjs";
import { versionConIA } from "../lib/version-ia.mjs";
import { camposUsuario, entrarConFormulario } from "../lib/entrada.mjs";
import { elegirMarca, elegirTipo } from "../lib/vehiculo.mjs";
import { leerClaves } from "../lib/claves.mjs";
import { esPdf } from "../lib/pdf-portal.mjs";
import { capturar } from "../lib/capturas.mjs";

const SMART = "https://smartoffice.hdi.com.mx";
const AUTOS = "https://autos.hdi.com.mx";
const COTIZADOR = `${AUTOS}/Paginas/Cotizador/CotizadorWeb.aspx`;

async function estaDentro(page) {
  if (!page.url().startsWith(SMART)) return false;
  if ((await page.locator("input[type=password]").filter({ visible: true }).count().catch(() => 1)) > 0) return false;
  return page
    .getByText("Abrir Cotizador", { exact: true })
    .first()
    .isVisible()
    .catch(() => false);
}

/**
 * Desde SmartOffice abierto, abre el cotizador de Autos (crea la sesión de autos.hdi.com.mx) y cierra esa pestaña.
 * Devuelve null si quedó abierto, o qué falló (para la bitácora).
 */
async function abrirAutosDesdeSmart(page) {
  await page.goto(`${SMART}/dashboard`, { waitUntil: "domcontentloaded", timeout: 60_000 }).catch(() => {});
  await page.waitForTimeout(6000);
  if (!(await estaDentro(page))) return "SmartOffice no está abierto";
  const nueva = page.context().waitForEvent("page", { timeout: 25_000 }).catch(() => null);
  const ok = await page.evaluate(() => {
    const botones = [...document.querySelectorAll("button")].filter((b) => b.offsetParent && b.innerText.trim() === "Abrir Cotizador");
    const deAutos = botones.find((b) => {
      let c = b.parentElement;
      for (let i = 0; i < 6 && c; i++, c = c.parentElement) {
        const t = c.innerText;
        if (/Cotizador de/.test(t)) return /Cotizador de Autos/.test(t) && !/Cotizador de (Daños|GMM)/.test(t);
      }
      return false;
    });
    const b = deAutos ?? botones[0];
    if (!b) return false;
    b.click();
    return true;
  });
  if (!ok) return "no apareció el botón «Abrir Cotizador» de Autos en SmartOffice";
  const p = await nueva;
  if (!p) return `«Abrir Cotizador» no abrió otra pestaña (SmartOffice quedó en ${donde(page)})`;
  await p.waitForLoadState("domcontentloaded").catch(() => {});
  await p.waitForTimeout(5000);
  const en = donde(p);
  const dentro = p.url().startsWith(AUTOS) && !(await p.locator("input[type=password]").filter({ visible: true }).count().catch(() => 0));
  await p.close().catch(() => {});
  return dentro ? null : `«Abrir Cotizador» llevó a ${en}`;
}

/** Dominio y ruta de una pestaña, sin parámetros (pueden traer llaves de acceso). */
const donde = (p) => {
  try {
    const u = new URL(p.url());
    return u.host + u.pathname;
  } catch {
    return "?";
  }
};

/**
 * Desde 2026-12 el cotizador de autos (autos.hdi.com.mx) tiene su propia pantalla de entrada («Cotizador
 * Autos»: #UserName, #Password, #Login) aunque SmartOffice esté abierto. Si aparece, se escriben las mismas
 * claves de HDI guardadas en ZenSecure. Devuelve null si entró, o qué pasó.
 */
async function entrarAlCotizador(page) {
  const usuario = page.locator("#UserName");
  if (!(await usuario.isVisible().catch(() => false))) return "no está la pantalla de entrada del cotizador";
  const claves = leerClaves("HDI");
  if (!claves?.usuario || !claves?.contrasena) return "el cotizador pide usuario y contraseña y no hay claves de HDI guardadas";
  await usuario.fill("");
  await usuario.pressSequentially(String(claves.usuario), { delay: 40 });
  await page.locator("#Password").fill("");
  await page.locator("#Password").pressSequentially(String(claves.contrasena), { delay: 40 });
  await page.waitForTimeout(400);
  await page.locator("#Login").click({ timeout: 10_000 }).catch(() => page.locator("#Password").press("Enter"));
  for (let i = 0; i < 30; i++) {
    await page.waitForTimeout(1000);
    if (!page.url().includes("/Paginas/Login/")) return null;
  }
  const aviso = await page
    .evaluate(() =>
      [...document.querySelectorAll(".alert, .error, .text-danger, .swal2-popup, [role=alert], .modal.show, .modal.in")]
        .filter((e) => e.offsetParent)
        .map((e) => e.innerText.trim().replace(/\s+/g, " "))
        .filter(Boolean)
        .join(" · ")
        .slice(0, 200)
    )
    .catch(() => "");
  return `el cotizador no aceptó la entrada${aviso ? `: «${aviso}»` : ""}`;
}

// ───────────────────────────── ayudas ─────────────────────────────

const alertas = (page) => page.evaluate(() => (window.__alertas ?? []).splice(0));

async function abrirCotizador(page, paso = () => {}) {
  let motivo = null;
  let escribioClaves = false;
  for (let intento = 1; intento <= 3; intento++) {
    await page.goto(COTIZADOR, { waitUntil: "domcontentloaded", timeout: 60_000 }).catch(() => {});
    const listo = await page
      .locator("#txtCodigoPostal")
      .waitFor({ state: "visible", timeout: 25_000 })
      .then(() => true)
      .catch(() => false);
    if (listo) return;
    if (page.url().includes("/Paginas/Login/") && !escribioClaves) {
      escribioClaves = true; // una sola vez: con claves malas, HDI podría bloquear el usuario
      paso("el cotizador pide usuario y contraseña; se escriben las claves guardadas");
      motivo = await entrarAlCotizador(page);
      if (motivo) {
        paso(motivo);
        // Sin claves (o si no entraron), se intenta abrirlo desde SmartOffice, que sí puede seguir abierto.
        const desdeSmart = await abrirAutosDesdeSmart(page);
        if (desdeSmart) {
          paso(`no se pudo reabrir desde SmartOffice: ${desdeSmart}`);
          break;
        }
        motivo = null;
      }
      continue;
    }
    paso(`el cotizador no abrió (quedó en ${donde(page)})`);
    if (intento === 3) break;
    motivo = await abrirAutosDesdeSmart(page);
    if (motivo) {
      paso(`no se pudo reabrir desde SmartOffice: ${motivo}`);
      break;
    }
  }
  throw new SesionCerrada(`HDI pide volver a entrar${motivo ? ` (${motivo})` : ""}.`);
}

/** Textos de los enlaces del globo de la guía de vehículo que está abierto. */
const opcionesGuia = (page) =>
  page.evaluate(() => [...document.querySelectorAll(".popover .popover-content a")].filter((a) => a.offsetParent).map((a) => a.innerText.trim()));

/** Espera a que el globo muestre opciones nuevas (distintas de `antes`). */
async function esperarGuia(page, antes, ms = 25_000) {
  const t0 = Date.now();
  const previo = antes.join("|");
  while (Date.now() - t0 < ms) {
    const o = await opcionesGuia(page);
    if (o.length && o.join("|") !== previo) return o;
    await esperar(300);
  }
  return [];
}

/** Clic en la opción del globo con ese texto exacto; espera el xhr que pide el siguiente catálogo. */
async function clicGuia(page, texto, xhr) {
  const resp = xhr ? page.waitForResponse((r) => r.url().includes(xhr), { timeout: 30_000 }).catch(() => null) : null;
  const ok = await page.evaluate((t) => {
    const a = [...document.querySelectorAll(".popover .popover-content a")].find((a) => a.offsetParent && a.innerText.trim() === t);
    if (!a) return false;
    a.click();
    return true;
  }, texto);
  if (!ok) throw new ErrorCotizacion(`HDI no mostró la opción «${texto}».`);
  await resp;
}

const renglon = (page, cob) => page.locator(`.tabla-coberturas .renglon-coberturas.coberturaGrid-${cob}`);

/** Marca o desmarca la casilla (oculta) de una cobertura. Devuelve true si quedó como se pidió. */
async function marcar(page, cob, quiero) {
  const k = page.locator(`#cbCobertura${cob}`);
  if (!(await k.count())) return false;
  if ((await k.isChecked()) !== quiero && !(await k.isDisabled())) {
    await page.locator(`label[for="cbCobertura${cob}"]:not(.spanLabel)`).first().click();
    await esperar(800);
  }
  return (await k.isChecked()) === quiero;
}

/** Opciones { valor, texto } del select número `i` del renglón de una cobertura. */
async function opcionesSelect(page, cob, i) {
  const s = renglon(page, cob).locator("select").nth(i);
  if (!(await s.count())) return null;
  return s.evaluate((s) => [...s.options].map((o) => ({ valor: o.value, texto: o.text.trim() })));
}

async function elegirEnSelect(page, cob, i, opcion) {
  const s = renglon(page, cob).locator("select").nth(i);
  await s.selectOption({ value: opcion.valor });
  await esperar(500);
}

/** Suma pedida o la más cercana hacia arriba. Devuelve un aviso si no fue exacta. */
async function elegirMonto(page, cob, pedida, nombre) {
  const ops = await opcionesSelect(page, cob, 0);
  if (!ops?.length) return `${nombre}: HDI no deja cambiar la suma en este paquete.`;
  const monto = (o) => aNumero(o.texto) ?? 0;
  const exacta = ops.find((o) => monto(o) === pedida);
  const arriba = ops.filter((o) => monto(o) >= pedida).sort((a, b) => monto(a) - monto(b))[0];
  const elegida = exacta ?? arriba ?? ops.slice().sort((a, b) => monto(b) - monto(a))[0];
  await elegirEnSelect(page, cob, 0, elegida);
  return exacta ? null : `${nombre}: HDI no tiene $${pedida.toLocaleString("es-MX")}; se usó ${elegida.texto}.`;
}

/** Deducible pedido (porcentaje) o el más cercano. */
async function elegirDeducible(page, cob, pedido, nombre) {
  const ops = await opcionesSelect(page, cob, 0);
  if (!ops?.length) return null; // el paquete no la trae
  const pct = (o) => aNumero(o.texto) ?? -1;
  const exacta = ops.find((o) => pct(o) === pedido);
  const cercana = exacta ?? ops.slice().sort((a, b) => Math.abs(pct(a) - pedido) - Math.abs(pct(b) - pedido))[0];
  await elegirEnSelect(page, cob, 0, cercana);
  return exacta ? null : `${nombre}: HDI no tiene deducible de ${pedido}%; se usó ${cercana.texto}%.`;
}

/** Presiona «Calcular cotización» con clic real y espera la tarificación. Devuelve el cuerpo enviado. */
async function calcular(page) {
  const boton = page.locator("#btnTarificar");
  const formas = () => page.evaluate(() => {
    const d = document.querySelector("#divFormasPago");
    return d && d.offsetParent && d.querySelector("label[contenido]") ? d.innerHTML : "";
  });
  const antes = await formas().catch(() => "");
  // A veces el clic no llega (visto el 2026-12-22 al recalcular con descuento): si HDI no pide la tarificación en
  // 15 s, se vuelve a dar clic (hasta 3 veces).
  let req = null;
  let res = null;
  for (let intento = 1; intento <= 3 && !res; intento++) {
    for (let i = 0; i < 20 && /botonDeshabilitado/.test((await boton.getAttribute("class")) ?? ""); i++) await esperar(500);
    const pedido = page.waitForRequest((r) => /\/Tarificar$/.test(r.url()), { timeout: 15_000 }).catch(() => null);
    const resp = page.waitForResponse((r) => /\/Tarificar$/.test(r.url()), { timeout: 90_000 }).catch(() => null);
    await boton.scrollIntoViewIfNeeded().catch(() => {});
    await boton.click();
    req = await pedido;
    if (req) res = await resp;
  }
  if (!res) {
    const a = await alertas(page);
    throw new ErrorCotizacion(a.length ? `HDI no calculó: «${a.join(" · ").slice(0, 200)}»` : "HDI no calculó la cotización.");
  }
  // HDI dibuja las formas de pago unos segundos DESPUÉS de responder (visto el 2026-12-22): se espera a que
  // aparezcan (o cambien, al recalcular) antes de leerlas o de buscar el campo de descuento.
  for (let i = 0; i < 60; i++) {
    const ahora = await formas().catch(() => "");
    if (ahora && ahora !== antes) break;
    await esperar(500);
  }
  await esperar(1500);
  let cuerpo = null;
  try {
    cuerpo = JSON.parse(req?.postData() ?? "null");
  } catch {}
  return cuerpo;
}

const PAQUETES = { AMPLIA: "326", LIMITADA: "328", RC: "330" };
const NOMBRE_PAQUETE = { 326: "HDI en mi Auto", 328: "HDI Limitada", 330: "HDI RC" };
const FRECUENCIAS = { CONTADO: "326", SEMESTRAL: "327", TRIMESTRAL: "325", MENSUAL: "324" };
const ETIQUETA_FRECUENCIA = { CONTADO: "ANUAL", SEMESTRAL: "SEMESTRAL", TRIMESTRAL: "TRIMESTRAL", MENSUAL: "MENSUAL" };
const TIPOS = { AUTO: "VEHICULOS RESIDENTES", PICKUP: "PICK UP", CAMION: "CAMIONES HASTA 3.5 T", MOTO: "MOTOCICLETAS" };

/** Renglones de coberturas de HDI (id de `coberturaGrid-<id>`). */
const COB = {
  DM: 233,
  RT: 236,
  RC: 253,
  GMO: 239,
  RC_EXCESO_MUERTE: 366,
  RC_OCUPANTES: 355,
  CONDUCTOR: 235,
};

/** Clave de `extras` del CRM → renglones opcionales de HDI que se activan. */
const EXTRAS = {
  AUTO_SUSTITUTO: [342, "Auto Siempre"],
  EXENCION_DEDUCIBLE_PT_DM: [248, "Cero deducible daños materiales por pérdida total"],
  EXENCION_DEDUCIBLE_RT: [543, "Cero deducible por robo total"],
  ROBO_PARCIAL: [499, "Robo de autopartes"],
  LLANTAS: [498, "Seguro de llantas y rines"],
  RINES: [498, "Seguro de llantas y rines"],
  GASTOS_TRANSPORTE_PT: [268, "Ayuda para gastos de transporte"],
  GASTOS_TRANSPORTE_PP: [646, "Ayuda para gastos de transporte pérdida parcial"],
  AUTO_AGENCIA: [752, "Reparación en agencia"],
  RC_CRUZADA: [641, "Responsabilidad civil cruzada"],
};

// ───────────────────────────── cotizar ─────────────────────────────

/** Parte «NOMBRE(S) PATERNO MATERNO» en sus piezas (lo más común en México). */
function partirNombre(completo) {
  const p = String(completo ?? "").trim().toUpperCase().split(/\s+/).filter(Boolean);
  if (p.length < 2) return { nombre: p.join(" "), paterno: "", materno: "" };
  if (p.length === 2) return { nombre: p[0], paterno: p[1], materno: "" };
  return { nombre: p.slice(0, -2).join(" "), paterno: p.at(-2), materno: p.at(-1) };
}

/**
 * «Imprimir» → ventana del prospecto (se pone el nombre del conductor) → «Imprimir» → PDF de HDI.
 * Devuelve { pdf, folio } o lanza con el motivo. Nunca «Guardar», «Enviar por correo» ni «Solicitar Póliza».
 */
async function imprimirPdf(page, datos, paso) {
  const boton = page.locator("#btnImprimirCotizacion");
  if (!(await boton.isVisible().catch(() => false))) throw new Error("no está el botón «Imprimir»");
  await boton.scrollIntoViewIfNeeded().catch(() => {});
  await boton.click();
  const modal = page.locator("#modalGuardarCotizacionImprimir");
  await modal.waitFor({ state: "visible", timeout: 20_000 }).catch(() => {
    throw new Error("no se abrió la ventana «Imprimir cotización»");
  });
  // La ventana pide catálogos al abrir (ObtenerProveedoresAsistenciaBSS): se le da tiempo antes de llenar.
  await esperar(3000);
  const n = partirNombre(datos.conductor?.nombre);
  for (const [id, valor] of [
    ["#txtModalGuardaNombreImprimir", n.nombre],
    ["#txtModalGuardaApellidoPaternoImprimir", n.paterno],
    ["#txtModalGuardaApellidoMaternoImprimir", n.materno],
  ]) {
    if (valor) await modal.locator(id).fill(valor.slice(0, 25)).catch(() => {});
  }
  const ctx = page.context();
  const vistos = [];
  const anotar = (r) => {
    if (/autos\.hdi\.com\.mx\/Paginas\/Cotizador\//i.test(r.url())) vistos.push(r.url().split("?")[0].split("/").pop());
  };
  ctx.on("response", anotar);
  const guardada = ctx
    .waitForEvent("response", { predicate: (r) => /\/GuardaCotizacion$/i.test(r.url()), timeout: 60_000 })
    .then((r) => r.text())
    .catch(() => "");
  // ExportarPDF responde {"d":[37,80,68,70,…]}: los bytes del PDF. Después HDI lo muestra con CotizadorWebPDF.aspx.
  const exportado = ctx
    .waitForEvent("response", { predicate: (r) => /\/ExportarPDF$/i.test(r.url()), timeout: 90_000 })
    .then((r) => r.json())
    .then((j) => (Array.isArray(j?.d) ? Buffer.from(j.d) : null))
    .catch(() => null);
  await modal.locator("#btnGuardarImprimirCotizacion").click();
  const pdf = await exportado;
  ctx.off("response", anotar);
  if (!esPdf(pdf)) {
    const a = await alertas(page).catch(() => []);
    throw new Error(`HDI no entregó el PDF de la cotización (respondió: ${vistos.join(", ") || "nada"}${a.length ? `; avisó «${a.join(" · ").slice(0, 120)}»` : ""})`);
  }
  // Se cierra lo que HDI haya abierto para mostrarlo.
  await page.keyboard.press("Escape").catch(() => {});

  // Folio: número de cotización que devuelve GuardaCotizacion (o el campo «No. de Cotización» de la pantalla).
  const txt = await guardada;
  let folio = (txt.match(/"(?:NumeroCotizacion|IdCotizacion|Cotizacion|Folio)[^"]*"\s*:\s*"?(\d{4,})/i) ?? [])[1] ?? null;
  if (!folio) {
    folio = await page
      .evaluate(() => [...document.querySelectorAll("input")].find((i) => /cotizaci/i.test(i.id) && /^\d{6,}$/.test(i.value) && !/^0+$/.test(i.value))?.value ?? null)
      .catch(() => null);
  }
  folio = folio ? folio.replace(/^0+(?=\d)/, "") : null;
  paso(`PDF original de HDI (${Math.round(pdf.length / 1024)} KB, cotización ${folio ?? "?"})`);
  return { pdf, folio };
}

async function cotizarAutos(page, datos, { registrar = () => {} } = {}) {
  const v = datos.vehiculo ?? {};
  const cob = datos.coberturas ?? {};
  const conductor = datos.conductor ?? {};
  const avisos = [];
  const paso = (t) => registrar(`  HDI: ${t}`);
  const anotar = (a) => a && avisos.push(a);

  const tipo = v.tipo ?? "AUTO";
  if ((v.procedencia ?? "RESIDENTE") !== "RESIDENTE") throw new ErrorCotizacion("El robot todavía no cotiza autos fronterizos ni legalizados en HDI.");
  if (!conductor.codigoPostal) throw new ErrorCotizacion("Falta el código postal.");

  paso("abriendo el cotizador");
  await abrirCotizador(page, paso);

  // 1. Código postal. HDI a veces tarda en contestar o no toma el primer intento: se espera a que
  // aparezca el municipio y, si no, se escribe otra vez.
  const leerMunicipio = async () => {
    const direccion = await page
      .$eval("#txtCodigoPostal", (e) => (e.closest(".container") ?? e.parentElement).innerText.replace(/\s+/g, " "))
      .catch(() => "");
    return (direccion.match(/Municipio:\s*(.*)$/) ?? [])[1]?.replace(/[^\p{L}\p{N} .,-]/gu, "").trim() || null;
  };
  let municipio = null;
  for (let intento = 1; intento <= 2 && !municipio; intento++) {
    const cpResp = page.waitForResponse((r) => r.url().includes("ObtenerEstadosMunicipiosAgenciaPorCodigoPostal"), { timeout: 30_000 }).catch(() => null);
    await page.click("#txtCodigoPostal");
    await page.fill("#txtCodigoPostal", "");
    await page.keyboard.type(String(conductor.codigoPostal).trim(), { delay: 60 });
    await page.keyboard.press("Tab");
    await cpResp;
    for (let i = 0; i < 12 && !municipio; i++) {
      await esperar(1000);
      municipio = await leerMunicipio();
    }
    if (!municipio && intento === 1) paso(`no apareció el municipio del C.P. ${conductor.codigoPostal}; se intenta otra vez`);
  }
  if (!municipio) {
    const a = await alertas(page);
    throw new ErrorCotizacion(`HDI no reconoció el código postal ${conductor.codigoPostal}${a.length ? `: «${a.join(" · ").slice(0, 150)}»` : "."}`);
  }

  // 2. Vehículo con la guía de iconos
  paso(`buscando ${v.anio} ${v.marca} ${v.modelo}`);
  await page.click("#btnTipoVehiculoGlm");
  const tipos = await esperarGuia(page, []);
  if (!tipos.includes(TIPOS[tipo])) throw new ErrorCotizacion(`HDI no tiene el tipo de vehículo «${TIPOS[tipo] ?? tipo}».`);
  await clicGuia(page, TIPOS[tipo], "ObtenerCatalogoMarcaGLM");
  const marcas = await esperarGuia(page, tipos);
  const marca = elegirMarca(
    marcas.map((t) => ({ valor: t, texto: t })),
    v.marca ?? ""
  );
  if (!marca) throw new ErrorCotizacion(`HDI no tiene la marca «${v.marca}».`);
  await clicGuia(page, marca.texto, "ObtenerCatalogoModeloGLM");
  const anios = await esperarGuia(page, marcas);
  if (!anios.includes(String(v.anio))) throw new ErrorCotizacion(`HDI no tiene ${marca.texto} ${v.anio}.`);
  await clicGuia(page, String(v.anio), "ObtenerCatalogoSubmarcaGLM");
  const submarcas = await esperarGuia(page, anios);
  const sub = elegirTipo(
    submarcas.map((t) => ({ valor: t, texto: t })),
    v.modelo ?? "",
    v.version ?? ""
  );
  if (!sub.elegida) {
    const lista = (sub.empatadas.length ? sub.empatadas.map((o) => o.texto) : submarcas).slice(0, 15).join(", ");
    throw new ErrorCotizacion(`No se encontró el modelo «${v.modelo}» de ${marca.texto} ${v.anio} en HDI. Modelos que tiene: ${lista}.`);
  }
  await clicGuia(page, sub.elegida.texto, "ObtenerCatalogoVersionGLM");
  const versiones = await esperarGuia(page, submarcas);
  if (!versiones.length) throw new ErrorCotizacion(`HDI no mostró versiones de ${marca.texto} ${sub.elegida.texto} ${v.anio}.`);
  const { elegida, empatadas } = mejorOpcion(versiones, v.version ?? "", { transmision: v.transmision });
  const ia = await versionConIA("HDI", versiones, v, paso);
  if (ia.aviso) avisos.push(ia.aviso);
  let version = ia.elegida ?? elegida;
  if (!version && empatadas.length > 1) {
    // HDI separa sedán y hatchback solo por las puertas.
    const pv = normalizar(v.version ?? "");
    const puertas = v.puertas ?? (/\bSEDAN\b/.test(pv) ? 4 : /\b(HATCHBACK|HATCH|HB)\b/.test(pv) ? 5 : null);
    const conPuertas = puertas ? empatadas.filter((t) => t.includes(`${puertas} PUERTAS`)) : [];
    if (conPuertas.length === 1) version = conPuertas[0];
  }
  if (!version) {
    // Empate entre versiones que solo cambian de puertas o motor: se toma la primera y se avisa (como en el skill).
    if (empatadas.length > 1 && empatadas.length <= 4 && normalizar(v.version ?? "")) {
      version = empatadas[0];
      avisos.push(`HDI tiene varias versiones parecidas; se usó «${version}». Otras: ${empatadas.slice(1).join(" · ")}.`);
    } else {
      throw new ErrorCotizacion(`Hay varias versiones posibles de ${marca.texto} ${sub.elegida.texto} ${v.anio} en HDI; indica cuál: ${versiones.slice(0, 12).join(" · ")}.`);
    }
  }
  await clicGuia(page, version, "ObtenerPaquetesCoberturas");
  await renglon(page, COB.RC).waitFor({ state: "visible", timeout: 30_000 });
  await esperar(2500);
  const llave = await page.inputValue("#txtLlaveVehiculoGlm");

  // 3. Condiciones: tipo de persona y tipo de suma asegurada
  if ((datos.tipoPersona ?? "FISICA") === "MORAL") avisos.push("El robot cotizó en HDI como persona física; para persona moral hay que cambiarlo en el portal.");
  const valor = v.valor ?? "COMERCIAL";
  if (valor !== "COMERCIAL") avisos.push(`HDI: se cotizó a valor comercial (se pidió valor ${valor.toLowerCase()}).`);
  const tipoSuma = await page.$eval("#cmbSumaAsegurada", (s) => s.options[s.selectedIndex]?.text ?? "");
  if (tipoSuma !== "VALOR COMERCIAL") await page.selectOption("#cmbSumaAsegurada", { label: "VALOR COMERCIAL" });

  // 4. Paquete y frecuencias de pago
  paso("paquete y coberturas");
  const paquete = PAQUETES[cob.paquete ?? "AMPLIA"] ?? "326";
  // Primero se marca el pedido y luego se quitan los demás (HDI podría no dejar quedarse sin paquete).
  for (const id of [paquete, ...Object.values(PAQUETES).filter((x) => x !== paquete)]) {
    const k = page.locator(`input[name='chkListaPaquete[]'][id='${id}']`);
    if (!(await k.count())) continue;
    if ((await k.isChecked()) !== (id === paquete)) {
      await k.click();
      await esperar(1500);
    }
  }
  if (!(await page.locator(`input[name='chkListaPaquete[]'][id='${paquete}']`).isChecked())) {
    throw new ErrorCotizacion(`HDI no permitió elegir el paquete ${NOMBRE_PAQUETE[paquete]} para este vehículo.`);
  }
  for (const id of Object.values(FRECUENCIAS)) {
    const k = page.locator(`#frecuencia-pago-${id}`);
    if ((await k.count()) && !(await k.isChecked())) {
      await page.locator(`label.check[for="frecuencia-pago-${id}"]`).click();
      await esperar(300);
    }
  }

  // 5. Coberturas
  if (cob.paquete !== "RC" && cob.paquete !== "LIMITADA") anotar(await elegirDeducible(page, COB.DM, cob.deducibleDM ?? 5, "Daños materiales"));
  if (cob.paquete !== "RC") anotar(await elegirDeducible(page, COB.RT, cob.deducibleRT ?? 10, "Robo total"));
  if (cob.responsabilidadCivil) anotar(await elegirMonto(page, COB.RC, cob.responsabilidadCivil, "Responsabilidad civil"));
  if (cob.gastosMedicosOcupantes) anotar(await elegirMonto(page, COB.GMO, cob.gastosMedicosOcupantes, "Gastos médicos ocupantes"));
  if (cob.rcComplementariaPersonas) anotar(await elegirMonto(page, COB.RC_EXCESO_MUERTE, cob.rcComplementariaPersonas, "RC en exceso por muerte de personas"));

  // Opcionales con suma: se activan solo si se piden (HDI trae RC a ocupantes activada de fábrica).
  for (const [id, pedido, nombre] of [
    [COB.CONDUCTOR, cob.muerteConductor, "Accidentes automovilísticos al conductor"],
    [COB.RC_OCUPANTES, cob.rcDanosOcupantes, "RC por daños a los ocupantes"],
  ]) {
    if (!(await renglon(page, id).count())) {
      if (pedido) avisos.push(`«${nombre}» no está disponible en HDI.`);
      continue;
    }
    if (!(await marcar(page, id, Boolean(pedido)))) {
      avisos.push(pedido ? `No se pudo activar «${nombre}» en HDI.` : `HDI no deja quitar «${nombre}»; va incluida en el precio.`);
      continue;
    }
    if (pedido) anotar(await elegirMonto(page, id, pedido, nombre));
  }

  for (const extra of new Set(cob.extras ?? [])) {
    const [id, nombre] = EXTRAS[extra] ?? [];
    if (!id) {
      avisos.push(`El extra «${extra}» no existe en HDI o requiere capturar datos en el portal.`);
      continue;
    }
    if (!(await renglon(page, id).count()) || !(await marcar(page, id, true))) avisos.push(`«${nombre}» no está disponible en este paquete de HDI.`);
  }
  if (datos.notas) avisos.push(`El robot no aplica las notas escritas a mano: «${String(datos.notas).slice(0, 150)}». Revísalas.`);

  // 6. Calcular, aplicar el descuento máximo y volver a calcular
  paso("calculando");
  let cuerpo = await calcular(page);
  let descuento = 0;
  if (cob.bonificacionMaxima !== false) {
    const tope = Number(await page.getAttribute(`input[name='chkListaPaquete[]'][id='${paquete}']`, "topedescuento")) || 0;
    const campo = page.locator("#txtDescuentoGeneradoPasoDos");
    if (tope > 0 && (await campo.isVisible().catch(() => false))) {
      const cesion = page.locator("#txtCesionComisionPasoDos");
      if ((await cesion.count()) && aNumero(await cesion.inputValue()) !== 0) {
        await cesion.click();
        await page.keyboard.press("Control+A");
        await page.keyboard.type("0");
        await page.keyboard.press("Tab");
      }
      // Se escribe con el teclado y se confirma que quedó (si HDI lo regresa a 0, se vuelve a escribir).
      for (let i = 0; i < 3 && aNumero(await campo.inputValue()) !== tope; i++) {
        await campo.scrollIntoViewIfNeeded().catch(() => {});
        await campo.click();
        await page.keyboard.press("Control+A");
        await page.keyboard.type(String(tope), { delay: 60 });
        await page.keyboard.press("Tab");
        await esperar(1500);
      }
      if (aNumero(await campo.inputValue()) !== tope) avisos.push(`HDI no aceptó el descuento de ${tope} %.`);
      descuento = tope;
      paso(`descuento ${tope} % y recalculando`);
      cuerpo = (await calcular(page)) ?? cuerpo;
    } else if (tope > 0) {
      avisos.push("HDI no mostró el campo de descuento; se cotizó sin descuento.");
    }
  }

  // 7. Leer el resultado
  const nombrePaquete = await page.getAttribute(`input[name='chkListaPaquete[]'][id='${paquete}']`, "nombre");
  const leido = await page.evaluate((nombrePaquete) => {
    // Columna del paquete en la tabla de frecuencias (si quedaran varios paquetes, se lee solo el pedido).
    const enc = document.querySelector("#ContenidoFormasPago");
    const columnas = enc ? [...enc.children].map((c) => c.innerText.trim()) : [];
    const col = Math.max(1, columnas.indexOf(nombrePaquete));
    const paquetes = columnas.slice(1);
    const formas = {};
    for (const fila of document.querySelectorAll("#divFormasPago .row:not(#ContenidoFormasPago)")) {
      const lab = fila.children[col]?.querySelector("label[contenido]");
      if (!lab) continue;
      const nombre = fila.children[0]?.innerText.trim();
      const d = document.createElement("div");
      d.innerHTML = lab.getAttribute("contenido");
      const filas = {};
      for (const tr of d.querySelectorAll("tr")) {
        const c = [...tr.cells].map((x) => x.textContent.trim());
        if (c.length >= 2) filas[c[0]] = c[1];
      }
      formas[nombre] = { total: lab.textContent.trim(), filas };
    }
    const coberturas = [];
    const t = document.querySelector("#TablaDetalles2");
    for (const tr of t?.rows ?? []) {
      const c = [...tr.cells].map((x) => x.innerText.trim().replace(/\s+/g, " "));
      if (c[0] && c[0] !== "Cobertura") coberturas.push(c);
    }
    return { formas, coberturas, paquetes };
  }, nombrePaquete);
  if (leido.paquetes.length > 1) {
    avisos.push(`HDI calculó varios paquetes (${leido.paquetes.join(", ")}); el detalle de coberturas puede ser de otro paquete.`);
  }

  const formaPago = datos.formaPago ?? "CONTADO";
  const mia = leido.formas[ETIQUETA_FRECUENCIA[formaPago]];
  const primaTotal = aNumero(mia?.filas["A pagar"] ?? mia?.total);
  if (!primaTotal) {
    const a = await alertas(page);
    throw new ErrorCotizacion(a.length ? `HDI no dio precio: «${a.join(" · ").slice(0, 200)}»` : "No se pudo leer el precio de HDI.");
  }
  const desc = Object.keys(mia.filas).find((k) => k.startsWith("Descuento"));
  const pctLeido = desc ? Number((desc.match(/\((\d+(?:\.\d+)?)%\)/) ?? [])[1]) : null;
  if (descuento && pctLeido !== descuento) avisos.push(`HDI aplicó ${pctLeido ?? 0} % de descuento (se pidió ${descuento} %).`);
  if (formaPago !== "CONTADO" && Number(mia.filas["Recibos Sub."]) > 0) {
    avisos.push(`Primer pago ${mia.filas["1er. Exhibición"]} y ${mia.filas["Recibos Sub."]} pagos subsecuentes de ${mia.filas["Importe"]}.`);
  }
  // PDF original: «Imprimir» de la cotización (autorizado el 2026-12-16). Nunca «Guardar» ni «Solicitar Póliza».
  const impreso = await imprimirPdf(page, datos, paso).catch(async (e) => {
    paso(`sin PDF de HDI: ${e instanceof Error ? e.message.split("\n")[0] : e}`);
    await capturar(page, "HDI_pdf");
    return { pdf: null, folio: null };
  });
  const pdf = impreso.pdf;

  const resultado = {
    numeroCotizacion: impreso.folio,
    paquete: NOMBRE_PAQUETE[paquete],
    formaPago,
    primaTotal,
    primaNeta: aNumero(mia.filas["Prima Neta"]),
    derechoPoliza: aNumero(mia.filas["Derecho Poliza"]),
    iva: aNumero(mia.filas["IVA"]),
    bonificacion: pctLeido ?? (descuento || null),
    sumaAseguradaVehiculo: aNumero(cuerpo?.tarificaCotizacionParametros?.SumaAseguradaVehiculo) || null,
    otrasFormasPago: Object.entries(ETIQUETA_FRECUENCIA)
      .filter(([f]) => f !== formaPago)
      .map(([f, etq]) => ({ formaPago: f, primaTotal: aNumero(leido.formas[etq]?.filas["A pagar"] ?? leido.formas[etq]?.total) }))
      .filter((o) => o.primaTotal > 0),
    coberturas: leido.coberturas.slice(0, 40).map(([cobertura, suma, deducible]) => ({
      cobertura,
      sumaAsegurada: suma || null,
      deducible: deducible || null,
      prima: null,
    })),
    avisos: [`Vehículo en HDI: ${marca.texto} ${sub.elegida.texto} ${v.anio} ${version} (llave ${llave}); circula en ${municipio}.`, ...avisos].slice(0, 10),
  };
  return { resultado, pdf };
}

export default {
  clave: "HDI",
  nombre: "HDI",
  urlGuardia: `${SMART}/dashboard`,
  // La sesión de HDI caduca seguido (visto el 2026-11-18): se toca cada 10 min, SmartOffice y el cotizador.
  mantenerCadaMin: 10,
  esperaCarga: 6000,
  estaDentro,

  async mantener(page) {
    await page.goto(this.urlGuardia, { waitUntil: "domcontentloaded", timeout: 60_000 }).catch(() => {});
    await page.waitForTimeout(this.esperaCarga);
    if (!(await estaDentro(page))) return false;
    // También mantener viva la sesión del cotizador (otro dominio), sin abrir pestañas.
    await page
      .context()
      .request.get(`${AUTOS}/Paginas/Default/Inicio.aspx`, { timeout: 30_000 })
      .catch(() => {});
    return true;
  },

  /**
   * Cierra la sesión de HDI en el Chrome del robot (SmartOffice y el cotizador) para que la guardia vuelva a
   * entrar con las claves. Se usa cuando SmartOffice parece abierto pero el cotizador ya no deja pasar.
   */
  async olvidarSesion(page) {
    for (const url of [`${SMART}/`, `${AUTOS}/`]) {
      await page.goto(url, { waitUntil: "domcontentloaded", timeout: 30_000 }).catch(() => {});
      await page.evaluate(() => {
        try { localStorage.clear(); } catch { /* sin acceso */ }
        try { sessionStorage.clear(); } catch { /* sin acceso */ }
      }).catch(() => {});
    }
    await page.context().clearCookies({ domain: /hdi\.com\.mx$/ });
    // Las otras pestañas de HDI (la de guardia) siguen mostrando la pantalla vieja: se recargan para que
    // la guardia vea que ya no hay sesión y escriba las claves.
    for (const otra of page.context().pages()) {
      if (otra !== page && otra.url().includes("hdi.com.mx")) await otra.reload({ waitUntil: "domcontentloaded", timeout: 30_000 }).catch(() => {});
    }
  },

  camposClave: [
    ...camposUsuario("Clave de SmartOffice"),
    { clave: "tipo", etiqueta: "Entras como Agente o como Promotor", opciones: ["Agente", "Promotor"], opcional: true },
  ],
  entrar(page, claves) {
    return entrarConFormulario(page, this, claves, {
      urlEntrada: `${SMART}/`,
      estorbos: [(p) => p.locator("#onesignal-slidedown-cancel-button")],
      antesDeEscribir: async (p, c) => {
        const tipo = /promot/i.test(c.tipo ?? "") ? "Soy Promotor" : "Soy Agente";
        await p.getByText(tipo, { exact: true }).first().click({ timeout: 5000 }).catch(() => {});
        await p.waitForTimeout(800);
      },
      usuario: (p) => p.locator("input[type=text]").filter({ visible: true }),
      contrasena: (p) => p.locator("input[type=password]").filter({ visible: true }),
      boton: (p) => p.getByRole("button", { name: "ENTRAR", exact: true }),
    });
  },
  cotizar: { AUTOS: cotizarAutos },
};
