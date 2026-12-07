// Cierra las claves de un portal en el NAVEGADOR del administrador, antes de enviarlas a ZenSecure.
//
// Cifrado híbrido con Web Crypto: una llave AES-256-GCM nueva cifra el JSON con los valores, y esa llave se
// cierra con la llave pública RSA-OAEP (SHA-256) del robot. El servidor guarda el sobre sin poder abrirlo;
// solo la computadora del robot tiene la llave privada (robot-oficina/lib/sobre.mjs lo abre).
//
// Funciona igual en el navegador y en Node 20+ (las pruebas lo usan para comprobar que el robot lo abre).

import { aadClaves, type LlavePublicaRobot, type SobreClaves } from "@/lib/cotizador/reglas";

function aBase64Url(bytes: ArrayBuffer | Uint8Array): string {
  const arreglo = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let binario = "";
  for (const b of arreglo) binario += String.fromCharCode(b);
  return btoa(binario).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** Cierra `valores` (p. ej. { usuario, contrasena }) para el portal `aseguradora` con la llave del robot. */
export async function cerrarClaves(
  valores: Record<string, string>,
  llave: LlavePublicaRobot,
  aseguradora: string
): Promise<SobreClaves> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) throw new Error("Este navegador no permite cifrar. Usa Chrome o Edge actualizados.");

  const publica = await subtle.importKey(
    "jwk",
    { kty: "RSA", n: llave.jwk.n, e: llave.jwk.e, alg: "RSA-OAEP-256", ext: true },
    { name: "RSA-OAEP", hash: "SHA-256" },
    false,
    ["encrypt"]
  );
  const aes = await subtle.generateKey({ name: "AES-GCM", length: 256 }, true, ["encrypt"]);
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const datos = new TextEncoder().encode(JSON.stringify(valores));
  const aad = new TextEncoder().encode(aadClaves(aseguradora, llave.huella));

  const d = await subtle.encrypt({ name: "AES-GCM", iv, additionalData: aad }, aes, datos);
  const k = await subtle.encrypt({ name: "RSA-OAEP" }, publica, await subtle.exportKey("raw", aes));
  return { v: 1, huella: llave.huella, k: aBase64Url(k), iv: aBase64Url(iv), d: aBase64Url(d) };
}
