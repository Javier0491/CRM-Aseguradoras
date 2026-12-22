import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { armarPedidoVersion, interpretarEleccionVersion, validarPedidoVersion } from "@/lib/cotizador/version-ia";

const opciones = ["FORD FUSION HEV SE L4 2.0L 4 PUERTAS AUT HIBRIDO", "FORD FUSION SE LUXURY L4 2.0T 240 CP 4 PUERTAS AUT PIEL BA AA"];

describe("versión del vehículo con IA", () => {
  it("valida lo que manda el robot y quita repetidas", () => {
    const r = validarPedidoVersion({
      aseguradora: " afirme ",
      vehiculo: { marca: "FORD", modelo: "FUSION", anio: "2016", version: " SE LUXURY  2.0L GTDI ", transmision: "AUT" },
      opciones: [...opciones, opciones[0], "", 5],
    });
    assert.ok(r.ok);
    assert.equal(r.valor.aseguradora, "AFIRME");
    assert.equal(r.valor.vehiculo.anio, 2016);
    assert.equal(r.valor.vehiculo.version, "SE LUXURY 2.0L GTDI");
    assert.deepEqual(r.valor.opciones, opciones);
  });

  it("rechaza pedidos incompletos", () => {
    assert.equal(validarPedidoVersion({ aseguradora: "AFIRME", vehiculo: { version: "" }, opciones }).ok, false);
    assert.equal(validarPedidoVersion({ aseguradora: "AFIRME", vehiculo: { version: "SE" }, opciones: [opciones[0]] }).ok, false);
    assert.equal(validarPedidoVersion({ aseguradora: "", vehiculo: { version: "SE" }, opciones }).ok, false);
    assert.equal(validarPedidoVersion({ aseguradora: "AFIRME", vehiculo: { version: "SE" }, opciones: Array.from({ length: 201 }, (_, i) => `V${i}`) }).ok, false);
  });

  it("numera las versiones para la IA", () => {
    const t = armarPedidoVersion({ aseguradora: "AFIRME", vehiculo: { marca: "FORD", modelo: "FUSION", anio: 2016, version: "SE LUXURY", transmision: "AUT" }, opciones });
    assert.match(t, /Versión pedida: SE LUXURY/);
    assert.match(t, /Transmisión pedida: automática/);
    assert.match(t, /2\. FORD FUSION SE LUXURY L4 2\.0T/);
  });

  it("vuelve la respuesta una versión de la lista, o ninguna", () => {
    assert.deepEqual(interpretarEleccionVersion({ indice: 2, seguridad: "ALTA", razon: "misma versión" }, opciones), { elegida: opciones[1], seguridad: "ALTA", razon: "misma versión" });
    assert.equal(interpretarEleccionVersion({ indice: 3, seguridad: "ALTA", razon: "" }, opciones).elegida, null);
    assert.equal(interpretarEleccionVersion({ indice: null, seguridad: "ALTA", razon: "ninguna" }, opciones).elegida, null);
    assert.equal(interpretarEleccionVersion({ indice: 1, seguridad: "RARA", razon: "" }, opciones).seguridad, "BAJA");
    assert.equal(interpretarEleccionVersion(null, opciones).elegida, null);
  });
});
