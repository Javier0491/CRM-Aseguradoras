// Reconocer marca y modelo (submarca) del CRM en los catálogos de cada aseguradora.
// Cada opción es { valor, texto }. Si no hay una clara, se devuelve null para que el robot liste las
// opciones al ejecutivo en vez de adivinar.

import { normalizar } from "./pagina.mjs";

/** Nombres que el CRM puede traer distinto a como los llaman las aseguradoras (se prueban todos). */
const ALIAS = {
  VW: ["VOLKSWAGEN"],
  MERCEDES: ["MERCEDES BENZ"],
  "MERCEDES BENZ": ["MERCEDES BENZ"],
  "LAND ROVER": ["LAND ROVER", "LROVER"],
  GM: ["GMOTORS", "GMC"],
  "GREAT WALL": ["GREAT WALL MOTORS", "GWM"],
  "GREAT WALL MOTORS": ["GWM"],
  GWM: ["GREAT WALL MOTORS"],
  CHEVY: ["CHEVROLET"],
};

export function elegirMarca(ops, marca) {
  const base = normalizar(marca).replace(/-/g, " ");
  const buscadas = [base, ...(ALIAS[base] ?? []).map(normalizar)];
  for (const b of buscadas) {
    const exacta = ops.find((o) => normalizar(o.texto) === b);
    if (exacta) return exacta;
  }
  for (const b of buscadas) {
    const parecida = ops.find((o) => normalizar(o.texto).startsWith(b) || b.startsWith(normalizar(o.texto)));
    if (parecida) return parecida;
  }
  return null;
}

/** Submarca: exacta, luego la que empieza igual («HB» → «HB20»), luego la que aparece en modelo+versión. */
export function elegirTipo(ops, modelo, version) {
  const m = normalizar(modelo);
  const sinEspacios = (s) => s.replace(/ /g, "");
  const mv = ` ${normalizar(`${modelo} ${version}`)} `;
  const puntuadas = ops
    .map((o) => {
      const t = normalizar(o.texto);
      let p = 0;
      if (t === m || sinEspacios(t) === sinEspacios(m)) p = 100;
      else if (t.startsWith(m) || m.startsWith(t)) p = 50 + Math.min(t.length, m.length);
      else if (mv.includes(` ${t} `)) p = 20 + t.length;
      return { ...o, p };
    })
    .filter((o) => o.p > 0)
    .sort((a, b) => b.p - a.p);
  if (!puntuadas.length) return { elegida: null, empatadas: [] };
  const empatadas = puntuadas.filter((o) => o.p === puntuadas[0].p);
  return { elegida: empatadas.length === 1 ? empatadas[0] : null, empatadas };
}
