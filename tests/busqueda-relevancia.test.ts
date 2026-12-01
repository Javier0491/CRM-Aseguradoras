import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { ordenarPorRelevancia, puntaje } from "@/lib/busqueda/relevancia";

const nombres = (lista: string[]) => lista.map((nombre, i) => ({ id: String(i), nombre }));

describe("orden del buscador del encabezado", () => {
  it("con una letra, primero lo que empieza con ella; no el orden alfabético", () => {
    const orden = ordenarPorRelevancia(
      nombres(["Ana López", "Juan Pérez", "Pedro Ramírez", "Alberto Sepúlveda"]),
      (c) => [c.nombre],
      "p",
      5
    ).map((c) => c.nombre);
    assert.deepEqual(orden, ["Pedro Ramírez", "Juan Pérez", "Ana López", "Alberto Sepúlveda"]);
  });

  it("sin distinguir acentos ni mayúsculas", () => {
    assert.equal(puntaje("José PÉREZ", "perez"), 2);
    assert.equal(puntaje("Ángel Ruiz", "angel"), 1);
    assert.equal(puntaje("Pedro", "PEDRO"), 0);
  });

  it("el más parecido de varios campos cuenta (RFC, teléfono…)", () => {
    const [primero] = ordenarPorRelevancia(
      [
        { id: "a", nombre: "Carlos Pegueros", rfc: "XAXX010101000" },
        { id: "b", nombre: "Mario Ruiz", rfc: "PEGM800101AB1" },
      ],
      (c) => [c.nombre, c.rfc],
      "peg",
      5
    );
    assert.equal(primero.id, "b");
  });

  it("descarta lo que no coincide, quita repetidos y respeta el límite", () => {
    const lista = [...nombres(["Pablo", "Paula", "Raúl", "Patricia"]), { id: "0", nombre: "Pablo" }];
    const orden = ordenarPorRelevancia(lista, (c) => [c.nombre], "pa", 2).map((c) => c.nombre);
    assert.deepEqual(orden, ["Pablo", "Paula"]);
  });
});
