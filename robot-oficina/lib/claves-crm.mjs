// Claves que el administrador capturó en ZenSecure (Multicotizador → Conexiones → «Claves del robot»).
//
// El CRM las manda cerradas con la llave del robot (lib/sobre.mjs) en la respuesta del reporte de estado:
// [{ aseguradora, sobre, actualizadaAt }]. Aquí se abren y se guardan igual que las que se escriben con
// «Guardar claves de un portal» (cifradas con DPAPI, lib/claves.mjs), así la guardia las usa sin cambios.
//
// Se anota cuáles vinieron del CRM (y de qué fecha) para: abrir solo las nuevas o cambiadas, y borrar las
// que el administrador quitó. Las guardadas a mano en esta computadora no se tocan, salvo que el CRM mande
// claves para ese mismo portal (las del CRM mandan).

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { DIR_CLAVES } from "./config.mjs";
import { borrarClaves, guardarClaves } from "./claves.mjs";
import { registrar } from "./avisos.mjs";
import { abrirSobre } from "./sobre.mjs";

const ARCHIVO_ORIGEN = join(DIR_CLAVES, "origen-crm.json");

function leerOrigen() {
  try {
    return existsSync(ARCHIVO_ORIGEN) ? JSON.parse(readFileSync(ARCHIVO_ORIGEN, "utf8")) : {};
  } catch {
    return {};
  }
}

/** ¿Las claves de este portal vinieron de ZenSecure? */
export const clavesDelCrm = (clave) => Boolean(leerOrigen()[clave]);

/**
 * Deja las claves de esta computadora igual que las del CRM. `lista` es lo que respondió el CRM (null si no
 * respondió: entonces no se toca nada). `abrir`, `guardar`, `borrar` y `origen` se cambian en las pruebas.
 * @param {Array<{aseguradora: string, sobre: any, actualizadaAt: string}> | null} lista
 * @param {{abrir?: Function, guardar?: Function, borrar?: Function, origen?: Record<string, string> | null}} [opciones]
 */
export function sincronizarClaves(lista, { abrir = abrirSobre, guardar = guardarClaves, borrar = borrarClaves, origen = null } = {}) {
  if (!Array.isArray(lista)) return { nuevas: [], borradas: [], ilegibles: [] };
  const anotado = origen ?? leerOrigen();
  const nuevas = [];
  const borradas = [];
  const ilegibles = [];
  const vigentes = new Set();

  for (const item of lista) {
    const clave = typeof item?.aseguradora === "string" ? item.aseguradora : null;
    if (!clave || !/^[A-Z0-9_]{2,30}$/.test(clave)) continue;
    vigentes.add(clave);
    if (anotado[clave] === item.actualizadaAt) continue;
    try {
      const valores = abrir(item.sobre, clave);
      guardar(clave, valores);
      anotado[clave] = item.actualizadaAt;
      nuevas.push(clave);
    } catch (e) {
      ilegibles.push(clave);
      registrar(`No se pudieron abrir las claves de ${clave} que mandó ZenSecure:`, e instanceof Error ? e.message : e);
    }
  }

  for (const clave of Object.keys(anotado)) {
    if (vigentes.has(clave)) continue;
    borrar(clave);
    delete anotado[clave];
    borradas.push(clave);
  }

  if (nuevas.length || borradas.length) {
    if (!origen) writeFileSync(ARCHIVO_ORIGEN, JSON.stringify(anotado));
    if (nuevas.length) registrar(`Claves recibidas de ZenSecure: ${nuevas.join(", ")}.`);
    if (borradas.length) registrar(`Claves que el administrador quitó en ZenSecure (se borraron aquí): ${borradas.join(", ")}.`);
  }
  return { nuevas, borradas, ilegibles };
}
