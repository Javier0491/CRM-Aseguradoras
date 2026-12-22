// Elegir la versión del vehículo con la IA del CRM (2026-12-22).
//
// Cada aseguradora escribe el mismo auto a su manera y comparar palabra por palabra se equivoca (en Afirme eligió el
// Fusion híbrido en vez del SE LUXURY 2.0 turbo) o se rinde («hay varias versiones, indica cuál»). Antes de quedarse
// con lo que diga la comparación de palabras, el robot pregunta al CRM (que tiene la clave de la IA) cuál versión del
// catálogo es el mismo vehículo. Solo viaja el auto: nunca datos del cliente.
//
// - Seguridad ALTA: se usa la de la IA.
// - MEDIA: se usa la de la IA y se avisa que la revisen.
// - BAJA, sin respuesta o sin IA: se sigue con la comparación de palabras de siempre.
// - La IA dice que ninguna es el mismo auto: se sigue con la comparación de palabras y se avisa.

import { pedirVersionIA } from "./crm.mjs";
import { normalizar } from "./pagina.mjs";

/**
 * Devuelve { elegida: texto de `opciones` | null, aviso: texto | null }. Nunca lanza.
 * `opciones` son los textos tal como se eligen en el portal.
 */
export async function versionConIA(aseguradora, opciones, v, paso = () => {}) {
  const unicas = [...new Set(opciones.map((o) => String(o ?? "").trim()).filter(Boolean))];
  const pedida = String(v.version ?? "").trim();
  if (unicas.length < 2 || !pedida) return { elegida: null, aviso: null };
  // Si el portal trae exactamente la versión pedida (p. ej. la misma aseguradora de donde salió), no hace falta la IA.
  const exacta = unicas.filter((o) => normalizar(o) === normalizar(pedida) || normalizar(o) === normalizar(`${v.modelo ?? ""} ${pedida}`));
  if (exacta.length === 1) return { elegida: exacta[0], aviso: null };

  const r = await pedirVersionIA({
    aseguradora,
    vehiculo: { marca: v.marca ?? "", modelo: v.modelo ?? "", anio: v.anio ?? null, version: pedida, transmision: v.transmision ?? null },
    opciones: unicas.slice(0, 200),
  });
  if (!r) {
    paso("la IA no respondió; la versión se elige comparando palabras");
    return { elegida: null, aviso: null };
  }
  const razon = r.razon ? ` (${r.razon})` : "";
  if (!r.elegida || !unicas.includes(r.elegida)) {
    paso(`la IA no encontró una versión igual a la pedida${razon}`);
    return { elegida: null, aviso: `La IA no encontró en ${aseguradora} una versión igual a «${pedida}»${razon}; revisa la versión que se usó.` };
  }
  if (r.seguridad === "BAJA") {
    paso(`la IA no está segura de la versión (${r.elegida})${razon}; se elige comparando palabras`);
    return { elegida: null, aviso: null };
  }
  paso(`versión elegida con IA (${r.seguridad === "ALTA" ? "segura" : "con duda"}): ${r.elegida}${razon}`);
  return {
    elegida: r.elegida,
    aviso: r.seguridad === "ALTA" ? null : `Versión elegida con IA, revísala: «${r.elegida}»${razon}.`,
  };
}
