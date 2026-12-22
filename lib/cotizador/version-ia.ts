// Elegir la versión del vehículo con IA (2026-12-22).
//
// Cada aseguradora escribe el mismo auto a su manera («SE LUXURY 4P L4 2.0L GTDI» en Qualitas, «SE LUXURY L4 2.0T
// 240 CP 4 PUERTAS» en Afirme, «SE LUX GTDI SEDAN» en Zurich). Comparar palabra por palabra se equivoca (en Afirme
// eligió el híbrido) o se rinde («hay varias versiones, indica cuál»). El robot manda aquí la versión pedida y la
// lista del catálogo del portal, y la IA dice cuál es el MISMO vehículo y qué tan segura está.
//
// Aquí van solo las partes puras (validar, armar el pedido, leer la respuesta) para poder probarlas; la llamada a la
// IA está en version-ia-openai.ts. La clave de la IA vive en el servidor del CRM, nunca en el robot.

export const SEGURIDADES = ["ALTA", "MEDIA", "BAJA"] as const;
export type Seguridad = (typeof SEGURIDADES)[number];

export const MAX_OPCIONES_VERSION = 200;

export type PedidoVersion = {
  aseguradora: string;
  vehiculo: { marca: string; modelo: string; anio: number | null; version: string; transmision: "AUT" | "STD" | null };
  opciones: string[];
};

export type EleccionVersion = { elegida: string | null; seguridad: Seguridad; razon: string };

const texto = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "");

/** Revisa lo que manda el robot. */
export function validarPedidoVersion(cuerpo: unknown): { ok: true; valor: PedidoVersion } | { ok: false; error: string } {
  const c = cuerpo as { aseguradora?: unknown; vehiculo?: Record<string, unknown>; opciones?: unknown } | null;
  if (!c || typeof c !== "object") return { ok: false, error: "Cuerpo inválido." };
  const aseguradora = texto(c.aseguradora, 30).toUpperCase();
  if (!aseguradora) return { ok: false, error: "Falta la aseguradora." };
  const v = c.vehiculo ?? {};
  const version = texto(v.version, 200);
  if (!version) return { ok: false, error: "Falta la versión pedida." };
  if (!Array.isArray(c.opciones)) return { ok: false, error: "Falta la lista de versiones." };
  const opciones = [...new Set(c.opciones.map((o) => texto(o, 300)).filter(Boolean))];
  if (opciones.length < 2) return { ok: false, error: "Hacen falta al menos dos versiones." };
  if (opciones.length > MAX_OPCIONES_VERSION) return { ok: false, error: "Demasiadas versiones." };
  const anio = Number(v.anio);
  return {
    ok: true,
    valor: {
      aseguradora,
      vehiculo: {
        marca: texto(v.marca, 60),
        modelo: texto(v.modelo, 80),
        anio: Number.isInteger(anio) && anio > 1900 && anio < 2100 ? anio : null,
        version,
        transmision: v.transmision === "AUT" || v.transmision === "STD" ? v.transmision : null,
      },
      opciones,
    },
  };
}

export const INSTRUCCIONES_VERSION = `Eres experto en los catálogos de autos de las aseguradoras de México.
Recibes el vehículo que se quiere cotizar (la versión viene escrita como la usa OTRA aseguradora o el usuario) y la
lista numerada de versiones del catálogo de una aseguradora. Elige la que es EL MISMO vehículo.

Lo que importa, en este orden:
1. La versión comercial (trim): SE, SE LUXURY y SE LUXURY PLUS son distintas; SPORT, LIMITED, PLATINUM, etc. también.
2. El tren motriz: híbrido (HEV, HIBRIDO), eléctrico (EV) y enchufable (PHEV) NUNCA equivalen a uno de gasolina.
   El motor: 2.0L GTDI, 2.0T, 2.0 TURBO y ECOBOOST son el mismo motor turbo de 2.0 litros.
3. La carrocería: sedán = 4 puertas (4P, 4 PTAS); hatchback = 5 puertas (HB); convertible y coupé son distintos.
4. La transmisión: AUT = TA = automática = CVT = TIPTRONIC; STD = TM = manual.
Las abreviaturas varían: LUX = LUXURY, PTAS = PUERTAS, OCUP = ocupantes. Ignora el equipamiento menor (AA, EE, CD, BA,
ABS, piel, rines, número de ocupantes, quemacocos, clave del catálogo) salvo para desempatar.

Responde:
- indice: el número de la versión elegida, o null si ninguna es el mismo vehículo.
- seguridad: ALTA si es claramente el mismo vehículo; MEDIA si es el más parecido pero queda una diferencia menor o una
  duda razonable entre dos; BAJA si solo es una suposición.
- razon: una frase corta en español que diga por qué (p. ej. «misma versión SE LUXURY con motor 2.0 turbo; la otra es
  híbrida»).`;

export const ESQUEMA_VERSION = {
  type: "object",
  additionalProperties: false,
  required: ["indice", "seguridad", "razon"],
  properties: {
    indice: { type: ["integer", "null"] },
    seguridad: { type: "string", enum: [...SEGURIDADES] },
    razon: { type: "string" },
  },
} as const;

/** El texto que recibe la IA. */
export function armarPedidoVersion(p: PedidoVersion): string {
  const v = p.vehiculo;
  const trans = v.transmision === "AUT" ? "automática" : v.transmision === "STD" ? "manual" : "no indicada";
  return [
    `Aseguradora del catálogo: ${p.aseguradora}`,
    `Vehículo pedido: ${[v.marca, v.modelo, v.anio].filter(Boolean).join(" ")}`,
    `Versión pedida: ${v.version}`,
    `Transmisión pedida: ${trans}`,
    "",
    "Versiones del catálogo:",
    ...p.opciones.map((o, i) => `${i + 1}. ${o}`),
  ].join("\n");
}

/** Lee la respuesta de la IA y la vuelve una versión de la lista (o ninguna). */
export function interpretarEleccionVersion(respuesta: unknown, opciones: readonly string[]): EleccionVersion {
  const r = respuesta as { indice?: unknown; seguridad?: unknown; razon?: unknown } | null;
  const seguridad = SEGURIDADES.includes(r?.seguridad as Seguridad) ? (r?.seguridad as Seguridad) : "BAJA";
  const razon = texto(r?.razon, 200);
  const i = Number(r?.indice);
  const elegida = Number.isInteger(i) && i >= 1 && i <= opciones.length ? opciones[i - 1] : null;
  return { elegida, seguridad, razon };
}
