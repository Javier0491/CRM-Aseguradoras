// La llave del robot para las claves que el administrador captura en ZenSecure (Multicotizador → Conexiones).
//
// La primera vez se crea un par RSA de 3072 bits. La pública se manda al CRM con el reporte de estado; con
// ella el NAVEGADOR del administrador cierra las claves (lib/cotizador/sobre-claves.ts del CRM) y ZenSecure
// guarda el sobre sin poder abrirlo. La privada vive solo aquí, cifrada con la protección de datos de
// Windows (DPAPI): si la computadora se reinstala sin respaldo, hay que volver a capturar las claves.
//
// Respaldo: `respaldarLlave(frase)` la guarda cifrada con una frase (scrypt + AES-256-GCM) y
// `restaurarLlave(texto, frase)` la recupera en otra computadora.

import { createDecipheriv, createCipheriv, createHash, createPrivateKey, createPublicKey, constants, generateKeyPairSync, privateDecrypt, randomBytes, scryptSync } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { DIR_DATOS } from "./config.mjs";
import { cifrar, descifrar } from "./cifrado.mjs";

export const ARCHIVO_LLAVE = join(DIR_DATOS, "llave-claves.dat");

/** El mismo texto que `aadClaves` en lib/cotizador/reglas.ts del CRM. */
export const aadClaves = (aseguradora, huella) => `zensecure-claves|${aseguradora}|${huella}`;

/** De la llave privada: lo que se publica (JWK sin partes privadas) y su huella. */
export function datosPublicos(privada) {
  const { kty, n, e } = createPublicKey(privada).export({ format: "jwk" });
  const huella = createHash("sha256").update(Buffer.from(n, "base64url")).digest("base64url").slice(0, 32);
  return { jwk: { kty, n, e }, huella };
}

export function crearLlave() {
  return generateKeyPairSync("rsa", { modulusLength: 3072, publicExponent: 0x10001 }).privateKey;
}

let enMemoria = null;

/** La llave del robot: la lee de esta computadora o la crea la primera vez. { privada, publica } */
export function llaveDelRobot() {
  if (enMemoria) return enMemoria;
  let privada;
  if (existsSync(ARCHIVO_LLAVE)) {
    privada = createPrivateKey(descifrar(readFileSync(ARCHIVO_LLAVE, "utf8")));
  } else {
    privada = crearLlave();
    guardarLlave(privada);
  }
  enMemoria = { privada, publica: datosPublicos(privada) };
  return enMemoria;
}

function guardarLlave(privada) {
  writeFileSync(ARCHIVO_LLAVE, cifrar(privada.export({ type: "pkcs8", format: "pem" })));
  enMemoria = null;
}

/** Abre un sobre { v, huella, k, iv, d } del portal `aseguradora`. Lanza si no es para esta llave. */
export function abrirSobreCon(privada, huella, sobre, aseguradora) {
  if (!sobre || sobre.v !== 1) throw new Error("El sobre no tiene la forma esperada.");
  if (sobre.huella !== huella) throw new Error("Las claves se cerraron con otra llave del robot.");
  const aes = privateDecrypt({ key: privada, padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: "sha256" }, Buffer.from(sobre.k, "base64url"));
  const todo = Buffer.from(sobre.d, "base64url");
  const descifrador = createDecipheriv("aes-256-gcm", aes, Buffer.from(sobre.iv, "base64url"));
  descifrador.setAAD(Buffer.from(aadClaves(aseguradora, huella), "utf8"));
  descifrador.setAuthTag(todo.subarray(todo.length - 16));
  const texto = Buffer.concat([descifrador.update(todo.subarray(0, todo.length - 16)), descifrador.final()]).toString("utf8");
  const valores = JSON.parse(texto);
  if (!valores || typeof valores !== "object" || Array.isArray(valores)) throw new Error("El sobre no trae claves.");
  return valores;
}

export function abrirSobre(sobre, aseguradora) {
  const { privada, publica } = llaveDelRobot();
  return abrirSobreCon(privada, publica.huella, sobre, aseguradora);
}

/** Texto para guardar en otro lado: la llave privada cifrada con la frase. */
export function respaldarLlave(frase, privada = llaveDelRobot().privada) {
  if (String(frase).length < 10) throw new Error("La frase debe tener al menos 10 caracteres.");
  const sal = randomBytes(16);
  const iv = randomBytes(12);
  const clave = scryptSync(String(frase), sal, 32, { N: 2 ** 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
  const cifrador = createCipheriv("aes-256-gcm", clave, iv);
  const d = Buffer.concat([cifrador.update(privada.export({ type: "pkcs8", format: "pem" }), "utf8"), cifrador.final()]);
  const huella = datosPublicos(privada).huella;
  return JSON.stringify({ zensecure: "respaldo-llave-robot", v: 1, huella, sal: sal.toString("base64url"), iv: iv.toString("base64url"), d: d.toString("base64url"), tag: cifrador.getAuthTag().toString("base64url") });
}

/** Recupera la llave de un respaldo (lanza si la frase no es la correcta). Devuelve la llave privada. */
export function leerRespaldo(texto, frase) {
  const r = JSON.parse(texto);
  if (r?.zensecure !== "respaldo-llave-robot" || r.v !== 1) throw new Error("Ese archivo no es un respaldo de la llave del robot.");
  const clave = scryptSync(String(frase), Buffer.from(r.sal, "base64url"), 32, { N: 2 ** 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
  const descifrador = createDecipheriv("aes-256-gcm", clave, Buffer.from(r.iv, "base64url"));
  descifrador.setAuthTag(Buffer.from(r.tag, "base64url"));
  let pem;
  try {
    pem = Buffer.concat([descifrador.update(Buffer.from(r.d, "base64url")), descifrador.final()]).toString("utf8");
  } catch {
    throw new Error("La frase no es la correcta.");
  }
  return createPrivateKey(pem);
}

/** Restaura la llave de un respaldo en esta computadora (reemplaza la que haya). Devuelve su huella. */
export function restaurarLlave(texto, frase) {
  const privada = leerRespaldo(texto, frase);
  guardarLlave(privada);
  return datosPublicos(privada).huella;
}
