import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { PDFDocument } from "pdf-lib";

import { ASEGURADORAS_GMM, type DatosCotizacionGMM } from "@/lib/cotizador/gmm";
import { desglose, notasParaCliente, paqueteLegible, pdfCotizacion } from "@/lib/cotizador/pdf";
import { ASEGURADORAS_COTIZADOR, esPdf, nombrePdfCotizacion, type DatosCotizacionAuto, type ResultadoCotizacion } from "@/lib/cotizador/reglas";

const marca = { nombre: "Seguros Ruiz", colorHex: "#C5A059", correo: "servicio@ejemplo.mx", logo: null };

const resultado = (cambios: Partial<ResultadoCotizacion> = {}): ResultadoCotizacion => ({
  numeroCotizacion: null,
  paquete: "Amplia",
  formaPago: "CONTADO",
  primaTotal: 11600,
  primaNeta: 9500,
  derechoPoliza: 500,
  iva: 1600,
  bonificacion: 25,
  sumaAseguradaVehiculo: null,
  otrasFormasPago: [{ formaPago: "MENSUAL", primaTotal: 12500 }],
  coberturas: [{ cobertura: "Daños materiales", sumaAsegurada: "Valor comercial", deducible: "5%", prima: 100 }],
  avisos: [],
  ...cambios,
});

const auto = {
  aseguradora: "MAPFRE",
  vehiculo: { anio: 2023, marca: "AUDI", modelo: "Q3", version: "SPORTBACK 35", transmision: "AUT", serie: null, placas: null, uso: "PARTICULAR", tipo: "AUTO", procedencia: "RESIDENTE", valor: "COMERCIAL" },
  conductor: { nombre: "JOSÉ ÑÁÑEZ", fechaNacimiento: "1982-10-10", sexo: "H", codigoPostal: "45110", municipio: "ZAPOPAN" },
} as unknown as DatosCotizacionAuto;

const gmm = {
  ramo: "GMM",
  asegurados: [
    { parentesco: "TITULAR", nombre: "ANA RUIZ", fechaNacimiento: "1980-01-01", sexo: "M" },
    { parentesco: "HIJO", nombre: null, fechaNacimiento: "2015-01-01", sexo: "H" },
  ],
  codigoPostal: "45200",
  estado: "JALISCO",
  municipio: "ZAPOPAN",
} as unknown as DatosCotizacionGMM;

describe("PDF de la cotización", () => {
  it("sale para todas las aseguradoras de autos y de gastos médicos", async () => {
    for (const aseguradora of Object.keys(ASEGURADORAS_COTIZADOR)) {
      assert.ok(esPdf(await pdfCotizacion({ ramo: "AUTOS", aseguradora, datos: auto, resultado: resultado(), fecha: "2026-12-14" }, marca)), aseguradora);
    }
    for (const aseguradora of Object.keys(ASEGURADORAS_GMM)) {
      assert.ok(esPdf(await pdfCotizacion({ ramo: "GMM", aseguradora, datos: gmm, resultado: resultado(), fecha: "2026-12-14" }, marca)), aseguradora);
    }
  });

  it("no falla con símbolos raros, logo dañado, textos larguísimos ni muchas coberturas", async () => {
    const coberturas = Array.from({ length: 40 }, (_, i) => ({ cobertura: `Cobertura ${i} 🚗 ≥ ${"X".repeat(70)}`, sumaAsegurada: null, deducible: "→ 5%", prima: null }));
    const pdf = await pdfCotizacion(
      { ramo: "AUTOS", aseguradora: "GNP", datos: auto, resultado: resultado({ coberturas, primaNeta: null, otrasFormasPago: [] }), fecha: "2026-12-14" },
      { ...marca, colorHex: null, logo: new Uint8Array([0x89, 0x50, 1, 2, 3]) }
    );
    assert.ok((await PDFDocument.load(pdf)).getPageCount() > 1);
  });

  it("no le enseña al cliente los avisos internos del robot", () => {
    const pagos = ["Primer pago $1,200 y 11 pagos de $900.", "12 pagos de $900.", "Incluye $300 de recargo por pago mensual."];
    const internos = [
      "Mapfre con 34 % de descuento (el máximo). La campaña de comisión extra solo aplica con 15 % o menos.",
      "El robot no aplica las notas escritas a mano: «x». Revísalas.",
      "Precio de pantalla de Zurich; para guardarla hay que capturar en el portal el beneficiario.",
    ];
    assert.deepEqual(notasParaCliente([...internos, ...pagos]), pagos);
  });

  it("el desglose siempre cuadra con el total", () => {
    assert.equal(desglose(resultado()).length, 3);
    assert.deepEqual(desglose(resultado({ primaTotal: 11900, formaPago: "MENSUAL" })).at(-1), ["Recargo por pago fraccionado", 300]);
    assert.deepEqual(desglose(resultado({ primaTotal: 11400 })).at(-1), ["Otros ajustes", -200]);
  });

  it("nombra el archivo y quita el paquete recortado", () => {
    assert.equal(nombrePdfCotizacion("GNP", null, undefined, "Gastos medicos ANA RUIZ"), "Cotizacion GNP Gastos medicos ANA RUIZ.pdf");
    assert.equal(paqueteLegible("GNP Personaliza Fija Nacional · tabulado"), "GNP Personaliza Fija Nacional");
    assert.equal(paqueteLegible("Plus Amplio"), "Plus Amplio");
  });
});
