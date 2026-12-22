// MetLife — Servicios en Línea (servicios.metlife.com.mx) y su «Cotizador Linea» de gastos médicos (MédicaLife Familiar).
//
// Escaneado el 2026-12-02 con la sesión abierta en la ventana del robot:
//  - Una persona entra al portal (aquí no se guardan sus claves). Si la sesión expira, el portal manda a la página
//    pública www.metlife.com.mx.
//  - El cotizador se abre con el menú: posar el ratón en «Herramientas» y clic en «Cotizador Linea» (abrir su
//    dirección a mano a veces da «Se produjo un error»). Es un portlet en la misma página, sin marcos.
//  - Paso 1: producto (#slctTipoProd, sólo MédicaLife Familiar) y plan (#slctPlan) → «Cotizar».
//    Paso 2: selects por `name` (se cambia el valor y se dispara `change`): tipo de póliza, suma asegurada en
//    unidades (SMGMVDF; la «Equivalencia M.N.» en pesos sale en `.total-mn`), deducible, coaseguro, forma de pago,
//    estado (recarga `#municipioList` con pocos municipios), edad y género del titular, casillas de adicionales,
//    cónyuge (#chk_conyuge) y número de hijos (#nOtros) → «Siguiente».
//    Paso 3: edad y género del cónyuge y de cada hijo (`parientes[i].…`) → «Cotizar».
//    Paso 4: prima por asegurado y desglose (prima neta, recargo, derecho de póliza, IVA, prima total). No da folio.
//  - Prueba: H 49, M 46, M 16, H 12; Zapopan; Plan Más; 1,000 unidades ($3,080,400); deducible $10,000;
//    coaseguro 10 %; anual → $59,786.79 (igual que el 2026-11-18). Unos 15 s.
//  - Este portal no da el PDF (solo lo manda por correo): si la computadora tiene la app de escritorio de MetLife se
//    cotiza ahí (metlife-app.mjs). Además parece traer una tarifa vieja (ver cotizarGMM).
//  - Nunca «Terminar» (pide nombre y correo para mandárselo al cliente) ni «Venta Cerrada».

import { ErrorCotizacion, SesionCerrada, aNumero, edad, esperar, normalizar } from "../lib/pagina.mjs";
import { camposUsuario, entrarConFormulario } from "../lib/entrada.mjs";
import { appInstalada, cotizarConApp } from "./metlife-app.mjs";

const PORTAL = "https://servicios.metlife.com.mx";
const INICIO = `${PORTAL}/wps/myportal/`;

const PLAN = { INTERNACIONAL: "INTERNL", ALTO: "EJECUTIVO", MEDIO: "MAS", BASICO: "BASICO", ECONOMICO: "PRACTICO" };
const PAGO = { CONTADO: "APD", SEMESTRAL: "SPD", TRIMESTRAL: "TPD", MENSUAL: "MPD" };
const ADICIONAL = {
  DENTAL: "chk_metDentalPlus",
  VISION: "chk_vision",
  EMERGENCIA_EXTRANJERO: "chk_emergenciaext",
  CATASTROFICAS_EXTRANJERO: "chk_emergenciaCat",
  REDUCCION_DEDUCIBLE: "chk_reduccionDeducible",
  PROTECCION_GARANTIZADA: "chk_proteccionGa",
  ESTUDIANTES_EXTRANJERO: "chk_estudiantesExt",
};
// Nombre del estado en el portal cuando no coincide con el del CRM.
const ESTADO_PORTAL = {
  "CIUDAD DE MEXICO": "DISTRITO FEDERAL Y ZONA METROPOLITANA",
  "BAJA CALIFORNIA": "BAJA CALIFORNIA NORTE",
};

const pesos = (n) => `$${Number(n).toLocaleString("es-MX", { maximumFractionDigits: 2 })}`;

async function estaDentro(page) {
  if (!page.url().startsWith(`${PORTAL}/wps/myportal`)) return false;
  const texto = await page.locator("body").innerText({ timeout: 5000 }).catch(() => "");
  return /Bienvenid[oa]/.test(texto) && /Herramientas/.test(texto) && !/Inicia Sesi[oó]n/i.test(texto);
}

/** Cambia un select por su `name` y dispara `change`. Devuelve el valor que quedó. */
const poner = (p, name, valor) =>
  p.evaluate(
    ([n, v]) => {
      const s = document.getElementsByName(n)[0];
      if (!s) return null;
      s.value = v;
      s.dispatchEvent(new Event("change", { bubbles: true }));
      return s.value;
    },
    [name, String(valor)],
  );

/** Opciones de un select por `name`: [{ v, t }]. */
const opciones = (p, name) =>
  p.evaluate((n) => [...(document.getElementsByName(n)[0]?.options ?? [])].map((o) => ({ v: o.value, t: o.text.trim() })), name);

/** La opción numérica más cercana a `buscado` (valor del option = número). */
function masCercana(ops, buscado) {
  return ops
    .filter((o) => Number(o.v) > 0)
    .reduce((mejor, o) => (!mejor || Math.abs(Number(o.v) - buscado) < Math.abs(Number(mejor.v) - buscado) ? o : mejor), null);
}

async function alertas(p) {
  const a = await p.evaluate(() => window.__alertas?.splice(0) ?? []).catch(() => []);
  return a.map((x) => x.replace(/\s+/g, " ").trim()).filter(Boolean);
}

/** Mensajes de validación que MetLife escribe en la página (span.error del formulario). */
const erroresEnPagina = (p) =>
  p
    .evaluate(() => {
      const items = [...document.querySelectorAll(".error li")];
      const nodos = items.length ? items : [...document.querySelectorAll("span.error")];
      return nodos.filter((x) => x.offsetParent).map((x) => x.innerText.replace(/\s+/g, " ").replace(/£/g, "ú").trim()).filter(Boolean);
    })
    .then((a) => [...new Set(a)])
    .catch(() => []);

/** Abre el cotizador desde el menú Herramientas → «Cotizador Linea» y espera el paso 1. */
async function abrirCotizador(p) {
  await p.goto(INICIO, { waitUntil: "domcontentloaded", timeout: 60_000 }).catch(() => {});
  await p.waitForTimeout(3000);
  if (!(await estaDentro(p))) throw new SesionCerrada("La sesión de MetLife expiró: alguien debe volver a entrar.");
  for (let intento = 1; intento <= 3; intento++) {
    await p.getByText("Herramientas", { exact: true }).first().hover();
    await p.waitForTimeout(800);
    const enlace = p.getByText("Cotizador Linea", { exact: true }).first();
    if (await enlace.isVisible().catch(() => false)) {
      await enlace.click();
      await p.waitForLoadState("domcontentloaded").catch(() => {});
      for (let i = 0; i < 30; i++) {
        if (await p.locator("#slctPlan").isVisible().catch(() => false)) return;
        // Si el portlet se quedó en otro paso, «Nueva Cotización» lo regresa al inicio.
        const nueva = p.getByRole("button", { name: /^Nueva/ }).first();
        if (i === 6 && (await nueva.isVisible().catch(() => false))) await nueva.click().catch(() => {});
        await esperar(500);
      }
    }
    if (!(await estaDentro(p))) throw new SesionCerrada("La sesión de MetLife expiró: alguien debe volver a entrar.");
    await p.goto(INICIO, { waitUntil: "domcontentloaded", timeout: 60_000 }).catch(() => {});
    await p.waitForTimeout(3000);
  }
  throw new Error("No abrió el Cotizador Linea de MetLife.");
}

/**
 * Lee el paso 4 (resultado). Cada dato es un renglón `th | td` dentro de un `div.fieldset` con su título
 * (`.legend`): «Asegurado Titular», «Otros Asegurados», «Coberturas Adicionales Solicitadas», «Desglose de Primas».
 */
async function leerResultado(p) {
  const filas = await p.evaluate(() =>
    [...document.querySelectorAll("tr")]
      .filter((tr) => tr.querySelector("th") && tr.querySelector("td"))
      .map((tr) => ({
        s: tr.closest(".fieldset")?.querySelector(".legend")?.innerText.trim() ?? "",
        k: tr.querySelector("th").innerText.replace(/\s+/g, " ").trim(),
        v: tr.querySelector("td").innerText.replace(/\s+/g, " ").trim(),
      })),
  );
  const personas = [];
  for (const f of filas) {
    if (/^Asegurado Titular/i.test(f.s) && personas.length === 0) personas.push({ tipo: "Titular" });
    if (/^Otros Asegurados/i.test(f.s) && f.k === "Tipo Asegurado") personas.push({ tipo: f.v });
    if (!/^(Asegurado Titular|Otros Asegurados)/i.test(f.s) || !personas.length) continue;
    const x = personas.at(-1);
    if (f.k === "Edad") x.edad = f.v;
    if (/^G[eé]nero$/i.test(f.k)) x.genero = f.v;
    if (f.k === "Prima") x.prima = aNumero(f.v);
  }
  const desglose = (re) => aNumero(filas.find((f) => /^Desglose/i.test(f.s) && re.test(f.k))?.v);
  return {
    personas,
    adicionales: filas.filter((f) => /^Coberturas Adicionales/i.test(f.s)).map((f) => ({ nombre: f.k, valor: f.v })),
    primaNeta: desglose(/^Prima Neta/i),
    recargo: desglose(/^Recargo/i),
    derechoPoliza: desglose(/^Derecho/i),
    iva: desglose(/^IVA/i),
    primaTotal: desglose(/^Prima Total/i),
  };
}

async function cotizarEnPortal(page, datos, { registrar } = {}) {
  const p = page;
  const paso = (m) => registrar?.(`  MetLife: ${m}`);
  const avisos = ["Precio de pantalla de MetLife; no da número de cotización."];

  const asegurados = datos.asegurados ?? [];
  const titular = asegurados[0];
  if (!titular?.fechaNacimiento) throw new ErrorCotizacion("Falta la fecha de nacimiento del titular.");
  const conyuges = asegurados.filter((a, i) => i > 0 && a.parentesco === "CONYUGE");
  const hijos = asegurados.filter((a, i) => i > 0 && a.parentesco !== "CONYUGE");
  if (conyuges.length > 1) throw new ErrorCotizacion("MetLife acepta un solo cónyuge por póliza.");
  const plan = PLAN[datos.plan] ?? "MAS";
  if (!PLAN[datos.plan]) avisos.push(`Plan «${datos.plan}» sin equivalente en MetLife; se cotizó el Plan Más.`);

  await abrirCotizador(p);
  paso("cotizador abierto");

  // Paso 1: producto y plan.
  await poner(p, "tipo_prod", "MEDICAFAM");
  await p.selectOption("#slctPlan", plan);
  const nombrePlan = (await opciones(p, "tipo_plan")).find((o) => o.v === plan)?.t ?? plan;
  await p.getByRole("button", { name: "Cotizar" }).first().click();
  await p.waitForLoadState("domcontentloaded").catch(() => {});
  for (let i = 0; i < 40 && !(await p.locator("[name=slct_suma_asegurada]").count()); i++) await esperar(500);
  if (!(await p.locator("[name=slct_suma_asegurada]").count())) {
    const a = await alertas(p);
    throw new Error(`MetLife no pasó al paso 2${a.length ? `: ${a.join(" / ")}` : ""}.`);
  }
  await esperar(1000);

  // Paso 2: información general.
  await poner(p, "slct_tipo_poliza", "N");

  // Suma asegurada: el portal la maneja en unidades; se busca la de equivalencia en pesos más cercana.
  const equivalencia = async () => aNumero(await p.locator(".total-mn").first().innerText().catch(() => ""));
  let sumaTexto = null;
  let sumaPesos = null;
  if (datos.sumaAsegurada) {
    const ops = (await opciones(p, "slct_suma_asegurada")).filter((o) => Number(o.v) > 0);
    await poner(p, "slct_suma_asegurada", ops[0].v);
    await esperar(800);
    const porUnidad = (await equivalencia()) / Number(ops[0].v);
    if (!(porUnidad > 0)) throw new Error("MetLife no mostró la equivalencia en pesos de la suma asegurada.");
    const elegida = ops.reduce((m, o) =>
      Math.abs(Number(o.v) * porUnidad - datos.sumaAsegurada) < Math.abs(Number(m.v) * porUnidad - datos.sumaAsegurada) ? o : m,
    );
    await poner(p, "slct_suma_asegurada", elegida.v);
    await esperar(800);
    sumaPesos = await equivalencia();
    sumaTexto = pesos(sumaPesos);
    avisos.push(`Suma asegurada MetLife: ${elegida.t} unidades = ${sumaTexto}${sumaPesos === datos.sumaAsegurada ? "" : ` (se pidió ${pesos(datos.sumaAsegurada)})`}.`);
  } else {
    // Sin suma pedida: MetLife no acepta «Sin Límite» en pólizas nuevas; se usa la de 1,000 unidades (~$3 millones).
    const v = await p.evaluate(() => document.getElementsByName("slct_suma_asegurada")[0].value);
    const ops = (await opciones(p, "slct_suma_asegurada")).filter((o) => Number(o.v) > 0);
    const o = Number(v) > 0 ? ops.find((x) => x.v === v) : (ops.find((x) => x.v === "1000") ?? ops[0]);
    await poner(p, "slct_suma_asegurada", o.v);
    await esperar(800);
    sumaPesos = await equivalencia();
    sumaTexto = pesos(sumaPesos);
    avisos.push(`Suma asegurada MetLife: ${o.t} unidades = ${sumaTexto} (no se pidió una; MetLife no acepta «sin límite» en pólizas nuevas).`);
  }

  // Deducible: exacto o el más cercano.
  if (datos.deducible) {
    const ops = await opciones(p, "slct_deducible");
    const o = masCercana(ops, datos.deducible);
    await poner(p, "slct_deducible", o.v);
    if (Number(o.v) !== datos.deducible) avisos.push(`MetLife no tiene deducible de ${pesos(datos.deducible)}; se cotizó con ${o.t}.`);
  }
  const deducible = aNumero(await p.evaluate(() => {
    const s = document.getElementsByName("slct_deducible")[0];
    return s.options[s.selectedIndex]?.text ?? "";
  }));

  // Coaseguro: «-1» es 0 %.
  if (datos.coaseguro !== null && datos.coaseguro !== undefined) {
    // «-1» es 0 %, pero MetLife no lo acepta en pólizas nuevas («No puede elegir 0% de coaseguro para Venta Nueva»).
    const ops = (await opciones(p, "slct_coaseguroNac")).filter((o) => Number(o.v) > 0).map((o) => ({ ...o, n: Number(o.v) }));
    const o = ops.reduce((m, x) => (Math.abs(x.n - datos.coaseguro) < Math.abs(m.n - datos.coaseguro) ? x : m));
    await poner(p, "slct_coaseguroNac", o.v);
    if (o.n !== datos.coaseguro) {
      avisos.push(`MetLife no tiene coaseguro de ${datos.coaseguro} %${datos.coaseguro === 0 ? " en pólizas nuevas" : ""}; se cotizó con ${o.t}.`);
    }
  }
  const coaseguro = await p.evaluate(() => {
    const s = document.getElementsByName("slct_coaseguroNac")[0];
    return s.options[s.selectedIndex]?.text ?? "";
  });

  const formaPago = PAGO[datos.formaPago] ? datos.formaPago : "CONTADO";
  await poner(p, "slct_forma_pago", PAGO[formaPago]);

  // Estado y municipio (la tarifa cambia por zona). El Estado de México conurbado va con el Distrito Federal.
  const muniBuscado = normalizar(datos.municipio);
  const estados = await opciones(p, "slct_estado");
  const porNombre = (nombre) => estados.find((o) => normalizar(o.t) === nombre) ?? estados.find((o) => normalizar(o.t).startsWith(nombre.split(" ")[0]));
  let estado = porNombre(ESTADO_PORTAL[datos.estado] ?? normalizar(datos.estado));
  if (!estado) throw new ErrorCotizacion(`MetLife no tiene el estado «${datos.estado}» en su cotizador.`);
  const elegirEstado = async (o) => {
    await poner(p, "slct_estado", o.v);
    await esperar(3000);
    return opciones(p, "slct_municpio");
  };
  let munis = await elegirEstado(estado);
  if (datos.estado === "ESTADO DE MEXICO") {
    const df = porNombre(ESTADO_PORTAL["CIUDAD DE MEXICO"]);
    const conurbados = await elegirEstado(df);
    if (conurbados.some((o) => normalizar(o.t) === muniBuscado)) {
      estado = df;
      munis = conurbados;
    } else {
      munis = await elegirEstado(estado);
    }
  }
  let muni =
    munis.find((o) => normalizar(o.t) === muniBuscado) ??
    (datos.estado === "CIUDAD DE MEXICO" ? munis.find((o) => /MEXICO/.test(normalizar(o.t))) : null) ??
    munis.find((o) => /^OTROS/.test(normalizar(o.t)));
  if (!muni) {
    muni = munis[0];
    if (!muni) throw new Error("MetLife no cargó los municipios.");
  }
  await poner(p, "slct_municpio", muni.v);

  // Titular.
  await p.locator("[name=txt_edad]").fill(String(edad(titular.fechaNacimiento)));
  await poner(p, "slct_genero", titular.sexo === "M" ? "F" : "M");

  // Adicionales: sólo lo pedido.
  const pedidos = new Set(datos.adicionales ?? []);
  for (const [clave, name] of Object.entries(ADICIONAL)) {
    const casilla = p.locator(`[name=${name}]`).first();
    if ((await casilla.isChecked().catch(() => false)) !== pedidos.has(clave)) await casilla.click();
  }
  let muerte = "-1";
  if (pedidos.has("MUERTE_ACCIDENTAL")) {
    const enNotas = aNumero(String(datos.notas ?? "").match(/muerte[^$\d]{0,40}\$?\s*([\d,]{5,})/i)?.[1]);
    const ops = await opciones(p, "slct_muerteAccidental");
    const o = masCercana(ops, enNotas ?? 100_000);
    muerte = o.v;
    if (enNotas && Number(o.v) !== enNotas) avisos.push(`Muerte accidental: MetLife no tiene ${pesos(enNotas)}; se cotizó con ${o.t}.`);
  }
  await poner(p, "slct_muerteAccidental", muerte);
  await poner(p, "slct_incrementoTabulador", "100");
  await poner(p, "slct_ultimoGasto", "-1");
  await poner(p, "slct_rentaDiaria", "-1");
  for (const clave of pedidos) if (!ADICIONAL[clave] && clave !== "MUERTE_ACCIDENTAL") avisos.push(`MetLife no tiene el adicional «${clave}»; no va incluido.`);

  // Dependientes.
  const conyuge = p.locator("#chk_conyuge");
  if ((await conyuge.isChecked()) !== conyuges.length > 0) await conyuge.click();
  await p.locator("#nOtros").fill(String(hijos.length));
  await p.locator("#nOtros").press("Tab");
  await esperar(500);
  await alertas(p);

  const hayDependientes = conyuges.length > 0 || hijos.length > 0;
  await p.getByRole("button", { name: "Siguiente" }).click();
  await p.waitForLoadState("domcontentloaded").catch(() => {});
  const listoPaso = async (re) => {
    for (let i = 0; i < 60; i++) {
      if (re instanceof RegExp ? re.test(await p.locator("body").innerText().catch(() => "")) : await p.locator(re).count()) return true;
      const a = [...(await alertas(p)), ...(await erroresEnPagina(p))];
      if (a.length) throw new ErrorCotizacion(`MetLife no cotizó: «${a.join(" / ").slice(0, 200)}».`);
      await esperar(500);
    }
    return false;
  };

  // Paso 3: edades y géneros de los dependientes (sin dependientes MetLife puede ir directo al resultado).
  if (hayDependientes) {
    if (!(await listoPaso(conyuges.length ? "[name=txt_edad_conyuge]" : "[name='parientes[0].edad']"))) {
      throw new Error("MetLife no pasó al paso de dependientes.");
    }
    await esperar(800);
    if (conyuges.length) {
      await p.locator("[name=txt_edad_conyuge]").fill(String(edad(conyuges[0].fechaNacimiento)));
      await poner(p, "slct_conyugueGenero", conyuges[0].sexo === "H" ? "M" : "F");
    }
    for (const [i, h] of hijos.entries()) {
      await poner(p, `parientes[${i}].descripcionParentesco`, "H");
      await p.locator(`[name='parientes[${i}].edad']`).fill(String(edad(h.fechaNacimiento)));
      await poner(p, `parientes[${i}].genero`, h.sexo === "H" ? "M" : "F");
    }
    paso("dependientes listos");
    await p.getByRole("button", { name: /^cotizar$/i }).first().click();
    await p.waitForLoadState("domcontentloaded").catch(() => {});
  }

  // Paso 4: resultado.
  if (!(await listoPaso(/Prima Total/))) {
    // Sin dependientes puede quedar un paso intermedio con «Cotizar».
    const boton = p.getByRole("button", { name: /^cotizar$/i }).first();
    if (!hayDependientes && (await boton.isVisible().catch(() => false))) {
      await boton.click();
      await p.waitForLoadState("domcontentloaded").catch(() => {});
    }
    if (!(await listoPaso(/Prima Total/))) throw new Error("MetLife no mostró el resultado de la cotización.");
  }
  await esperar(800);
  const r = await leerResultado(p);
  if (!r.primaTotal) throw new Error("No se pudo leer la prima total de MetLife.");
  paso(`prima total ${r.primaTotal}`);

  const deducibleTexto = `${deducible ? pesos(deducible) : "—"} · coaseguro ${coaseguro}`;
  const etiqueta = (x) => {
    const tipo = { Conyuge: "Cónyuge" }[x.tipo] ?? x.tipo;
    const sexo = /^F/i.test(x.genero ?? "") ? "M" : "H";
    return /^Hij/.test(tipo) ? `${tipo} ${x.edad}` : `${tipo} ${sexo} ${x.edad}`;
  };
  const coberturas = [
    ...r.personas.map((x) => ({ cobertura: etiqueta(x), sumaAsegurada: sumaTexto, deducible: deducibleTexto, prima: x.prima })),
    ...r.adicionales
      .filter((a) => !/Tabulador/i.test(a.nombre) || a.valor !== "100%")
      .map((a) => ({ cobertura: a.nombre, sumaAsegurada: a.valor || null, deducible: null, prima: null })),
  ];
  if (r.recargo) avisos.push(`Incluye ${pesos(r.recargo)} de recargo por pago ${formaPago.toLowerCase()}.`);
  if (normalizar(muni.t) !== muniBuscado && datos.estado !== "CIUDAD DE MEXICO") avisos.push(`Zona MetLife: ${estado.t}, ${muni.t} (el municipio «${datos.municipio}» no tiene tarifa propia).`);
  if (datos.notas) avisos.push(`El robot no aplica las notas escritas a mano: «${String(datos.notas).slice(0, 150)}». Revísalas.`);

  // Deja el cotizador al inicio para la siguiente (nunca «Terminar» ni «Venta Cerrada»).
  await p.getByRole("button", { name: /^Nueva/ }).first().click({ timeout: 5000 }).catch(() => {});

  return {
    resultado: {
      numeroCotizacion: null,
      paquete: `MédicaLife Familiar ${nombrePlan}`,
      formaPago,
      primaTotal: r.primaTotal,
      primaNeta: r.primaNeta,
      derechoPoliza: r.derechoPoliza,
      iva: r.iva,
      bonificacion: null,
      sumaAseguradaVehiculo: null,
      otrasFormasPago: [],
      coberturas: coberturas.slice(0, 40),
      avisos: avisos.slice(0, 10),
    },
  };
}

/**
 * Con la app de escritorio instalada se cotiza ahí (precio y PDF, sin sesión). Si falla NO se usa el cotizador en línea:
 * trae una tarifa vieja. Visto el 2026-12-22 con la misma persona y coberturas: en línea $11,457.65 (1,000 unidades =
 * $3,080,400, el salario mínimo de 2019) y en la app $27,444.42 (1,000 UMAM = $3,566,220, la UMA de 2026).
 */
async function cotizarGMM(page, datos, ctx = {}) {
  if (appInstalada()) {
    try {
      return await cotizarConApp(datos, ctx);
    } catch (e) {
      if (e instanceof ErrorCotizacion) throw e;
      const motivo = (e instanceof Error ? e.message : String(e)).split("\n")[0];
      ctx.registrar?.(`  MetLife: la app de escritorio no pudo: ${motivo}`);
      throw new ErrorCotizacion(`La app de escritorio de MetLife no pudo cotizar: ${motivo}`.slice(0, 280));
    }
  }
  const salida = await cotizarEnPortal(page, datos, ctx);
  salida.resultado.avisos = [
    "OJO: el cotizador en línea de MetLife parece traer una tarifa vieja (más barata que la real). Instala la app de escritorio de MetLife en la computadora del robot para el precio vigente y su PDF.",
    ...salida.resultado.avisos,
  ].slice(0, 10);
  return salida;
}

export default {
  clave: "METLIFE",
  nombre: "MetLife",
  urlGuardia: INICIO,
  mantenerCadaMin: 10,
  esperaCarga: 4000,
  estaDentro,

  async mantener(page) {
    await page.goto(this.urlGuardia, { waitUntil: "domcontentloaded", timeout: 60_000 }).catch(() => {});
    await page.waitForTimeout(this.esperaCarga);
    return estaDentro(page);
  },

  camposClave: camposUsuario("Usuario de Servicios en Línea"),
  entrar(page, claves) {
    return entrarConFormulario(page, this, claves, {
      urlEntrada: `${PORTAL}/wps/portal/`,
      usuario: (p) => p.locator("input[name=usuario]"),
      contrasena: (p) => p.locator("input[name=clave]"),
      boton: (p) => p.getByRole("button", { name: "Ingresar" }),
    });
  },
  cotizar: { GMM: cotizarGMM },
  sinSesion: appInstalada,
};
