// MetLife — app de escritorio «Cotizador Línea Individual» (gastos médicos MedicaLife).
//
// El cotizador en línea solo manda su PDF por correo; la app lo deja en %USERPROFILE%\MedicaLife.pdf. No necesita
// sesión ni claves. La maneja metlife-app.ps1 (ahí está cómo); aquí se traducen los datos del CRM y el resultado.

import { execFile } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { ErrorCotizacion, aNumero, edad, normalizar } from "../lib/pagina.mjs";

const EXE = "C:\\Program Files\\LineaIndividualApp\\LineaIndividualApp.exe";
const GUION = fileURLToPath(new URL("./metlife-app.ps1", import.meta.url));

const PLAN = { INTERNACIONAL: "Internacional", ALTO: "Ejecutivo", MEDIO: "Más", BASICO: "Básico", ECONOMICO: "Práctico" };
const ADICIONAL = {
  DENTAL: "MetDental Plus",
  VISION: "Visión",
  EMERGENCIA_EXTRANJERO: "Emergencia en el extranjero",
  CATASTROFICAS_EXTRANJERO: "Enf. catastrófica en extranjero",
  REDUCCION_DEDUCIBLE: "Reducción de deducible",
  PROTECCION_GARANTIZADA: "Protección Garantizada",
  ESTUDIANTES_EXTRANJERO: "Estudiantes en el extranjero",
};
const CDMX = "Ciudad de México y Zona Metropolitana";
// Municipios del Estado de México que la app pone en la zona de la Ciudad de México.
const CONURBADOS = [
  "ATIZAPAN DE ZARAGOZA", "CHIMALHUACAN", "COACALCO", "CUAUTITLAN", "ECATEPEC", "HUIXQUILUCAN", "LA PAZ", "NAUCALPAN",
  "NEZAHUALCOYOTL", "NICOLAS ROMERO", "TECAMAC", "TEXCOCO", "TLALNEPANTLA", "TULTITLAN",
];
// Municipios pegados a Monterrey («Monterrey y zona metropolitana»).
const MONTERREY = [
  "APODACA", "GARCIA", "GENERAL ESCOBEDO", "ESCOBEDO", "GUADALUPE", "JUAREZ", "SAN NICOLAS DE LOS GARZA", "SAN PEDRO GARZA GARCIA", "SANTA CATARINA",
];

export const appInstalada = () => process.platform === "win32" && existsSync(EXE);

/** Zona de tarifa de la app para el domicilio del CRM: { estado, municipio, aviso? }. */
export function zona(estado, municipio) {
  const m = normalizar(municipio);
  if (estado === "CIUDAD DE MEXICO") return { estado: CDMX, municipio: "Cd. México" };
  if (estado === "ESTADO DE MEXICO" && CONURBADOS.some((c) => m === c || m.startsWith(`${c} `))) return { estado: CDMX, municipio };
  if (estado === "NUEVO LEON" && MONTERREY.includes(m)) {
    return { estado, municipio: "Monterrey", aviso: `Zona MetLife: Monterrey y zona metropolitana (${municipio}).` };
  }
  return { estado, municipio };
}

/** Datos del CRM → lo que lee metlife-app.ps1. */
export function entradaApp(datos, pdf) {
  const asegurados = datos.asegurados ?? [];
  if (!asegurados[0]?.fechaNacimiento) throw new ErrorCotizacion("Falta la fecha de nacimiento del titular.");
  const usados = new Set();
  const solicitantes = asegurados.map((a, i) => {
    const parentesco = i === 0 ? "Titular" : a.parentesco === "CONYUGE" ? "Cónyuge" : "Hijo";
    const base = (a.nombre || (parentesco === "Hijo" ? `Hijo ${i}` : parentesco)).slice(0, 55);
    const nombre = usados.has(base) ? `${base} ${i + 1}` : base;
    usados.add(nombre);
    return { nombre, sexo: a.sexo === "M" ? "F" : "M", edad: edad(a.fechaNacimiento), parentesco };
  });
  const pedidos = datos.adicionales ?? [];
  const enNotas = aNumero(String(datos.notas ?? "").match(/muerte[^$\d]{0,40}\$?\s*([\d,]{5,})/i)?.[1]);
  const z = zona(datos.estado, datos.municipio);
  return {
    estado: z.estado,
    municipio: z.municipio,
    plan: PLAN[datos.plan] ?? "Más",
    sumaPesos: datos.sumaAsegurada ?? null,
    deducible: datos.deducible ?? null,
    coaseguro: datos.coaseguro ?? null,
    formaPago: datos.formaPago ?? "CONTADO",
    contratante: solicitantes[0].nombre,
    solicitantes,
    adicionales: pedidos.filter((c) => ADICIONAL[c]).map((c) => ADICIONAL[c]),
    muerteAccidental: pedidos.includes("MUERTE_ACCIDENTAL") ? (enNotas ?? 100_000) : null,
    pdf,
  };
}

const pesos = (n) => `$${Number(n).toLocaleString("es-MX", { maximumFractionDigits: 2 })}`;

/** Cotiza en la app. Lanza Error si algo no quedó como se pidió (nunca da el precio de otra cosa). */
export async function cotizarConApp(datos, { registrar } = {}) {
  const paso = (m) => registrar?.(`  MetLife (app): ${m}`);
  const dir = mkdtempSync(join(tmpdir(), "zs-metlife-"));
  try {
    const entrada = join(dir, "entrada.json");
    const salida = join(dir, "salida.json");
    const rutaPdf = join(dir, "cotizacion.pdf");
    const e = entradaApp(datos, rutaPdf);
    writeFileSync(entrada, JSON.stringify(e), "utf8");
    paso("cotizando en la app de escritorio");
    const ultimo = await new Promise((resolve) => {
      execFile(
        "powershell.exe",
        ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", GUION, "-Entrada", entrada, "-Salida", salida],
        { timeout: 7 * 60_000, windowsHide: true, encoding: "utf8" },
        (err, out) => resolve(`${String(out ?? "").trim().split(/\r?\n/).pop() || "sin avance"}${err?.killed ? ", tardó más de 7 minutos" : ""}`)
      );
    });
    if (!existsSync(salida)) throw new Error(`la app no terminó (${ultimo})`);
    const r = JSON.parse(readFileSync(salida, "utf8").replace(/^\uFEFF/, ""));
    if (!r.ok) throw new Error(`${r.error} (${ultimo})`);

    const v = r.valores;
    const suma = v.sumaPesos ? pesos(v.sumaPesos) : v.suma;
    paso(`prima total ${pesos(r.primas.total)}`);
    let pdf = null;
    if (r.pdf && existsSync(r.pdf)) {
      const b = readFileSync(r.pdf);
      if (b.subarray(0, 5).toString("latin1") === "%PDF-") pdf = b;
    }
    paso(pdf ? `PDF original de MetLife (${Math.round(pdf.length / 1024)} KB)` : "sin PDF: la app no lo generó");

    const formaPago = ["SEMESTRAL", "TRIMESTRAL", "MENSUAL"].includes(datos.formaPago) ? datos.formaPago : "CONTADO";
    const avisos = [
      "Precio de la app de escritorio de MetLife; no da número de cotización.",
      `Suma asegurada MetLife: ${v.suma} = ${suma}${datos.sumaAsegurada ? (v.sumaPesos === datos.sumaAsegurada ? "" : ` (se pidió ${pesos(datos.sumaAsegurada)})`) : " (no se pidió una)"}.`,
      ...(r.avisos ?? []),
    ];
    const z = zona(datos.estado, datos.municipio);
    if (z.aviso) avisos.push(z.aviso);
    if (r.primas.recargo) avisos.push(`Incluye ${pesos(r.primas.recargo)} de recargo por pago ${formaPago.toLowerCase()}.`);
    if (datos.notas) avisos.push(`El robot no aplica las notas escritas a mano: «${String(datos.notas).slice(0, 150)}». Revísalas.`);
    const deducible = `${v.deducible} · coaseguro ${v.coaseguro}`;
    return {
      resultado: {
        numeroCotizacion: null,
        paquete: `MédicaLife Familiar ${v.plan}`,
        formaPago,
        primaTotal: r.primas.total,
        primaNeta: r.primas.neta,
        derechoPoliza: r.primas.derecho,
        iva: r.primas.iva,
        bonificacion: null,
        sumaAseguradaVehiculo: null,
        otrasFormasPago: r.otras ?? [],
        coberturas: [
          ...r.personas.map((x) => ({
            cobertura: x.parentesco === "Hijo" ? `Hijo ${x.edad}` : `${x.parentesco} ${/^F/i.test(x.sexo) ? "M" : "H"} ${x.edad}`,
            sumaAsegurada: suma,
            deducible,
            prima: x.prima,
          })),
          ...[v.adicionales ?? []].flat().map((n) => ({ cobertura: n, sumaAsegurada: null, deducible: null, prima: null })),
          ...(v.muerte && v.muerte !== "Excluida" ? [{ cobertura: "Muerte accidental", sumaAsegurada: v.muerte, deducible: null, prima: null }] : []),
        ].slice(0, 40),
        avisos: avisos.slice(0, 10),
      },
      pdf,
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
