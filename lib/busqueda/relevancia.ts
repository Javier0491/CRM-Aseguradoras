/**
 * Orden del buscador del encabezado: primero lo que se parece más a lo escrito, no lo alfabético.
 * Con "pe": "Pedro" (empieza igual) antes que "Juan Pérez" (una palabra empieza igual) antes que
 * "López" (solo lo contiene). Sin distinguir mayúsculas ni acentos.
 */

/** Minúsculas y sin acentos, para comparar "Pérez" con "perez". */
export function normalizarBusqueda(texto: string): string {
  return texto.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();
}

/**
 * Qué tan bien coincide `valor` con lo buscado (menor = mejor): 0 igual, 1 empieza igual, 2 una
 * de sus palabras empieza igual, 3 lo contiene, null no coincide.
 */
export function puntaje(valor: string | null | undefined, buscado: string): number | null {
  const v = normalizarBusqueda(valor ?? "");
  const q = normalizarBusqueda(buscado);
  if (!q || !v) return null;
  if (v === q) return 0;
  if (v.startsWith(q)) return 1;
  if (v.split(/[\s.,\-/]+/).some((palabra) => palabra.startsWith(q))) return 2;
  if (v.includes(q)) return 3;
  return null;
}

/** El mejor puntaje entre varios campos (nombre, RFC, teléfono…); null si ninguno coincide. */
export function mejorPuntaje(valores: (string | null | undefined)[], buscado: string): number | null {
  let mejor: number | null = null;
  for (const v of valores) {
    const p = puntaje(v, buscado);
    if (p !== null && (mejor === null || p < mejor)) mejor = p;
  }
  return mejor;
}

/**
 * Ordena por parecido con lo buscado y se queda con los primeros `limite`. Los empates conservan
 * el orden en que llegaron (la consulta ya los trae en un orden útil). Quita repetidos por `id` y
 * descarta los que no coinciden.
 */
export function ordenarPorRelevancia<T extends { id: string }>(
  items: T[],
  campos: (item: T) => (string | null | undefined)[],
  buscado: string,
  limite: number
): T[] {
  const vistos = new Set<string>();
  const conPuntaje: { item: T; p: number; i: number }[] = [];
  items.forEach((item, i) => {
    if (vistos.has(item.id)) return;
    vistos.add(item.id);
    const p = mejorPuntaje(campos(item), buscado);
    if (p !== null) conPuntaje.push({ item, p, i });
  });
  return conPuntaje
    .sort((a, b) => a.p - b.p || a.i - b.i)
    .slice(0, limite)
    .map((x) => x.item);
}
