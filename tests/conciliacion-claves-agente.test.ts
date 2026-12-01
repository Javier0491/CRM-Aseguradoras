import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { adivinarMapeo, construirFilas, detectarEstructura, type Celda } from "@/lib/conciliacion/archivo";
import { filtrarPorClaves, leerClavesAgente, normalizarClave } from "@/lib/conciliacion/claves-agente";

// Detalle del «Reporte integral de comisiones» de MetLife: preámbulo con el promotor y
// encabezados con saltos de línea; la última columna es la clave del agente de cada renglón.
const ENCABEZADO: Celda[] = [
  "CORTE", "RAMO", "CONTRATANTE", "PÓLIZA", "FOLIO DEL RECIBO", "INICIO VIGENCIA \nDEL RECIBO",
  "TIPO DE\nCOMISIÓN", "%\nCOMISIÓN", "PRIMA\nNETA", "COMISIÓN", "CLAVE\nAGENTE",
];
const fila = (poliza: string, folio: number, comision: number, agente: Celda): Celda[] => [
  "2026-10-01 a 2026-10-04", "GMM", "CLIENTE", poliza, folio, "28/09/2026", "RENOVACION", 3, 2087.18, comision, agente,
];
const HOJA: Celda[][] = [
  ["DATOS DEL AGENTE"],
  ["NÚMERO DEL AGENTE", "NOMBRE DEL AGENTE/PROMOTOR", "NÚMERO DE LA PROMOTORÍA"],
  ["14038", "XXX", "661"],
  ENCABEZADO,
  fila("1036166", 28903462, 62.61, "10418"),
  fila("1364530", 27003306, 189.49, "12959"),
  fila("1376267", 27003307, 150.1, 13219),
  fila("1367214", 26485726, 360.07, "74711"),
];

describe("claves de agente en la conciliación", () => {
  it("detecta la columna CLAVE AGENTE y no la del nombre del agente", () => {
    const { encabezado, mapeo } = detectarEstructura(HOJA);
    assert.equal(encabezado, 3);
    assert.equal(mapeo.agente, 10);
    assert.equal(adivinarMapeo(["PÓLIZA", "COMISIÓN", "NOMBRE DEL AGENTE"]).agente, null);
    assert.equal(adivinarMapeo(["PÓLIZA", "COMISIÓN", "NO. DE AGENTE"]).agente, 2);
  });

  it("lee la clave de cada renglón, sea texto o número", () => {
    const { encabezado, mapeo } = detectarEstructura(HOJA);
    const { filas } = construirFilas(HOJA, encabezado, mapeo);
    assert.deepEqual(
      filas.map((f) => f.agente),
      ["10418", "12959", "13219", "74711"]
    );
  });

  it("deja solo los renglones de las claves de la agencia", () => {
    const { encabezado, mapeo } = detectarEstructura(HOJA);
    const { filas } = construirFilas(HOJA, encabezado, mapeo);
    const r = filtrarPorClaves(filas, ["13219", "12959"]);
    assert.deepEqual(
      r.filas.map((f) => f.poliza),
      ["1364530", "1376267"]
    );
    assert.equal(r.fuera, 2);
  });

  it("sin claves configuradas, o renglones sin clave, no filtra", () => {
    const filas = [{ agente: "10418" }, { agente: undefined }, {}];
    assert.equal(filtrarPorClaves(filas, []).filas.length, 3);
    assert.deepEqual(filtrarPorClaves(filas, ["12959"]).filas, [{ agente: undefined }, {}]);
  });

  it("compara sin ceros a la izquierda ni espacios", () => {
    assert.equal(normalizarClave(" 012959 "), "12959");
    assert.equal(filtrarPorClaves([{ agente: "012959" }], ["12959"]).fuera, 0);
  });

  it("lee las claves que escribe el usuario", () => {
    assert.deepEqual(leerClavesAgente("13219, 12959"), ["13219", "12959"]);
    assert.deepEqual(leerClavesAgente("13219\n12959; 13219"), ["13219", "12959"]);
    assert.deepEqual(leerClavesAgente("   "), []);
    assert.equal(leerClavesAgente("13219, clave mala!"), null);
  });
});
