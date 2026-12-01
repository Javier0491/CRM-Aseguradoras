// Claves de agente que la agencia concilia en una aseguradora (Aseguradora.clavesAgente). Un estado
// de cuenta de promotoría (p. ej. el «Reporte integral de comisiones» de MetLife) trae las
// comisiones de todos los agentes de la promotoría; la agencia solo concilia las de sus claves.
// Lógica pura: la usan el navegador (para mostrar qué se deja fuera) y el servidor (que la repite).

export const MAX_CLAVES_AGENTE = 50;
const CLAVE_VALIDA = /^[A-Z0-9-]{1,20}$/;

/** Clave comparable: mayúsculas, sin espacios ni ceros a la izquierda ("012959" = "12959"). */
export const normalizarClave = (c: string) =>
  c
    .toUpperCase()
    .replace(/\s+/g, "")
    .replace(/^0+(?=.)/, "");

/**
 * Claves escritas por el usuario ("13219, 12959" o una por renglón), normalizadas y sin repetir.
 * null si alguna no es una clave válida o son demasiadas.
 */
export function leerClavesAgente(texto: string): string[] | null {
  const claves = [...new Set(texto.split(/[\s,;]+/).filter(Boolean).map(normalizarClave))];
  if (claves.length > MAX_CLAVES_AGENTE || claves.some((c) => !CLAVE_VALIDA.test(c))) return null;
  return claves;
}

/**
 * Deja solo los renglones de las claves de agente indicadas. Sin claves se conservan todos; un
 * renglón sin clave (el archivo no trae la columna o la celda está vacía) también se conserva.
 */
export function filtrarPorClaves<T extends { agente?: string }>(
  filas: readonly T[],
  claves: readonly string[]
): { filas: T[]; fuera: number } {
  if (claves.length === 0) return { filas: [...filas], fuera: 0 };
  const permitidas = new Set(claves.map(normalizarClave));
  const dentro = filas.filter((f) => f.agente === undefined || permitidas.has(normalizarClave(f.agente)));
  return { filas: dentro, fuera: filas.length - dentro.length };
}
