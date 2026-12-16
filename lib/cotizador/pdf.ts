// Resumen en PDF de una cotización con la marca de la agencia, para mandarlo al cliente. Sale para todas
// las aseguradoras, tengan o no su PDF oficial (ese lo sube el robot). Se arma al descargar, con el resultado ya guardado: sirve también
// para las cotizaciones anteriores. Sin dependencias del servidor, para poder probarlo.
//
// Va al cliente final, así que dice quién la elabora y que no es un documento de la aseguradora, y NO
// lleva los avisos del robot (hablan de descuentos, comisiones y pendientes internos): solo los de
// pagos y recargos (notasParaCliente).

import { PDFDocument, rgb, StandardFonts, type PDFFont, type PDFImage, type PDFPage } from "pdf-lib";

import { nombreAseguradora } from "@/lib/cotizador/aseguradoras";
import { ETIQUETA_PARENTESCO, type DatosCotizacionGMM } from "@/lib/cotizador/gmm";
import {
  edadEn,
  ETIQUETA_FORMA_PAGO,
  ETIQUETA_TIPO_VEHICULO,
  type DatosCotizacionAuto,
  type ResultadoCotizacion,
} from "@/lib/cotizador/reglas";
import { COLOR_MARCA_PREDETERMINADO } from "@/lib/agencias/marca";
import { colorTextoSobre, normalizarHex } from "@/lib/color";
import { formatFecha, formatMoneda } from "@/lib/format";

export type CotizacionParaPdf = {
  aseguradora: string;
  resultado: ResultadoCotizacion;
  /** Cuándo dio el precio la aseguradora (yyyy-mm-dd). */
  fecha: string;
} & ({ ramo: "AUTOS"; datos: DatosCotizacionAuto } | { ramo: "GMM"; datos: DatosCotizacionGMM });

export type MarcaPdf = {
  nombre: string;
  colorHex: string | null;
  correo: string | null;
  /** PNG o JPG; con otro formato (o null) va el nombre de la agencia. */
  logo: Uint8Array | null;
};

/** Avisos del robot que sí le sirven al cliente: cómo quedan los pagos y qué incluye cada prima. */
export function notasParaCliente(avisos: string[]): string[] {
  return avisos.filter(
    (a) => /^(Primer pago|\d+ pagos de|Incluye .*recargo|La prima (de cada|por persona))/i.test(a) && !/descuento|comisi|robot|portal/i.test(a)
  );
}

/** El paquete se guardaba recortado a 40 letras: quita el pedazo que quedó a medias. */
export function paqueteLegible(paquete: string): string {
  return paquete.length === 40 && paquete.includes(" · ") ? paquete.slice(0, paquete.lastIndexOf(" · ")) : paquete;
}

/** Qualitas devuelve «Suma asegurada $125,120» y «Deducible 3%»: la columna ya lo dice. */
export const valorCelda = (v: string | null) => v?.replace(/^(suma asegurada|deducible)\b\s*/i, "").trim() || "—";

/** Prima neta, derecho e IVA; si no suman el total, la diferencia va en su renglón. */
export function desglose(r: ResultadoCotizacion): [string, number][] {
  const filas: [string, number][] = [];
  if (r.primaNeta !== null) filas.push(["Prima neta", r.primaNeta]);
  if (r.derechoPoliza !== null) filas.push(["Derecho de póliza", r.derechoPoliza]);
  if (r.iva !== null) filas.push(["IVA", r.iva]);
  if (filas.length === 3) {
    const resto = Math.round((r.primaTotal - filas.reduce((s, [, n]) => s + n, 0)) * 100) / 100;
    if (Math.abs(resto) >= 1) filas.push([resto > 0 && r.formaPago !== "CONTADO" ? "Recargo por pago fraccionado" : "Otros ajustes", resto]);
  }
  return filas;
}

const CARTA: [number, number] = [612, 792];
const MARGEN = 44;
const ANCHO = CARTA[0] - MARGEN * 2;
const PIE = 52;
export const TINTA = rgb(0.11, 0.11, 0.13);
export const GRIS = rgb(0.42, 0.42, 0.46);
export const LINEA = rgb(0.87, 0.87, 0.89);
export const FONDO = rgb(0.965, 0.965, 0.97);

export function aRgb(hex: string) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  return rgb(r, g, b);
}

/** Las fuentes estándar del PDF solo traen letras latinas: lo demás (emojis, símbolos) se quita. */
export function limpiador(fuente: PDFFont) {
  const letras = new Set(fuente.getCharacterSet());
  return (t: string) =>
    [...t.normalize("NFC").replace(/\s+/g, " ").replace(/≥/g, ">=").replace(/≤/g, "<=")].filter((x) => letras.has(x.codePointAt(0)!)).join("").trim();
}

/** Parte un texto en renglones que caben en `ancho`; una palabra más ancha que la columna se corta. */
export function partirTexto(limpio: (t: string) => string, t: string, ancho: number, tam: number, fuente: PDFFont): string[] {
  const lineas: string[] = [];
  let actual = "";
  for (let palabra of limpio(t).split(" ")) {
    const prueba = actual ? `${actual} ${palabra}` : palabra;
    if (fuente.widthOfTextAtSize(prueba, tam) <= ancho) {
      actual = prueba;
      continue;
    }
    if (actual) lineas.push(actual);
    while (fuente.widthOfTextAtSize(palabra, tam) > ancho && palabra.length > 1) {
      let n = palabra.length - 1;
      while (n > 1 && fuente.widthOfTextAtSize(palabra.slice(0, n), tam) > ancho) n--;
      lineas.push(palabra.slice(0, n));
      palabra = palabra.slice(n);
    }
    actual = palabra;
  }
  if (actual) lineas.push(actual);
  return lineas.length ? lineas : [""];
}

export async function incrustarLogo(doc: PDFDocument, logo: Uint8Array | null): Promise<PDFImage | null> {
  if (!logo) return null;
  try {
    if (logo[0] === 0x89 && logo[1] === 0x50) return await doc.embedPng(logo);
    if (logo[0] === 0xff && logo[1] === 0xd8) return await doc.embedJpg(logo);
  } catch {
    // Imagen dañada: va el nombre de la agencia.
  }
  return null;
}

export async function pdfCotizacion(c: CotizacionParaPdf, marca: MarcaPdf): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const normal = await doc.embedFont(StandardFonts.Helvetica);
  const negrita = await doc.embedFont(StandardFonts.HelveticaBold);
  const hex = normalizarHex(marca.colorHex) ?? COLOR_MARCA_PREDETERMINADO;
  const color = aRgb(hex);
  const sobreColor = aRgb(colorTextoSobre(hex));
  const aseguradora = nombreAseguradora(c.aseguradora);
  const r = c.resultado;

  const limpio = limpiador(normal);

  doc.setTitle(limpio(`Cotización ${aseguradora}`));
  doc.setAuthor(limpio(marca.nombre));
  doc.setCreationDate(new Date());

  let pagina: PDFPage = doc.addPage(CARTA);
  let y = CARTA[1] - MARGEN;

  const partir = (t: string, ancho: number, tam: number, fuente: PDFFont) => partirTexto(limpio, t, ancho, tam, fuente);
  const escribir = (t: string, x: number, yy: number, tam: number, o: { fuente?: PDFFont; tinta?: typeof TINTA; derecha?: boolean } = {}) => {
    const fuente = o.fuente ?? normal;
    const s = limpio(t);
    pagina.drawText(s, { x: o.derecha ? x - fuente.widthOfTextAtSize(s, tam) : x, y: yy, size: tam, font: fuente, color: o.tinta ?? TINTA });
  };
  const reservar = (alto: number) => {
    if (y - alto >= PIE) return false;
    pagina = doc.addPage(CARTA);
    y = CARTA[1] - MARGEN;
    return true;
  };
  const seccion = (t: string, altoMinimo = 40) => {
    reservar(26 + altoMinimo);
    y -= 26;
    escribir(t, MARGEN, y, 11, { fuente: negrita });
    y -= 8;
  };

  // Encabezado: la agencia a la izquierda y qué es a la derecha.
  const logo = await incrustarLogo(doc, marca.logo);
  if (logo) {
    const escala = Math.min(170 / logo.width, 46 / logo.height);
    pagina.drawImage(logo, { x: MARGEN, y: y - logo.height * escala, width: logo.width * escala, height: logo.height * escala });
  } else {
    escribir(partir(marca.nombre, 250, 17, negrita)[0], MARGEN, y - 26, 17, { fuente: negrita });
  }
  const derecha = CARTA[0] - MARGEN;
  escribir(c.ramo === "GMM" ? "Cotización de gastos médicos" : "Cotización de seguro de auto", derecha, y - 14, 13, { fuente: negrita, derecha: true });
  escribir(`Fecha: ${formatFecha(`${c.fecha}T00:00:00Z`)}`, derecha, y - 29, 9, { tinta: GRIS, derecha: true });
  if (r.numeroCotizacion) escribir(`Folio ${aseguradora}: ${r.numeroCotizacion}`, derecha, y - 42, 9, { tinta: GRIS, derecha: true });
  y -= 58;
  pagina.drawRectangle({ x: MARGEN, y, width: ANCHO, height: 2.5, color });

  // Precio.
  const paquete = partir(paqueteLegible(r.paquete), 290, 10, normal).slice(0, 2);
  const altoCaja = 64;
  y -= 16 + altoCaja;
  pagina.drawRectangle({ x: MARGEN, y, width: ANCHO, height: altoCaja, color });
  escribir(aseguradora, MARGEN + 18, y + altoCaja - 30, 19, { fuente: negrita, tinta: sobreColor });
  paquete.forEach((l, i) => escribir(l, MARGEN + 18, y + altoCaja - 46 - i * 12, 10, { tinta: sobreColor }));
  escribir(formatMoneda(r.primaTotal), derecha - 18, y + altoCaja - 34, 22, { fuente: negrita, tinta: sobreColor, derecha: true });
  escribir(`Total al año · pago ${ETIQUETA_FORMA_PAGO[r.formaPago].toLowerCase()}`, derecha - 18, y + altoCaja - 50, 9.5, { tinta: sobreColor, derecha: true });

  // A quién y qué se asegura, en dos columnas de etiqueta y valor.
  const ficha = (filas: [string, string | null][]) => {
    const visibles = filas.filter((f): f is [string, string] => Boolean(f[1]));
    const columna = ANCHO / 2;
    for (let i = 0; i < visibles.length; i += 2) {
      const par = visibles.slice(i, i + 2).map(([e, v]) => ({ e, v: partir(v, columna - 16, 10, normal) }));
      const alto = 16 + Math.max(...par.map((p) => p.v.length)) * 12.5;
      reservar(alto + 4);
      par.forEach((p, j) => {
        escribir(p.e, MARGEN + j * columna, y - 10, 8, { tinta: GRIS });
        p.v.forEach((l, k) => escribir(l, MARGEN + j * columna, y - 22 - k * 12.5, 10));
      });
      y -= alto + 4;
    }
  };

  type Columna = { titulo: string; ancho: number; derecha?: boolean };
  const tabla = (columnas: Columna[], filas: string[][]) => {
    const encabezado = () => {
      y -= 18;
      pagina.drawRectangle({ x: MARGEN, y, width: ANCHO, height: 18, color: FONDO });
      let x = MARGEN;
      for (const k of columnas) {
        escribir(k.titulo, k.derecha ? x + k.ancho - 8 : x + 8, y + 5.5, 8, { fuente: negrita, tinta: GRIS, derecha: k.derecha });
        x += k.ancho;
      }
    };
    reservar(44);
    encabezado();
    for (const fila of filas) {
      const celdas = fila.map((v, i) => partir(v, columnas[i].ancho - 16, 9, normal));
      const alto = Math.max(...celdas.map((l) => l.length)) * 11 + 6.5;
      if (reservar(alto)) encabezado();
      let x = MARGEN;
      celdas.forEach((lineas, i) => {
        const k = columnas[i];
        lineas.forEach((l, n) => escribir(l, k.derecha ? x + k.ancho - 8 : x + 8, y - 12 - n * 11, 9, { derecha: k.derecha }));
        x += k.ancho;
      });
      y -= alto;
      pagina.drawLine({ start: { x: MARGEN, y }, end: { x: MARGEN + ANCHO, y }, thickness: 0.5, color: LINEA });
    }
  };

  if (c.ramo === "AUTOS") {
    const { vehiculo: v, conductor } = c.datos;
    seccion("Vehículo y contratante");
    ficha([
      ["Vehículo", `${v.marca} ${v.modelo} ${v.version}`],
      ["Año y tipo", [v.anio, v.tipo && ETIQUETA_TIPO_VEHICULO[v.tipo], v.transmision === "AUT" ? "Automático" : "Estándar"].filter(Boolean).join(" · ")],
      ["Conductor", conductor.nombre],
      ["Circula en", [conductor.municipio, `C.P. ${conductor.codigoPostal}`].filter(Boolean).join(", ")],
      ["Número de serie", v.serie],
      ["Placas", v.placas],
    ]);
  } else {
    const d = c.datos;
    seccion("Personas aseguradas");
    tabla(
      [
        { titulo: "Nombre", ancho: 284 },
        { titulo: "Parentesco", ancho: 100 },
        { titulo: "Edad", ancho: 60 },
        { titulo: "Sexo", ancho: 80 },
      ],
      d.asegurados.map((a) => [
        a.nombre ?? "—",
        ETIQUETA_PARENTESCO[a.parentesco] ?? a.parentesco,
        String(edadEn(a.fechaNacimiento, c.fecha) ?? "—"),
        a.sexo === "H" ? "Hombre" : "Mujer",
      ])
    );
    y -= 6;
    ficha([["Residencia", `${d.municipio}, ${d.estado}, C.P. ${d.codigoPostal}`]]);
  }

  if (r.coberturas.length > 0) {
    seccion("Coberturas incluidas", 60);
    // En autos la prima por cobertura va antes del descuento y no suma el total: confundiría al cliente.
    const conPrima = c.ramo === "GMM" && r.coberturas.some((k) => k.prima !== null);
    const anchos = conPrima ? [220, 100, 124, 80] : [264, 140, 120];
    tabla(
      [
        { titulo: c.ramo === "GMM" ? "Asegurado o cobertura" : "Cobertura", ancho: anchos[0] },
        { titulo: "Suma asegurada", ancho: anchos[1] },
        { titulo: "Deducible", ancho: anchos[2] },
        ...(conPrima ? [{ titulo: "Prima", ancho: anchos[3], derecha: true }] : []),
      ],
      r.coberturas.map((k) => [
        k.cobertura,
        valorCelda(k.sumaAsegurada),
        valorCelda(k.deducible),
        ...(conPrima ? [k.prima === null ? "—" : formatMoneda(k.prima)] : []),
      ])
    );
  }

  // Desglose y otras formas de pago, lado a lado (o uno solo a todo lo ancho).
  type Importes = { titulo: string; filas: [string, number][]; total?: boolean };
  const filas = desglose(r);
  const otras = r.otrasFormasPago.filter((o) => o.formaPago !== r.formaPago);
  const bloques: Importes[] = [
    ...(filas.length > 0 ? [{ titulo: "Desglose del precio", filas: [...filas, ["Total", r.primaTotal] as [string, number]], total: true }] : []),
    ...(otras.length > 0
      ? [{ titulo: "Otras formas de pago (total al año)", filas: otras.map((o): [string, number] => [ETIQUETA_FORMA_PAGO[o.formaPago], o.primaTotal]) }]
      : []),
  ];
  if (bloques.length > 0) {
    const RENGLON = 16.5;
    const alto = 34 + Math.max(...bloques.map((k) => k.filas.length)) * RENGLON;
    reservar(alto);
    const separacion = 28;
    const ancho = (ANCHO - separacion * (bloques.length - 1)) / bloques.length;
    bloques.forEach((k, i) => {
      const x = MARGEN + i * (ancho + separacion);
      escribir(k.titulo, x, y - 26, 11, { fuente: negrita });
      k.filas.forEach(([e, n], j) => {
        const yy = y - 34 - (j + 1) * RENGLON;
        const fuente = k.total && j === k.filas.length - 1 ? negrita : normal;
        escribir(e, x, yy + 5, 9, { fuente });
        escribir(formatMoneda(n), x + ancho, yy + 5, 9, { fuente, derecha: true });
        pagina.drawLine({ start: { x, y: yy }, end: { x: x + ancho, y: yy }, thickness: 0.5, color: LINEA });
      });
    });
    y -= alto;
  }

  const parrafo = (t: string, tam: number, tinta = GRIS) => {
    for (const l of partir(t, ANCHO, tam, normal)) {
      reservar(tam + 4);
      y -= tam + 3.5;
      escribir(l, MARGEN, y, tam, { tinta });
    }
  };
  const notas = notasParaCliente(r.avisos);
  if (notas.length > 0) {
    y -= 12;
    for (const n of notas) parrafo(n, 9, TINTA);
  }

  reservar(58);
  y -= 14;
  parrafo(
    `Cotización informativa elaborada por ${marca.nombre} con el precio consultado en ${aseguradora} en la fecha indicada. ` +
      `No es una póliza ni un documento emitido por ${aseguradora}. El precio y las condiciones pueden cambiar y quedan sujetos a la aceptación de la ` +
      "aseguradora al emitir. Solo incluye las coberturas, sumas y deducibles que aparecen aquí, que pueden ser distintos a los solicitados; " +
      "aplican las condiciones generales del producto.",
    8
  );

  // Pie en todas las páginas.
  const paginas = doc.getPages();
  paginas.forEach((p, i) => {
    pagina = p;
    p.drawLine({ start: { x: MARGEN, y: 42 }, end: { x: derecha, y: 42 }, thickness: 0.5, color: LINEA });
    escribir([marca.nombre, marca.correo].filter(Boolean).join(" · "), MARGEN, 29, 8, { tinta: GRIS });
    escribir(`Página ${i + 1} de ${paginas.length}`, derecha, 29, 8, { tinta: GRIS, derecha: true });
  });

  return doc.save();
}
