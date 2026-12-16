// Comparativo en PDF de un envío del multicotizador: todas las aseguradoras que dieron precio lado a lado,
// con la opción recomendada resaltada. Va al cliente final con la marca de la agencia. El resumen de cada
// una (pdf.ts) y el PDF oficial de la aseguradora se descargan aparte. Sin dependencias del servidor.
//
// «Recomendada»: la que marcó el asesor o, si no marcó ninguna, la de menor precio; el PDF dice cuál de
// las dos razones es, para no presentar como consejo lo que solo es el precio más bajo.

import { PDFDocument, rgb, StandardFonts, type PDFFont, type PDFPage } from "pdf-lib";

import { COLOR_MARCA_PREDETERMINADO } from "@/lib/agencias/marca";
import { colorTextoSobre, normalizarHex } from "@/lib/color";
import { nombreAseguradora } from "@/lib/cotizador/aseguradoras";
import { ETIQUETA_NIVEL, ETIQUETA_PARENTESCO, type DatosCotizacionGMM } from "@/lib/cotizador/gmm";
import { ahorroContraActual } from "@/lib/cotizador/igualar";
import {
  aRgb,
  FONDO,
  GRIS,
  incrustarLogo,
  LINEA,
  limpiador,
  paqueteLegible,
  partirTexto,
  TINTA,
  valorCelda,
  type MarcaPdf,
} from "@/lib/cotizador/pdf";
import {
  edadEn,
  ETIQUETA_FORMA_PAGO,
  type DatosCotizacionAuto,
  type FormaPago,
  type PolizaActual,
  type RenglonCobertura,
  type ResultadoCotizacion,
} from "@/lib/cotizador/reglas";
import { formatFecha, formatMoneda } from "@/lib/format";

export type OpcionComparativo = {
  id: string;
  aseguradora: string;
  resultado: ResultadoCotizacion;
};

export type ComparativoParaPdf = {
  opciones: OpcionComparativo[];
  /** La que marcó el asesor; null = la de menor precio. */
  recomendadaId: string | null;
  /** Claves de las aseguradoras del envío que no tienen precio (no se pudo o siguen en curso). */
  sinPrecio: string[];
  /** Cuándo se cotizó (yyyy-mm-dd). */
  fecha: string;
} & ({ ramo: "AUTOS"; datos: DatosCotizacionAuto; polizaActual: PolizaActual | null } | { ramo: "GMM"; datos: DatosCotizacionGMM; polizaActual?: null });

export type Recomendacion = { opcion: OpcionComparativo; motivo: "ASESOR" | "PRECIO"; masBarata: OpcionComparativo };

/** La que eligió el asesor (si está entre las opciones) o la de menor precio. */
export function elegirRecomendada(opciones: OpcionComparativo[], pedida: string | null): Recomendacion | null {
  if (opciones.length === 0) return null;
  const masBarata = opciones.reduce((a, b) => (b.resultado.primaTotal < a.resultado.primaTotal ? b : a));
  const elegida = pedida ? opciones.find((o) => o.id === pedida) : undefined;
  return elegida ? { opcion: elegida, motivo: "ASESOR", masBarata } : { opcion: masBarata, motivo: "PRECIO", masBarata };
}

/** La recomendada primero; después de la más barata a la más cara. */
export function ordenarOpciones(opciones: OpcionComparativo[], recomendadaId: string | null): OpcionComparativo[] {
  return [...opciones].sort(
    (a, b) =>
      Number(b.id === recomendadaId) - Number(a.id === recomendadaId) ||
      a.resultado.primaTotal - b.resultado.primaTotal ||
      a.aseguradora.localeCompare(b.aseguradora)
  );
}

const sinAcentos = (t: string) => t.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

/** Coberturas de autos que se comparan renglón por renglón; cada aseguradora las nombra distinto. */
const CATEGORIAS_AUTO: { titulo: string; es: RegExp; no?: RegExp }[] = [
  { titulo: "Daños materiales", es: /danos? materiales/ },
  { titulo: "Robo total", es: /^robo total/ },
  { titulo: "Responsabilidad civil", es: /responsabilidad civil|^r\.? ?c\.?\b/, no: /exceso|usa|canada|extranjero|extension|complementaria|muerte|ocupantes/ },
  { titulo: "Gastos médicos ocupantes", es: /gastos medicos/ },
  { titulo: "Accidentes al conductor", es: /accidentes? al conductor|muerte del conductor/ },
  { titulo: "Asistencia legal", es: /legal/ },
  { titulo: "Asistencia vial", es: /asistencia (vial|completa)|^asistencia$/ },
  { titulo: "Cristales", es: /cristal/ },
  { titulo: "Llantas y rines", es: /llanta|\brines?\b/ },
];

/**
 * Uniforma lo que cada aseguradora escribe distinto: «AMPARADA» → «Amparada», «0025%» y «5 %» → «25%» y
 * «5%», «$340,008.00» → «$340,008». Quita «Suma asegurada»/«Deducible» que repiten algunas.
 */
const valor = (v: string | null) => {
  const t = valorCelda(v)
    .replace(/(\d) %/g, "$1%")
    .replace(/\b0+(\d+(?:\.\d+)?%)/g, "$1")
    .replace(/(\$[\d,]+)\.00\b/g, "$1");
  return /^[A-ZÁÉÍÓÚÑ ]{4,}$/.test(t) ? t.charAt(0) + t.slice(1).toLowerCase() : t;
};

/** Suma asegurada y deducible de un renglón, en una celda. */
function celdaCobertura(k: RenglonCobertura): string {
  const suma = valor(k.sumaAsegurada);
  const deducible = valor(k.deducible);
  const sinDeducible = deducible === "—" || /^(ninguno|no aplica|n\/a)$/i.test(deducible);
  return [suma !== "—" ? suma : null, sinDeducible ? null : `deducible ${deducible}`].filter(Boolean).join(" · ") || "Incluida";
}

/** Palabra que distingue dos renglones de la misma cobertura (RC bienes / personas, DM total / parcial). */
const calificativo = (nombre: string): string | null => {
  const m = sinAcentos(nombre).match(/\b(bienes|personas|terceros|total|parcial)\b/);
  return m ? m[1].charAt(0).toUpperCase() + m[1].slice(1) : null;
};

/** `chica`: letra menor, para listas largas (otras coberturas). */
export type FilaComparativo = { titulo: string; valores: string[]; precio?: boolean; chica?: boolean };

const ORDEN_PAGOS: FormaPago[] = ["CONTADO", "SEMESTRAL", "TRIMESTRAL", "MENSUAL"];

/** Renglones de precio: el total cotizado y las demás formas de pago que dio cada aseguradora. */
function filasPrecio(opciones: OpcionComparativo[]): FilaComparativo[] {
  const formas = new Set(opciones.map((o) => o.resultado.formaPago));
  const filas: FilaComparativo[] = [
    {
      titulo: formas.size === 1 ? `Precio al año, ${opciones[0].resultado.formaPago === "CONTADO" ? "contado" : ETIQUETA_FORMA_PAGO[opciones[0].resultado.formaPago].toLowerCase()}` : "Precio total al año",
      valores: opciones.map((o) => formatMoneda(o.resultado.primaTotal)),
      precio: true,
    },
    ...(formas.size > 1 ? [{ titulo: "Forma de pago cotizada", valores: opciones.map((o) => ETIQUETA_FORMA_PAGO[o.resultado.formaPago]) }] : []),
  ];
  for (const forma of ORDEN_PAGOS) {
    const precios = opciones.map((o) =>
      o.resultado.formaPago === forma ? null : o.resultado.otrasFormasPago.find((x) => x.formaPago === forma)?.primaTotal ?? null
    );
    if (precios.every((p) => p === null)) continue;
    filas.push({
      titulo: `Pagando ${ETIQUETA_FORMA_PAGO[forma].toLowerCase()} (total al año)`,
      valores: precios.map((p, i) => (p !== null ? formatMoneda(p) : opciones[i].resultado.formaPago === forma ? "Es la cotizada" : "—")),
    });
  }
  return filas;
}

const PERSONA = /^(titular|c[oó]nyuge|hij[oa]|dependiente|asegurad)/i;

/** Renglones del comparativo, sin contar el encabezado con el nombre de cada aseguradora. */
export function filasComparativo(c: Pick<ComparativoParaPdf, "ramo" | "polizaActual">, opciones: OpcionComparativo[]): FilaComparativo[] {
  const filas = filasPrecio(opciones);

  if (c.ramo === "AUTOS") {
    const actual = c.polizaActual;
    if (actual?.primaTotal) {
      filas.push({
        titulo: `Contra lo que paga hoy (${formatMoneda(actual.primaTotal)})`,
        valores: opciones.map((o) => {
          const a = ahorroContraActual(actual, o.resultado);
          if (!a) return "—";
          return a.monto >= 0 ? `Ahorra ${formatMoneda(a.monto)} (${a.porcentaje.toLocaleString("es-MX")}%)` : `${formatMoneda(-a.monto)} más`;
        }),
      });
    }
    filas.push({ titulo: "Paquete", valores: opciones.map((o) => paqueteLegible(o.resultado.paquete)) });

    // Cada cobertura va a la primera categoría que la reconoce; las demás, a «Otras coberturas».
    const porOpcion = opciones.map((o) => {
      const grupos = new Map<string, RenglonCobertura[]>();
      const otras: string[] = [];
      for (const k of o.resultado.coberturas) {
        const n = sinAcentos(k.cobertura);
        const cat = CATEGORIAS_AUTO.find((x) => x.es.test(n) && !x.no?.test(n));
        if (cat) grupos.set(cat.titulo, [...(grupos.get(cat.titulo) ?? []), k]);
        else otras.push(k.cobertura);
      }
      return { grupos, otras };
    });
    for (const cat of CATEGORIAS_AUTO) {
      if (!porOpcion.some((p) => p.grupos.has(cat.titulo))) continue;
      filas.push({
        titulo: cat.titulo,
        valores: porOpcion.map((p) => {
          const renglones = p.grupos.get(cat.titulo);
          if (!renglones) return "—";
          const celdas = [...new Set(renglones.map(celdaCobertura))];
          if (renglones.length === 1) return celdas[0];
          // Varios renglones (RC bienes y personas, DM total y parcial): si valen lo mismo, una vez.
          const nombres = renglones.map((k) => calificativo(k.cobertura));
          if (celdas.length === 1) {
            return nombres.every(Boolean) ? `${celdas[0]} (${nombres.map((n) => n!.toLowerCase()).join(" y ")})` : celdas[0];
          }
          return renglones.map((k, i) => `${nombres[i] ?? k.cobertura}: ${celdaCobertura(k)}`).join("; ");
        }),
      });
    }
    if (porOpcion.some((p) => p.otras.length > 0)) {
      filas.push({ titulo: "Otras coberturas incluidas", valores: porOpcion.map((p) => p.otras.join(", ") || "—"), chica: true });
    }
    return filas;
  }

  // Gastos médicos: cada aseguradora reporta suma, deducible y coaseguro a su manera (en el renglón del
  // titular o en uno de condiciones); se buscan en todos sus renglones.
  filas.push({ titulo: "Plan", valores: opciones.map((o) => paqueteLegible(o.resultado.paquete)) });
  const textos = (o: OpcionComparativo) => o.resultado.coberturas.flatMap((k) => [k.cobertura, k.sumaAsegurada ?? "", k.deducible ?? ""]);
  filas.push({
    titulo: "Suma asegurada",
    valores: opciones.map((o) => {
      const directa = o.resultado.coberturas.find((k) => k.sumaAsegurada)?.sumaAsegurada;
      if (directa) return valor(directa);
      const entre = textos(o).join(" ").match(/\(\$[\d,.]+\)/);
      return entre ? entre[0].slice(1, -1) : "—";
    }),
  });
  filas.push({
    titulo: "Deducible",
    valores: opciones.map((o) => {
      const d = o.resultado.coberturas.find((k) => k.deducible)?.deducible;
      return d ? valor(d.split(" · ")[0]) : "—";
    }),
  });
  filas.push({
    titulo: "Coaseguro",
    valores: opciones.map((o) => {
      const m = textos(o).join(" ").match(/coaseguro (\d+ ?%)(?: \(tope ([^)]+)\))?/i);
      return m ? `${m[1].replace(" ", "")}${m[2] ? ` (tope ${m[2]})` : ""}` : "—";
    }),
  });
  filas.push({
    titulo: "Prima por persona",
    valores: opciones.map(
      (o) =>
        o.resultado.coberturas
          .filter((k) => PERSONA.test(k.cobertura) && k.prima !== null)
          .map((k) => `${k.cobertura.replace(/^(.+?) [HM] (\d{1,3})$/, "$1, $2 años")}: ${formatMoneda(k.prima!)}`)
          .join("; ") || "—"
    ),
  });
  filas.push({
    titulo: "Coberturas adicionales",
    valores: opciones.map(
      (o) =>
        o.resultado.coberturas
          .filter((k) => !PERSONA.test(k.cobertura) && !/umam|coaseguro|^gastos medicos \d/i.test(sinAcentos(k.cobertura)))
          .map((k) => (k.prima ? `${k.cobertura} (${formatMoneda(k.prima)})` : k.cobertura))
          .join(", ") || "—"
    ),
    chica: true,
  });
  return filas;
}

/** «Comparativo MAZDA 3 2017 2026-12-16.pdf» o «Comparativo Gastos medicos ANA RUIZ 2026-12-16.pdf». */
export function nombreComparativo(
  c: { fecha: string; opciones?: readonly unknown[] } & ({ ramo: "AUTOS"; datos: DatosCotizacionAuto } | { ramo: "GMM"; datos: DatosCotizacionGMM })
): string {
  const que =
    c.ramo === "AUTOS"
      ? [c.datos.vehiculo.marca, c.datos.vehiculo.modelo, c.datos.vehiculo.anio]
      : ["Gastos medicos", c.datos.asegurados[0]?.nombre];
  const partes = [c.opciones?.length === 1 ? "Cotizacion" : "Comparativo", ...que, c.fecha].filter((p) => p !== null && p !== undefined && String(p).trim() !== "");
  return `${partes.join(" ").replace(/[\\/:*?"<>|\r\n]+/g, "_").slice(0, 150)}.pdf`;
}

/** Carta horizontal: caben más aseguradoras lado a lado. */
const HOJA: [number, number] = [792, 612];
const MARGEN = 36;
const ANCHO = HOJA[0] - MARGEN * 2;
const PIE = 47;
const COLUMNA_CONCEPTO = 150;
/** Aseguradoras por página; con más, el cuadro sigue en la siguiente. */
export const OPCIONES_POR_PAGINA = 5;
const VERDE = rgb(0.08, 0.5, 0.29);

export async function pdfComparativo(c: ComparativoParaPdf, marca: MarcaPdf): Promise<Uint8Array> {
  const rec = elegirRecomendada(c.opciones, c.recomendadaId);
  if (!rec) throw new Error("El comparativo necesita al menos una cotización con precio.");
  const opciones = ordenarOpciones(c.opciones, rec.opcion.id);

  const doc = await PDFDocument.create();
  const normal = await doc.embedFont(StandardFonts.Helvetica);
  const negrita = await doc.embedFont(StandardFonts.HelveticaBold);
  const limpio = limpiador(normal);
  const hex = normalizarHex(marca.colorHex) ?? COLOR_MARCA_PREDETERMINADO;
  const color = aRgb(hex);
  const sobreColor = aRgb(colorTextoSobre(hex));
  const derecha = HOJA[0] - MARGEN;

  const tituloDoc = `${c.opciones.length === 1 ? "Cotización" : "Comparativo"} de ${c.ramo === "GMM" ? "gastos médicos" : "seguro de auto"}`;
  doc.setTitle(limpio(tituloDoc));
  doc.setAuthor(limpio(marca.nombre));
  doc.setCreationDate(new Date());

  let pagina: PDFPage = doc.addPage(HOJA);
  let y = HOJA[1] - MARGEN;
  const partir = (t: string, ancho: number, tam: number, fuente: PDFFont = normal) => partirTexto(limpio, t, ancho, tam, fuente);
  const escribir = (t: string, x: number, yy: number, tam: number, o: { fuente?: PDFFont; tinta?: ReturnType<typeof rgb>; derecha?: boolean } = {}) => {
    const fuente = o.fuente ?? normal;
    const s = limpio(t);
    pagina.drawText(s, { x: o.derecha ? x - fuente.widthOfTextAtSize(s, tam) : x, y: yy, size: tam, font: fuente, color: o.tinta ?? TINTA });
  };

  // Encabezado.
  const logo = await incrustarLogo(doc, marca.logo);
  const encabezado = (continuacion: boolean) => {
    if (logo) {
      const escala = Math.min(150 / logo.width, 40 / logo.height);
      pagina.drawImage(logo, { x: MARGEN, y: y - logo.height * escala, width: logo.width * escala, height: logo.height * escala });
    } else {
      escribir(partir(marca.nombre, 250, 16, negrita)[0], MARGEN, y - 24, 16, { fuente: negrita });
    }
    const titulo = tituloDoc;
    escribir(continuacion ? `${titulo} (continuación)` : titulo, derecha, y - 13, 13, { fuente: negrita, derecha: true });
    escribir(`Fecha: ${formatFecha(`${c.fecha}T00:00:00Z`)}`, derecha, y - 27, 9, { tinta: GRIS, derecha: true });
    y -= 46;
    pagina.drawRectangle({ x: MARGEN, y, width: ANCHO, height: 2.5, color });
  };
  encabezado(false);

  // Para quién y qué se cotizó.
  const quien =
    c.ramo === "AUTOS"
      ? [
          `${c.datos.vehiculo.marca} ${c.datos.vehiculo.modelo} ${c.datos.vehiculo.version} ${c.datos.vehiculo.anio}`,
          [c.datos.conductor.nombre, c.datos.conductor.municipio, `C.P. ${c.datos.conductor.codigoPostal}`].filter(Boolean).join(" · "),
        ]
      : [
          `${ETIQUETA_NIVEL[c.datos.plan] ?? c.datos.plan} · ${c.datos.municipio}, ${c.datos.estado}, C.P. ${c.datos.codigoPostal}`,
          c.datos.asegurados
            .map((a) => [a.nombre, ETIQUETA_PARENTESCO[a.parentesco] ?? a.parentesco, `${edadEn(a.fechaNacimiento, c.fecha) ?? "—"} años`].filter(Boolean).join(", "))
            .join(" · "),
        ];
  y -= 17;
  escribir(quien[0], MARGEN, y, 11, { fuente: negrita });
  for (const l of partir(quien[1], ANCHO, 9).slice(0, 2)) {
    y -= 12;
    escribir(l, MARGEN, y, 9, { tinta: GRIS });
  }

  // La recomendación.
  const r = rec.opcion.resultado;
  const motivo =
    c.opciones.length === 1
      ? "Es la opción cotizada. Revisa en el cuadro sus coberturas y deducibles."
      : rec.motivo === "PRECIO"
      ? `Es la de menor precio de las ${c.opciones.length} opciones cotizadas. Revisa en el cuadro que sus coberturas y deducibles te convengan.`
      : `Elegida por tu asesor por precio, coberturas y deducibles.${
          rec.masBarata.id !== rec.opcion.id
            ? ` La de menor precio es ${nombreAseguradora(rec.masBarata.aseguradora)} (${formatMoneda(rec.masBarata.resultado.primaTotal)}).`
            : ""
        }`;
  const lineasMotivo = partir(motivo, ANCHO - 220, 9).slice(0, 2);
  const altoCaja = 52 + lineasMotivo.length * 11;
  y -= 12 + altoCaja;
  pagina.drawRectangle({ x: MARGEN, y, width: ANCHO, height: altoCaja, color });
  escribir("NUESTRA RECOMENDACIÓN", MARGEN + 16, y + altoCaja - 18, 8, { fuente: negrita, tinta: sobreColor });
  escribir(
    `${nombreAseguradora(rec.opcion.aseguradora)} · ${partir(paqueteLegible(r.paquete), 330, 15, negrita)[0]}`,
    MARGEN + 16,
    y + altoCaja - 37,
    15,
    { fuente: negrita, tinta: sobreColor }
  );
  lineasMotivo.forEach((l, i) => escribir(l, MARGEN + 16, y + altoCaja - 52 - i * 11, 9, { tinta: sobreColor }));
  escribir(formatMoneda(r.primaTotal), derecha - 16, y + altoCaja - 37, 22, { fuente: negrita, tinta: sobreColor, derecha: true });
  escribir(`Total al año · pago ${ETIQUETA_FORMA_PAGO[r.formaPago].toLowerCase()}`, derecha - 16, y + altoCaja - 52, 9, {
    tinta: sobreColor,
    derecha: true,
  });

  // El cuadro, en bloques de OPCIONES_POR_PAGINA aseguradoras.
  const nuevaPagina = () => {
    pagina = doc.addPage(HOJA);
    y = HOJA[1] - MARGEN;
    encabezado(true);
    y -= 8;
  };
  for (let inicio = 0; inicio < opciones.length; inicio += OPCIONES_POR_PAGINA) {
    const bloque = opciones.slice(inicio, inicio + OPCIONES_POR_PAGINA);
    const filas = filasComparativo(c, bloque);
    const anchoOpcion = (ANCHO - COLUMNA_CONCEPTO) / bloque.length;
    const xDe = (i: number) => MARGEN + COLUMNA_CONCEPTO + i * anchoOpcion;
    if (inicio > 0) nuevaPagina();

    const cabeza = () => {
      const alto = 32;
      y -= 10 + alto;
      pagina.drawRectangle({ x: MARGEN, y, width: COLUMNA_CONCEPTO, height: alto, color: FONDO });
      escribir("Concepto", MARGEN + 8, y + 13, 8, { fuente: negrita, tinta: GRIS });
      bloque.forEach((o, i) => {
        const esRec = o.id === rec.opcion.id;
        pagina.drawRectangle({ x: xDe(i) + 1, y, width: anchoOpcion - 2, height: alto, color: esRec ? color : FONDO });
        const tinta = esRec ? sobreColor : TINTA;
        escribir(partir(nombreAseguradora(o.aseguradora), anchoOpcion - 14, 10.5, negrita)[0], xDe(i) + 8, y + alto - 14, 10.5, { fuente: negrita, tinta });
        const marcaDe = esRec ? "RECOMENDADA" : o.id === rec.masBarata.id ? "MENOR PRECIO" : null;
        if (marcaDe) escribir(marcaDe, xDe(i) + 8, y + 7, 7, { fuente: negrita, tinta: esRec ? tinta : VERDE });
        // El folio con que la aseguradora guardó la cotización, para buscarla al emitir.
        const folio = o.resultado.numeroCotizacion;
        if (folio) {
          const x = xDe(i) + 8 + (marcaDe ? negrita.widthOfTextAtSize(marcaDe, 7) + 6 : 0);
          const texto = partir(`Folio ${folio}`, xDe(i) + anchoOpcion - 6 - x, 7)[0];
          escribir(texto, x, y + 7, 7, { tinta: esRec ? tinta : GRIS });
        }
      });
    };
    cabeza();

    filas.forEach((f, n) => {
      const tam = f.precio ? 11 : f.chica ? 7.5 : 8.5;
      const fuente = f.precio ? negrita : normal;
      const celdas = f.valores.map((v) => partir(v, anchoOpcion - 16, tam, fuente));
      const concepto = partir(f.titulo, COLUMNA_CONCEPTO - 16, 8.5, negrita);
      const alto = Math.max(concepto.length, ...celdas.map((l) => l.length)) * (tam + 2.3) + 5.5;
      if (y - alto < PIE) {
        nuevaPagina();
        cabeza();
      }
      y -= alto;
      if (n % 2 === 1) pagina.drawRectangle({ x: MARGEN, y, width: ANCHO, height: alto, color: FONDO, opacity: 0.55 });
      concepto.forEach((l, k) => escribir(l, MARGEN + 8, y + alto - (f.precio ? 13.5 : 11.5) - k * 11, 8.5, { fuente: negrita }));
      celdas.forEach((lineas, i) => {
        const esRec = bloque[i].id === rec.opcion.id;
        if (esRec) {
          pagina.drawLine({ start: { x: xDe(i) + 1, y }, end: { x: xDe(i) + 1, y: y + alto }, thickness: 1.2, color });
          pagina.drawLine({ start: { x: xDe(i) + anchoOpcion - 1, y }, end: { x: xDe(i) + anchoOpcion - 1, y: y + alto }, thickness: 1.2, color });
        }
        lineas.forEach((l, k) =>
          escribir(l, xDe(i) + 8, y + alto - (f.precio ? 13.5 : 11.5) - k * (tam + 2.3), tam, {
            fuente,
            tinta: lineas[0] === "—" ? GRIS : TINTA,
          })
        );
      });
      pagina.drawLine({ start: { x: MARGEN, y }, end: { x: derecha, y }, thickness: 0.5, color: LINEA });
    });
  }

  // Aclaraciones.
  // La nota no se parte entre dos hojas.
  const parrafo = (t: string, tam: number) => {
    const lineas = partir(t, ANCHO, tam);
    if (y - lineas.length * (tam + 3.5) < PIE) nuevaPagina();
    for (const l of lineas) {
      y -= tam + 3.5;
      escribir(l, MARGEN, y, tam, { tinta: GRIS });
    }
  };
  y -= 8;
  parrafo(
    (c.sinPrecio.length > 0 ? `Sin precio al armar este comparativo: ${c.sinPrecio.map(nombreAseguradora).join(", ")}. ` : "") +
      `${c.opciones.length === 1 ? "Cotización" : "Comparativo"} informativo de ${marca.nombre} con los precios consultados en cada aseguradora en la fecha indicada; no es una póliza ` +
      "ni un documento de las aseguradoras. Coberturas, sumas aseguradas y deducibles varían entre compañías (— = no aparece en su " +
      "cotización). Precios sujetos a cambio y a la aceptación de la aseguradora al emitir; aplican las condiciones generales de cada producto.",
    7.5
  );

  // Pie en todas las páginas.
  const paginas = doc.getPages();
  paginas.forEach((p, i) => {
    pagina = p;
    p.drawLine({ start: { x: MARGEN, y: 40 }, end: { x: derecha, y: 40 }, thickness: 0.5, color: LINEA });
    escribir([marca.nombre, marca.correo].filter(Boolean).join(" · "), MARGEN, 27, 8, { tinta: GRIS });
    escribir(`Página ${i + 1} de ${paginas.length}`, derecha, 27, 8, { tinta: GRIS, derecha: true });
  });

  return doc.save();
}
