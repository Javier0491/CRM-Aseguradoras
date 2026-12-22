import assert from "node:assert/strict";
import { test } from "node:test";

import { entradaApp, zona } from "../portales/metlife-app.mjs";

test("MetLife app: zona de tarifa", () => {
  assert.equal(zona("CIUDAD DE MEXICO", "COYOACAN").municipio, "Cd. México");
  assert.match(zona("ESTADO DE MEXICO", "NAUCALPAN DE JUAREZ").estado, /^Ciudad de México/);
  assert.equal(zona("ESTADO DE MEXICO", "TOLUCA").estado, "ESTADO DE MEXICO");
  assert.equal(zona("NUEVO LEON", "SAN PEDRO GARZA GARCIA").municipio, "Monterrey");
  assert.deepEqual(zona("JALISCO", "ZAPOPAN"), { estado: "JALISCO", municipio: "ZAPOPAN" });
});

test("MetLife app: datos del CRM", () => {
  const e = entradaApp(
    {
      plan: "MEDIO", estado: "JALISCO", municipio: "ZAPOPAN", deducible: null, coaseguro: 0, sumaAsegurada: null, formaPago: "CONTADO",
      adicionales: ["DENTAL", "MUERTE_ACCIDENTAL"], notas: "muerte accidental $200,000",
      asegurados: [
        { parentesco: "TITULAR", nombre: "ANA", sexo: "M", fechaNacimiento: "1990-01-01" },
        { parentesco: "HIJO", nombre: null, sexo: "H", fechaNacimiento: "2015-01-01" },
        { parentesco: "HIJO", nombre: "ANA", sexo: "M", fechaNacimiento: "2016-01-01" },
      ],
    },
    "x.pdf"
  );
  assert.deepEqual(e.solicitantes.map((s) => [s.nombre, s.sexo, s.parentesco]), [["ANA", "F", "Titular"], ["Hijo 1", "M", "Hijo"], ["ANA 3", "F", "Hijo"]]);
  assert.equal(e.plan, "Más");
  assert.equal(e.coaseguro, 0);
  assert.equal(e.muerteAccidental, 200000);
  assert.deepEqual(e.adicionales, ["MetDental Plus"]);
});
