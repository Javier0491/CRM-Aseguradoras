import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { enlaceCorregir, opcionesDeVersion } from "@/lib/cotizador/corregir";
import { mejorOpcion } from "../robot-oficina/lib/pagina.mjs";

describe("Corregir una cotización", () => {
  it("saca las versiones que ofreció el portal, tal como las escribe", () => {
    // Mensajes reales del robot.
    assert.deepEqual(
      opcionesDeVersion(
        "Hay varias versiones posibles de VOLKSWAGEN JETTA 2023 en Qualitas; indica cuál: A-SPEC 5P L4 2.0T TBO AWD ABS BA QC AC R20 NAVI AUT OC · ADVANCE 5P L4 2.0T BA ABS AA AUT., 05 OCUP.."
      ),
      ["A-SPEC 5P L4 2.0T TBO AWD ABS BA QC AC R20 NAVI AUT OC", "ADVANCE 5P L4 2.0T BA ABS AA AUT., 05 OCUP."]
    );
    assert.deepEqual(
      opcionesDeVersion(
        "Hay varias versiones posibles de FORD FUSION 2016 en Zurich; indica cuál: C2F FUSION SE LUX GTDI SEDAN AUT · C2E FUSION SE LUX PLUS NAV GTDI SEDAN AUT."
      ),
      ["C2F FUSION SE LUX GTDI SEDAN AUT", "C2E FUSION SE LUX PLUS NAV GTDI SEDAN AUT"]
    );
    assert.equal(opcionesDeVersion("Qualitas no avanzó a la siguiente pantalla."), null);
    assert.equal(opcionesDeVersion(null), null);
  });

  it("abre el formulario del ramo con la cotización", () => {
    assert.equal(enlaceCorregir("AUTOS", "abc123def456"), "/cotizador?corregir=abc123def456#formulario");
    assert.equal(enlaceCorregir("GMM", "abc123def456"), "/cotizador?ramo=gmm&corregir=abc123def456#formulario");
  });

  it("el robot toma la versión elegida aunque otra más larga traiga las mismas palabras", () => {
    const opciones = [
      "SE LUXURY 4P L4 2.0L GTDI VP R18 SELEC AUT., 05 OCUP.",
      "SE LUXURY PLUS 4P L4 2.0L GTDI VP R18 SELEC NAVI AUT., 05 OCUP.",
    ];
    assert.equal(mejorOpcion(opciones, opciones[0], { transmision: "AUT" }).elegida, opciones[0]);
    assert.equal(mejorOpcion(opciones, opciones[1], { transmision: "AUT" }).elegida, opciones[1]);
    // Las palabras de equipo (ABS, BA, QC, AUT…) no bastan: pregunta en vez de cotizar otra versión.
    const jetta = [
      "JETTA GLI SEDAN DSG AA EE CD BA QC VP 230HP ABS 2.0L 4CIL 4P 5OCUP",
      "JETTA COMFORTLINE SEDAN TIPTRONIC AA EE CD BA QC VP 148HP ABS 1.4L 4CIL 4P 5OCUP",
    ];
    assert.equal(mejorOpcion(jetta, "A-SPEC 5P L4 2.0T TBO AWD ABS BA QC AC R20", { transmision: "AUT" }).elegida, null);
    assert.equal(mejorOpcion(jetta, "COMFORTLINE 1.4L TSI TIPTRONIC", { transmision: "AUT" }).elegida, jetta[1]);
    // Con una versión vaga sigue preguntando en vez de adivinar.
    assert.equal(mejorOpcion(opciones, "SE LUXURY 2.0", { transmision: "AUT" }).elegida, null);
  });
});
