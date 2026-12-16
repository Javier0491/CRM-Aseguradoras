// Corregir una cotización que no salió (o que se pidió con un dato mal) y volver a cotizarla, sin
// capturar todo otra vez. Sin dependencias del servidor: lo usan la lista, los formularios y las pruebas.

const VARIAS_VERSIONES = /^Hay varias versiones posibles de .+? en .+?; indica cuál: ([\s\S]+)$/;

/**
 * Si el robot no supo cuál versión elegir, sus opciones tal como las escribe el portal; si no, null.
 * Todos los portales dejan el mismo mensaje: «Hay varias versiones posibles de … en …; indica cuál: A · B.»
 */
export function opcionesDeVersion(error: string | null | undefined): string[] | null {
  const m = error?.trim().match(VARIAS_VERSIONES);
  if (!m) return null;
  // El punto final lo agrega el mensaje; la última opción puede traer el suyo («05 OCUP.»).
  const opciones = m[1]
    .replace(/\.$/, "")
    .split(" · ")
    .map((o) => o.trim())
    .filter((o) => o.length > 0 && o.length <= 120);
  return opciones.length > 0 ? [...new Set(opciones)] : null;
}

/** Enlace que abre el formulario del ramo con los datos de una solicitud, para corregirla. */
export function enlaceCorregir(ramo: "AUTOS" | "GMM", id: string): string {
  return `/cotizador?${ramo === "GMM" ? "ramo=gmm&" : ""}corregir=${encodeURIComponent(id)}#formulario`;
}
