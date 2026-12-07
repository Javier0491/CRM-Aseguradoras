// Pruebas sin navegador de la entrada automática a los portales.   npm test

import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { errorNuevo, faltanClaves, renglones } from "../lib/entrada.mjs";
import { PORTALES } from "../portales/index.mjs";

const pantalla = (texto, alertas = []) => ({ alertas, renglones: renglones(texto) });

describe("errorNuevo", () => {
  const antes = renglones("Portal de Agente\nUsuario\nContraseña\n¿Olvidaste tu contraseña?\nIniciar sesión");

  it("toma el renglón nuevo que suena a error (Zurich)", () => {
    const ahora = pantalla("Portal de Agente\nDatos incorrectos.\nIntenta de nuevo\nUsuario\nContraseña\n¿Olvidaste tu contraseña?\nIniciar sesión");
    assert.equal(errorNuevo(ahora, antes), "Datos incorrectos");
  });

  it("prefiere el que habla de la clave sobre el título del aviso (Afirme)", () => {
    const ahora = pantalla("Ha ocurrido un error\nUsuario o password inválido\nUsuario\nContraseña");
    assert.equal(errorNuevo(ahora, antes), "Usuario o password inválido");
  });

  it("lo que ya estaba en pantalla no cuenta", () => {
    const fijo = renglones("Error 404 de prueba en el pie\nUsuario\nContraseña");
    assert.equal(errorNuevo(pantalla("Error 404 de prueba en el pie\nUsuario\nContraseña"), fijo), "");
  });

  it("los avisos emergentes (alert) cuentan", () => {
    assert.equal(errorNuevo(pantalla("Usuario", ["Usuario o contraseña incorrecto"]), antes), "Usuario o contraseña incorrecto");
  });

  it("sin error, nada", () => {
    assert.equal(errorNuevo(pantalla("Cargando…\nBienvenido"), antes), "");
  });
});

describe("portales", () => {
  it("todos entran solos menos El Potosí, que explica por qué", () => {
    for (const p of PORTALES) {
      if (p.clave === "EL_POTOSI") {
        assert.equal(p.entrar, undefined);
        assert.match(p.sinEntrar, /No soy un robot/);
        assert.equal(typeof p.prellenar, "function", "deja usuario y contraseña escritos");
        assert.ok(p.camposClave?.some((c) => c.secreta));
        continue;
      }
      assert.equal(typeof p.entrar, "function", p.clave);
      assert.ok(p.camposClave?.some((c) => c.secreta), `${p.clave} pide contraseña`);
    }
  });

  it("faltanClaves avisa qué falta y respeta los opcionales", () => {
    const hdi = PORTALES.find((p) => p.clave === "HDI");
    assert.equal(faltanClaves(hdi, { usuario: "123", contrasena: "x" }), null);
    assert.match(faltanClaves(hdi, { usuario: "123" }), /Contraseña/);
  });
});
