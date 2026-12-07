import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { aadClaves, type LlavePublicaRobot, validarCamposClave, validarLlavePublica, validarReporteRobot, validarSobreClaves } from "@/lib/cotizador/reglas";
import { cerrarClaves } from "@/lib/cotizador/sobre-claves";
// El robot es JavaScript sin compilar: se prueba que abre lo que cierra el navegador.
import { aadClaves as aadDelRobot, abrirSobreCon, crearLlave, datosPublicos, leerRespaldo, respaldarLlave } from "../robot-oficina/lib/sobre.mjs";
import { sincronizarClaves } from "../robot-oficina/lib/claves-crm.mjs";

const privada = crearLlave();
const llave = datosPublicos(privada) as LlavePublicaRobot;

describe("claves de portales: navegador → robot", () => {
  it("el robot abre lo que cerró el navegador", async () => {
    const valores = { usuario: "agente123", contrasena: "Ñandú 2026!", tipo: "Promotor" };
    const sobre = await cerrarClaves(valores, llave, "HDI");
    assert.equal(sobre.v, 1);
    assert.equal(sobre.huella, llave.huella);
    assert.ok(!JSON.stringify(sobre).includes("agente123"), "el sobre no lleva el usuario a la vista");
    assert.deepEqual(validarSobreClaves(sobre), sobre);
    assert.deepEqual(abrirSobreCon(privada, llave.huella, sobre, "HDI"), valores);
  });

  it("un sobre de un portal no sirve para otro", async () => {
    const sobre = await cerrarClaves({ usuario: "a", contrasena: "b" }, llave, "MAPFRE");
    assert.throws(() => abrirSobreCon(privada, llave.huella, sobre, "ZURICH"));
  });

  it("otra llave del robot no lo abre", async () => {
    const sobre = await cerrarClaves({ usuario: "a", contrasena: "b" }, llave, "GNP");
    const otra = crearLlave();
    assert.throws(() => abrirSobreCon(otra, datosPublicos(otra).huella, sobre, "GNP"), /otra llave/);
    assert.throws(() => abrirSobreCon(otra, llave.huella, sobre, "GNP"));
  });

  it("un sobre alterado no se abre", async () => {
    const sobre = await cerrarClaves({ usuario: "a", contrasena: "b" }, llave, "GNP");
    const d = Buffer.from(sobre.d, "base64url");
    d[0] ^= 1;
    assert.throws(() => abrirSobreCon(privada, llave.huella, { ...sobre, d: d.toString("base64url") }, "GNP"));
  });

  it("CRM y robot usan el mismo texto autenticado", () => {
    assert.equal(aadClaves("HDI", "abc"), aadDelRobot("HDI", "abc"));
  });

  it("el respaldo con frase recupera la misma llave", () => {
    const texto = respaldarLlave("una frase larga y segura", privada);
    assert.ok(!texto.includes("PRIVATE KEY"));
    assert.equal(datosPublicos(leerRespaldo(texto, "una frase larga y segura")).huella, llave.huella);
    assert.throws(() => leerRespaldo(texto, "otra frase cualquiera"), /frase/);
    assert.throws(() => respaldarLlave("corta", privada), /10 caracteres/);
  });
});

describe("claves de portales: validaciones", () => {
  it("validarLlavePublica acepta la del robot y rechaza basura", () => {
    assert.deepEqual(validarLlavePublica(llave), llave);
    assert.equal(validarLlavePublica({ jwk: { ...llave.jwk, n: "corta" }, huella: llave.huella }), null);
    assert.equal(validarLlavePublica({ jwk: llave.jwk, huella: "x" }), null);
    assert.equal(validarLlavePublica({ jwk: { ...llave.jwk, kty: "EC" }, huella: llave.huella }), null);
    assert.equal(validarLlavePublica(null), null);
  });

  it("validarCamposClave se queda con lo conocido y limpio", () => {
    const campos = validarCamposClave(
      {
        HDI: [
          { clave: "usuario", etiqueta: "Clave" },
          { clave: "contrasena", etiqueta: "Contraseña", secreta: true },
          { clave: "tipo", etiqueta: "Entras como", opciones: ["Agente", "Promotor", 3], opcional: true },
          { clave: "Mal-Nombre", etiqueta: "x" },
          { clave: "usuario", etiqueta: "repetido" },
        ],
        INVENTADA: [{ clave: "usuario", etiqueta: "x" }],
      },
      ["HDI", "MAPFRE"]
    );
    assert.deepEqual(Object.keys(campos), ["HDI"]);
    assert.deepEqual(campos.HDI, [
      { clave: "usuario", etiqueta: "Clave" },
      { clave: "contrasena", etiqueta: "Contraseña", secreta: true },
      { clave: "tipo", etiqueta: "Entras como", opcional: true, opciones: ["Agente", "Promotor"] },
    ]);
  });

  it("validarSobreClaves rechaza formas raras", () => {
    const bueno = { v: 1, huella: llave.huella, k: "abc", iv: "abcdefghijklmnop", d: "xyz" };
    assert.deepEqual(validarSobreClaves({ ...bueno, extra: "no se guarda" }), bueno);
    assert.equal(validarSobreClaves({ ...bueno, v: 2 }), null);
    assert.equal(validarSobreClaves({ ...bueno, d: "con espacios no" }), null);
    assert.equal(validarSobreClaves({ ...bueno, d: "a".repeat(5000) }), null);
    assert.equal(validarSobreClaves("texto"), null);
  });

  it("el reporte del robot guarda llave y campos solo si la llave sirve", () => {
    const portales = [{ aseguradora: "HDI", estado: "DENTRO", desde: new Date().toISOString(), mensaje: null, entraSola: true }];
    const camposClave = { HDI: [{ clave: "usuario", etiqueta: "Clave" }] };
    const con = validarReporteRobot({ version: "1.2.0", portales, llavePublica: llave, camposClave }, ["HDI"]);
    assert.ok(con.ok);
    assert.deepEqual(con.ok && con.valor.llavePublica, llave);
    assert.deepEqual(con.ok && con.valor.camposClave, camposClave);
    const sin = validarReporteRobot({ version: "1.1.0", portales, llavePublica: { basura: true }, camposClave }, ["HDI"]);
    assert.ok(sin.ok && sin.valor.llavePublica === undefined && sin.valor.camposClave === undefined);
  });
});

describe("claves de portales: el robot sincroniza con ZenSecure", () => {
  const prueba = () => {
    const guardadas: Record<string, unknown> = {};
    const borradas: string[] = [];
    const origen: Record<string, string> = {};
    const opciones = {
      abrir: (sobre: { valores: Record<string, string> }) => {
        if (!sobre?.valores) throw new Error("no abre");
        return sobre.valores;
      },
      guardar: (clave: string, valores: unknown) => void (guardadas[clave] = valores),
      borrar: (clave: string) => void borradas.push(clave),
      origen,
    };
    return { guardadas, borradas, origen, opciones };
  };

  it("guarda las nuevas, no repite las iguales y borra las que quitó el administrador", () => {
    const t = prueba();
    const lista = [
      { aseguradora: "MAPFRE", sobre: { valores: { usuario: "m" } }, actualizadaAt: "2026-12-07T10:00:00.000Z" },
      { aseguradora: "GNP", sobre: { valores: { usuario: "g" } }, actualizadaAt: "2026-12-07T10:00:00.000Z" },
    ];
    let r = sincronizarClaves(lista, t.opciones);
    assert.deepEqual(r.nuevas, ["MAPFRE", "GNP"]);
    assert.deepEqual(t.guardadas, { MAPFRE: { usuario: "m" }, GNP: { usuario: "g" } });

    r = sincronizarClaves(lista, t.opciones);
    assert.deepEqual(r.nuevas, []);

    r = sincronizarClaves([{ ...lista[0], sobre: { valores: { usuario: "m2" } }, actualizadaAt: "2026-12-07T11:00:00.000Z" }], t.opciones);
    assert.deepEqual(r.nuevas, ["MAPFRE"]);
    assert.deepEqual(r.borradas, ["GNP"]);
    assert.deepEqual(t.borradas, ["GNP"]);
    assert.deepEqual(t.guardadas.MAPFRE, { usuario: "m2" });
  });

  it("si no las puede abrir, avisa y no borra las que ya tenía", () => {
    const t = prueba();
    sincronizarClaves([{ aseguradora: "HDI", sobre: { valores: { usuario: "h" } }, actualizadaAt: "a" }], t.opciones);
    const r = sincronizarClaves([{ aseguradora: "HDI", sobre: { roto: true }, actualizadaAt: "b" }], t.opciones);
    assert.deepEqual(r.ilegibles, ["HDI"]);
    assert.deepEqual(t.borradas, []);
    assert.deepEqual(t.guardadas.HDI, { usuario: "h" });
  });

  it("sin respuesta del CRM no toca nada", () => {
    const t = prueba();
    t.origen.QUALITAS = "x";
    assert.deepEqual(sincronizarClaves(null, t.opciones), { nuevas: [], borradas: [], ilegibles: [] });
    assert.deepEqual(t.borradas, []);
  });
});
