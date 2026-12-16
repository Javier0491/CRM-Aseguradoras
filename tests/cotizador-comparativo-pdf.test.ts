import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { PDFDocument } from "pdf-lib";

import {
  elegirRecomendada,
  filasComparativo,
  nombreComparativo,
  OPCIONES_POR_PAGINA,
  ordenarOpciones,
  pdfComparativo,
  type OpcionComparativo,
} from "@/lib/cotizador/comparativo-pdf";
import type { DatosCotizacionGMM } from "@/lib/cotizador/gmm";
import { esPdf, type DatosCotizacionAuto, type ResultadoCotizacion } from "@/lib/cotizador/reglas";

const marca = { nombre: "Seguros Ruiz", colorHex: "#C5A059", correo: "servicio@ejemplo.mx", logo: null };

const resultado = (cambios: Partial<ResultadoCotizacion> = {}): ResultadoCotizacion => ({
  numeroCotizacion: null,
  paquete: "Amplia",
  formaPago: "CONTADO",
  primaTotal: 11600,
  primaNeta: null,
  derechoPoliza: null,
  iva: null,
  bonificacion: null,
  sumaAseguradaVehiculo: null,
  otrasFormasPago: [],
  coberturas: [],
  avisos: [],
  ...cambios,
});

// Cómo nombra cada aseguradora sus coberturas (tomado de cotizaciones reales).
const qualitas: OpcionComparativo = {
  id: "qualitas00001",
  aseguradora: "QUALITAS",
  resultado: resultado({
    primaTotal: 19500,
    sumaAseguradaVehiculo: 125120,
    coberturas: [
      { cobertura: "Daños materiales", sumaAsegurada: "Suma asegurada $125,120", deducible: "Deducible 3%", prima: 6154 },
      { cobertura: "Robo total", sumaAsegurada: "Suma asegurada $125,120", deducible: "Deducible 5%", prima: 2099 },
      { cobertura: "Responsabilidad Civil", sumaAsegurada: "Suma asegurada $3,000,000", deducible: "Deducible 0 UMA", prima: 5219 },
      { cobertura: "Gastos Legales", sumaAsegurada: "Suma asegurada AMPARADA", deducible: "Deducible", prima: 464 },
      { cobertura: "Llantas", sumaAsegurada: "Suma asegurada AMPARADA", deducible: null, prima: 969 },
      { cobertura: "Rines", sumaAsegurada: "Suma asegurada AMPARADA", deducible: null, prima: 1050 },
    ],
  }),
};
const mapfre: OpcionComparativo = {
  id: "mapfre0000001",
  aseguradora: "MAPFRE",
  resultado: resultado({
    primaTotal: 41000,
    paquete: "PLUS AMPLIO",
    otrasFormasPago: [{ formaPago: "MENSUAL", primaTotal: 44231 }],
    coberturas: [
      { cobertura: "Daños Materiales", sumaAsegurada: "Valor comercial", deducible: "3%", prima: null },
      { cobertura: "Responsabilidad Civil Bienes", sumaAsegurada: "$1,500,000", deducible: null, prima: null },
      { cobertura: "Responsabilidad Civil Personas", sumaAsegurada: "$1,500,000", deducible: null, prima: null },
      { cobertura: "Asistencia Completa", sumaAsegurada: "Amparada", deducible: null, prima: null },
    ],
  }),
};
const afirme: OpcionComparativo = {
  id: "afirme0000001",
  aseguradora: "AFIRME",
  resultado: resultado({
    primaTotal: 18200,
    coberturas: [
      { cobertura: "Daños materiales pérdida total", sumaAsegurada: "$541,414", deducible: "5%", prima: 764 },
      { cobertura: "Daños materiales pérdida parcial", sumaAsegurada: "$541,414", deducible: "5%", prima: 1797 },
      { cobertura: "RC en exceso por muerte", sumaAsegurada: "$3,000,000", deducible: "0%", prima: 151 },
      { cobertura: "Responsabilidad civil daños a terceros", sumaAsegurada: "$3,000,000", deducible: "0%", prima: 3162 },
    ],
  }),
};

const auto = {
  vehiculo: { anio: 2017, marca: "MAZDA", modelo: "3", version: "I TOURING", transmision: "AUT", serie: null, placas: null, tipo: "AUTO" },
  conductor: { nombre: "JOSÉ ÑÁÑEZ", fechaNacimiento: "1982-10-10", sexo: "H", codigoPostal: "45110", municipio: "ZAPOPAN" },
} as unknown as DatosCotizacionAuto;

const gmm = {
  ramo: "GMM",
  plan: "ESENCIAL",
  asegurados: [{ parentesco: "TITULAR", nombre: "ANA RUIZ", fechaNacimiento: "1980-01-01", sexo: "M" }],
  codigoPostal: "45200",
  estado: "JALISCO",
  municipio: "ZAPOPAN",
} as unknown as DatosCotizacionGMM;

const fila = (filas: ReturnType<typeof filasComparativo>, titulo: string) => filas.find((f) => f.titulo === titulo)?.valores;

describe("Comparativo en PDF", () => {
  it("recomienda la de menor precio, salvo que el asesor elija otra", () => {
    const opciones = [mapfre, qualitas, afirme];
    assert.deepEqual(
      { id: elegirRecomendada(opciones, null)?.opcion.id, motivo: elegirRecomendada(opciones, null)?.motivo },
      { id: afirme.id, motivo: "PRECIO" }
    );
    const elegida = elegirRecomendada(opciones, mapfre.id);
    assert.equal(elegida?.opcion.id, mapfre.id);
    assert.equal(elegida?.motivo, "ASESOR");
    assert.equal(elegida?.masBarata.id, afirme.id);
    // Un id que no es del envío no cuenta.
    assert.equal(elegirRecomendada(opciones, "otra000000001")?.motivo, "PRECIO");
    assert.equal(elegirRecomendada([], null), null);
    assert.deepEqual(ordenarOpciones(opciones, mapfre.id).map((o) => o.aseguradora), ["MAPFRE", "AFIRME", "QUALITAS"]);
  });

  it("pone en el mismo renglón la misma cobertura aunque cada aseguradora la nombre distinto", () => {
    const filas = filasComparativo({ ramo: "AUTOS", polizaActual: null }, [qualitas, mapfre, afirme]);
    assert.deepEqual(fila(filas, "Daños materiales"), ["$125,120 · deducible 3%", "Valor comercial · deducible 3%", "$541,414 · deducible 5% (total y parcial)"]);
    assert.deepEqual(fila(filas, "Responsabilidad civil"), ["$3,000,000 · deducible 0 UMA", "$1,500,000 (bienes y personas)", "$3,000,000 · deducible 0%"]);
    assert.deepEqual(fila(filas, "Asistencia legal"), ["Amparada", "—", "—"]);
    assert.deepEqual(fila(filas, "Asistencia vial"), ["—", "Amparada", "—"]);
    assert.equal(fila(filas, "Llantas y rines")?.[0], "Amparada");
    assert.deepEqual(fila(filas, "Otras coberturas incluidas"), ["—", "—", "RC en exceso por muerte"]);
    assert.deepEqual(fila(filas, "Pagando mensual (total al año)"), ["—", "$44,231.00", "—"]);
  });

  it("dice cuánto ahorra contra la póliza que ya tiene", () => {
    const polizaActual = { tipoDocumento: "POLIZA", primaTotal: 20000, formaPago: "CONTADO" } as DatosCotizacionAuto["polizaActual"] & object;
    const filas = filasComparativo({ ramo: "AUTOS", polizaActual }, [afirme, mapfre]);
    assert.deepEqual(fila(filas, "Contra lo que paga hoy ($20,000.00)"), ["Ahorra $1,800.00 (9%)", "$21,000.00 más"]);
  });

  it("en gastos médicos saca suma, deducible y coaseguro de donde los ponga cada aseguradora", () => {
    const gnp: OpcionComparativo = {
      id: "gnp0000000001",
      aseguradora: "GNP",
      resultado: resultado({
        primaTotal: 18500,
        coberturas: [
          { cobertura: "Titular H 22", sumaAsegurada: "$93,280,000", deducible: "$32,000 · coaseguro 10%", prima: 17920 },
          { cobertura: "Cero Deducible por Accidente", sumaAsegurada: null, deducible: null, prima: 1640 },
        ],
      }),
    };
    const planSeguro: OpcionComparativo = {
      id: "plan000000001",
      aseguradora: "PLAN_SEGURO",
      resultado: resultado({
        primaTotal: 14600,
        coberturas: [
          { cobertura: "Titular H 22", sumaAsegurada: null, deducible: null, prima: 11095 },
          { cobertura: "Gastos médicos 20000 UMAM ($71,324,400.00) · coaseguro 10% (tope $50,000.00) · S", sumaAsegurada: null, deducible: null, prima: null },
          { cobertura: "Emergencia en el Extranjero (EMER)", sumaAsegurada: null, deducible: null, prima: null },
        ],
      }),
    };
    const filas = filasComparativo({ ramo: "GMM" }, [gnp, planSeguro]);
    assert.deepEqual(fila(filas, "Suma asegurada"), ["$93,280,000", "$71,324,400.00"]);
    assert.deepEqual(fila(filas, "Deducible"), ["$32,000", "—"]);
    assert.deepEqual(fila(filas, "Coaseguro"), ["10%", "10% (tope $50,000.00)"]);
    assert.deepEqual(fila(filas, "Coberturas adicionales"), ["Cero Deducible por Accidente ($1,640.00)", "Emergencia en el Extranjero (EMER)"]);
  });

  it("sale en autos y en gastos médicos, y con muchas aseguradoras sigue en otra página", async () => {
    const pdf = await pdfComparativo(
      { ramo: "AUTOS", datos: auto, polizaActual: null, opciones: [qualitas, mapfre, afirme], recomendadaId: null, sinPrecio: ["HDI"], fecha: "2026-12-16" },
      marca
    );
    assert.ok(esPdf(pdf));
    assert.equal((await PDFDocument.load(pdf)).getPageCount(), 1);

    const muchas = Array.from({ length: OPCIONES_POR_PAGINA + 2 }, (_, i) => ({ ...qualitas, id: `q${i}00000000000`, aseguradora: `X${i} 🚗` }));
    const largo = await pdfComparativo(
      { ramo: "GMM", datos: gmm, opciones: muchas, recomendadaId: muchas[3].id, sinPrecio: [], fecha: "2026-12-16" },
      { ...marca, colorHex: null, logo: new Uint8Array([0x89, 0x50, 1, 2]) }
    );
    assert.ok((await PDFDocument.load(largo)).getPageCount() >= 2);
    await assert.rejects(() => pdfComparativo({ ramo: "GMM", datos: gmm, opciones: [], recomendadaId: null, sinPrecio: [], fecha: "2026-12-16" }, marca));
  });

  it("nombra el archivo con el auto o el titular", () => {
    assert.equal(nombreComparativo({ ramo: "AUTOS", datos: auto, fecha: "2026-12-16" }), "Comparativo MAZDA 3 2017 2026-12-16.pdf");
    assert.equal(nombreComparativo({ ramo: "GMM", datos: gmm, fecha: "2026-12-16" }), "Comparativo Gastos medicos ANA RUIZ 2026-12-16.pdf");
  });
});
