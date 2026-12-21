// Catálogos y definición de campos por ramo.
import { REDES_MEDICAS, TODAS_LAS_REDES } from "@/lib/polizas/redes-medicas";

// El formulario de captura se genera a partir de esta configuración, de modo
// que agregar un campo o un ramo nuevo no requiere tocar la UI.

export const RAMOS = [
  "autos",
  "gmm_individual",
  "gmm_colectivo",
  "vida_individual",
  "vida_grupo",
  "danos",
  "rc_profesional",
  "hogar",
  "otros",
] as const;
export type Ramo = (typeof RAMOS)[number];

/** Valor del enum `Ramo` en la base de datos para cada ramo del formulario. */
export const RAMO_DB = {
  autos: "AUTOS",
  gmm_individual: "GMM_INDIVIDUAL",
  gmm_colectivo: "GMM_COLECTIVO",
  vida_individual: "VIDA_INDIVIDUAL",
  vida_grupo: "VIDA_GRUPO",
  danos: "DANOS",
  rc_profesional: "RC_PROFESIONAL",
  hogar: "HOGAR",
  otros: "OTROS",
} as const satisfies Record<Ramo, string>;

export const ramoDesdeDb = (valor: string): Ramo | null =>
  RAMOS.find((r) => RAMO_DB[r] === valor) ?? null;

// Estas etiquetas son también las opciones con las que la IA clasifica el ramo.
export const ramoLabels: Record<Ramo, string> = {
  autos: "Autos",
  gmm_individual: "GMM Individual",
  gmm_colectivo: "GMM Colectivo",
  vida_individual: "Vida Individual",
  vida_grupo: "Vida Grupo",
  danos: "Daños",
  rc_profesional: "RC Profesional",
  hogar: "Hogar",
  otros: "Otros",
};

export const FORMAS_PAGO = [
  { value: "ANUAL", label: "Anual", meses: 12 },
  { value: "SEMESTRAL", label: "Semestral", meses: 6 },
  // Tres pagos al año (p. ej. ANA Seguros en Autos).
  { value: "CUATRIMESTRAL", label: "Cuatrimestral", meses: 4 },
  { value: "TRIMESTRAL", label: "Trimestral", meses: 3 },
  { value: "MENSUAL", label: "Mensual", meses: 1 },
] as const;
export type FormaPago = (typeof FORMAS_PAGO)[number]["value"];

export type CampoTipo =
  | "text"
  | "textarea"
  | "number"
  | "currency"
  | "percent"
  | "date"
  | "select"
  | "email"
  | "tel";

/** Longitud máxima de un campo de texto largo (textarea); el resto admite 500. */
export const MAX_TEXTO_LARGO = 4000;
export const maxLongitud = (campo: CampoDef) => (campo.type === "textarea" ? MAX_TEXTO_LARGO : 500);

/**
 * Ramos cuyos asegurados se manejan con un censo poblacional externo:
 * no se capturan nombre por nombre.
 */
export const RAMOS_CON_CENSO: readonly Ramo[] = ["gmm_colectivo"];

/**
 * Ramos colectivos cuyos asegurados se capturan uno por uno y cada uno es titular de su
 * certificado (p. ej. los empleados de una póliza de Vida Grupo de Insignia Life).
 */
export const RAMOS_VARIOS_TITULARES: readonly Ramo[] = ["vida_grupo"];
export const admiteVariosTitulares = (ramo: Ramo | null | undefined) =>
  ramo != null && RAMOS_VARIOS_TITULARES.includes(ramo);

/**
 * Pólizas colectivas: se emiten a nombre de la empresa y se manejan sin teléfono ni correo del
 * cliente, así que no llevan el aviso «Falta contacto».
 */
export const RAMOS_SIN_CONTACTO: readonly Ramo[] = ["gmm_colectivo", "vida_grupo"];
/** Valores del enum de la base de datos, para filtrar las consultas. */
export const RAMOS_SIN_CONTACTO_DB = RAMOS_SIN_CONTACTO.map((r) => RAMO_DB[r]);
/** Acepta el ramo del formulario ("vida_grupo") o el de la base de datos ("VIDA_GRUPO"). */
export const requiereContacto = (ramo: string) => !RAMOS_SIN_CONTACTO.some((r) => r === ramo || RAMO_DB[r] === ramo);

/**
 * Ramos cuya prima capturada es ANUAL: la vigencia puede durar muchos años (fin del plan de
 * Vida) y la prima se repite cada año en los recibos.
 */
export const RAMOS_PRIMA_ANUAL: readonly Ramo[] = ["vida_individual", "vida_grupo"];
/** Acepta el ramo del formulario ("vida_individual") o el de la base de datos ("VIDA_INDIVIDUAL"). */
export const primaEsAnual = (ramo: string) => RAMOS_PRIMA_ANUAL.some((r) => r === ramo || RAMO_DB[r] === ramo);

/**
 * Planes de Vida Individual que se sugieren al capturar, por aseguradora. Las claves deben
 * coincidir con el nombre de la aseguradora registrada (prisma/seed.ts).
 */
export const PLANES_VIDA: Readonly<Record<string, readonly string[]>> = {
  MetLife: [
    "MetaLife",
    "MetaLife Mujer",
    "TotaLife",
    "PerfectLife",
    "Horizonte",
    "EducaLife",
    "TempoLife",
    "Seguro Básico Estandarizado de Vida",
    "Met4U",
    "Met99",
  ],
  "Seguros Atlas": ["MaxiPro 2002"],
};

export type Opcion = { value: string; label: string };

export type CampoDef = {
  name: string;
  label: string;
  type: CampoTipo;
  required?: boolean;
  placeholder?: string;
  /** Un string se usa como valor y etiqueta a la vez. */
  options?: readonly (string | Opcion)[];
  hint?: string;
  /** Ocupa las dos columnas del grid. */
  wide?: boolean;
  /** Se calcula a partir de otro campo: la IA no lo extrae. */
  derivado?: boolean;
  /** Se captura a mano: la IA no lo extrae (p. ej. datos negociados que no vienen en la carátula). */
  sinOcr?: boolean;
  /**
   * Solo "text": valores sugeridos que se ofrecen al escribir, sin impedir texto libre.
   * Un valor que coincide con una sugerencia (sin importar mayúsculas ni acentos) se
   * guarda con la forma de la sugerencia.
   */
  sugerencias?: readonly string[];
  /** Sugerencias según la aseguradora seleccionada (el formulario filtra con ellas). */
  sugerenciasPorAseguradora?: Readonly<Record<string, readonly string[]>>;
};

const sinAcentos = (s: string) =>
  s.normalize("NFD").replace(/\p{Diacritic}/gu, "").trim().toLowerCase();

/**
 * Sugerencias del campo para la aseguradora elegida (por nombre, sin importar mayúsculas ni
 * acentos). Si el campo no las separa por aseguradora, o esta no está en su catálogo, las generales.
 */
export function sugerenciasDeAseguradora(campo: CampoDef, aseguradora: string | undefined) {
  const porAseguradora = campo.sugerenciasPorAseguradora;
  if (!porAseguradora || !aseguradora) return campo.sugerencias;
  const clave = Object.keys(porAseguradora).find((a) => sinAcentos(a) === sinAcentos(aseguradora));
  return clave ? porAseguradora[clave] : campo.sugerencias;
}

/** Forma canónica de un valor si coincide con una sugerencia del campo; si no, el valor tal cual. */
export function valorSugerido(campo: CampoDef, valor: string): string {
  const buscado = sinAcentos(valor);
  return campo.sugerencias?.find((s) => sinAcentos(s) === buscado) ?? valor;
}

export type SeccionDef = {
  titulo: string;
  campos: CampoDef[];
};

export const normalizarOpcion = (o: string | Opcion): Opcion =>
  typeof o === "string" ? { value: o, label: o } : o;

/**
 * Datos generales, comunes a cualquier ramo.
 * Las opciones de "aseguradora" se inyectan en runtime desde la base de datos.
 */
export const camposGenerales: CampoDef[] = [
  { name: "cliente", label: "Cliente / Contratante", type: "text", required: true, placeholder: "Nombre o razón social", wide: true },
  { name: "rfcCliente", label: "RFC del cliente", type: "text", required: true, placeholder: "12 o 13 caracteres", hint: "Se usa para identificar al cliente si ya existe." },
  { name: "telefono", label: "Teléfono", type: "tel", placeholder: "10 dígitos", hint: "Opcional: si falta, la póliza queda marcada como «Falta contacto» (salvo las colectivas y las de agente)." },
  { name: "email", label: "Correo electrónico", type: "email", placeholder: "Ej. cliente@correo.mx", wide: true, hint: "Opcional: si falta, la póliza queda marcada como «Falta contacto» (salvo las colectivas y las de agente)." },
  { name: "aseguradora", label: "Aseguradora", type: "select", required: true, options: [] },
  { name: "numeroImpreso", label: "Número impreso", type: "text", required: true, placeholder: "Ej. AUT-987654-03", hint: "Tal como aparece en la carátula." },
  { name: "polizaVigor", label: "Póliza vigor", type: "text", required: true, placeholder: "Ej. 987654", hint: "Clave de cobranza; se calcula desde el número impreso.", derivado: true },
  { name: "vigenciaInicio", label: "Inicio de vigencia", type: "date", required: true },
  { name: "vigenciaFin", label: "Fin de vigencia", type: "date", required: true },
  { name: "primaTotal", label: "Prima total", type: "currency", required: true, placeholder: "0.00", hint: "Prima de toda la vigencia; se reparte entre los recibos." },
  { name: "primaNeta", label: "Prima neta", type: "currency", required: true, placeholder: "0.00", hint: "Sin IVA, recargos ni derecho de póliza. Es la base de la comisión." },
  { name: "formaPago", label: "Forma de pago", type: "select", required: true, options: FORMAS_PAGO.map(({ value, label }) => ({ value, label })) },
  { name: "comisionPersonalizadaPct", label: "Comisión personalizada (%)", type: "percent", placeholder: "Opcional", hint: "Solo si la póliza negoció un % distinto a la matriz de comisiones.", sinOcr: true },
  // Se muestra solo con el botón «Póliza de agente»; vacío = la póliza es de la agencia.
  { name: "agente", label: "Nombre del agente", type: "text", placeholder: "Nombre del agente", sinOcr: true },
];

/**
 * Nivel hospitalario de GMM según el catálogo de redes médicas de la promotoría
 * (lib/polizas/redes-medicas.ts). Admite texto libre si la red no está en el catálogo.
 */
const RED_MEDICA: CampoDef = {
  name: "redMedica",
  label: "Red médica / Nivel hospitalario",
  type: "text",
  required: true,
  placeholder: "Ej. Ejecutivo",
  sugerencias: TODAS_LAS_REDES,
  sugerenciasPorAseguradora: REDES_MEDICAS,
  hint: "Según la aseguradora; ej. \"Red Médica: Ejecutivo\" → Ejecutivo.",
};

/**
 * Coberturas de GMM que se contestan con Sí o No. Si los documentos no las mencionan, la póliza no
 * las tiene: se llenan con "No" en lugar de quedar vacías.
 */
export const COBERTURAS_SI_NO_GMM = ["maternidad", "emergenciaExtranjero", "correccionVista"] as const;

// Comunes a GMM Individual y Colectivo.
const COBERTURAS_GMM: CampoDef[] = [
  { name: "maternidad", label: "Cobertura de maternidad", type: "select", options: ["Sí", "No"] },
  { name: "emergenciaExtranjero", label: "Emergencia en el extranjero", type: "select", options: ["Sí", "No"] },
  { name: "correccionVista", label: "Corrección de la vista", type: "select", options: ["Sí", "No"] },
  { name: "otrasCoberturas", label: "Otras coberturas", type: "text", wide: true, placeholder: "Ej. Dental, ayuda por maternidad, reconocimiento de antigüedad" },
];

/**
 * Unidades en que las pólizas de GMM expresan montos
 * (p. ej. "2000 U.M.A.M." = 2000 Unidades de Medida y Actualización mensuales).
 */
const UNIDADES_MONTO: Opcion[] = [
  { value: "MXN", label: "Pesos (MXN)" },
  { value: "UMAM", label: "UMAM" },
  { value: "USD", label: "Dólares (USD)" },
];

// GMM Individual y Colectivo: cada monto es cantidad + unidad, porque suelen venir en UMAM
// (o en dólares) y no solo en pesos.
const CONDICIONES_GMM: CampoDef[] = [
  { name: "sumaAseguradaValor", label: "Suma asegurada", type: "number", required: true, placeholder: "Ej. 2000", hint: "Cantidad en la unidad indicada (2000 si es 2000 UMAM)." },
  { name: "sumaAseguradaUnidad", label: "Unidad de la suma asegurada", type: "select", required: true, options: UNIDADES_MONTO },
  { name: "deducibleValor", label: "Deducible", type: "number", required: true, placeholder: "Ej. 3" },
  { name: "deducibleUnidad", label: "Unidad del deducible", type: "select", required: true, options: UNIDADES_MONTO },
  { name: "coaseguro", label: "Coaseguro", type: "percent", required: true, placeholder: "Ej. 10" },
  { name: "topeCoaseguroValor", label: "Tope de coaseguro", type: "number", placeholder: "Ej. 30" },
  { name: "topeCoaseguroUnidad", label: "Unidad del tope de coaseguro", type: "select", options: UNIDADES_MONTO },
  RED_MEDICA,
];

/**
 * Suma asegurada principal de cada ramo (y el campo de su unidad, si lo tiene). Es la que puede
 * venir como "Sin límite": con la bandera `sumaAseguradaIlimitada` ambos campos quedan vacíos.
 * En Vida la "moneda" es la de toda la póliza, no solo de la suma, así que no se incluye.
 */
export const SUMA_ASEGURADA: Partial<Record<Ramo, { valor: string; unidad?: string }>> = {
  gmm_individual: { valor: "sumaAseguradaValor", unidad: "sumaAseguradaUnidad" },
  gmm_colectivo: { valor: "sumaAseguradaValor", unidad: "sumaAseguradaUnidad" },
  vida_individual: { valor: "sumaAsegurada" },
  vida_grupo: { valor: "sumaAsegurada" },
  rc_profesional: { valor: "sumaAsegurada" },
  otros: { valor: "sumaAsegurada" },
};

/** Nombres de los campos que se vacían cuando la suma asegurada es ilimitada. */
export function camposSumaAsegurada(ramo: Ramo): string[] {
  const suma = SUMA_ASEGURADA[ramo];
  return suma ? [suma.valor, ...(suma.unidad ? [suma.unidad] : [])] : [];
}

export const TEXTO_SUMA_ILIMITADA = "Sin Límite";

export const seccionesPorRamo: Record<Ramo, SeccionDef[]> = {
  autos: [
    {
      titulo: "Vehículo",
      campos: [
        { name: "marca", label: "Marca", type: "text", required: true, placeholder: "Ej. Nissan" },
        { name: "modelo", label: "Modelo / Versión", type: "text", required: true, placeholder: "Ej. Versa Advance" },
        { name: "anio", label: "Año", type: "number", required: true, placeholder: "Ej. 2026" },
        { name: "placas", label: "Placas", type: "text", placeholder: "Ej. ABC-123-D" },
        { name: "serie", label: "Número de serie (VIN)", type: "text", required: true, placeholder: "17 caracteres", wide: true },
      ],
    },
    {
      titulo: "Cobertura",
      campos: [
        { name: "uso", label: "Uso", type: "select", required: true, options: ["Particular", "Comercial", "Servicio público", "Flotilla"] },
        { name: "cobertura", label: "Paquete", type: "select", required: true, options: ["Amplia", "Limitada", "Responsabilidad Civil"] },
        {
          name: "sumaAseguradaDanos",
          label: "Suma asegurada daños materiales",
          type: "currency",
          placeholder: "0.00",
          hint: "En MXN; en la carátula va a la izquierda del porcentaje de deducible.",
        },
        { name: "deducibleDanos", label: "Deducible daños materiales", type: "percent", placeholder: "Ej. 5" },
        { name: "deducibleRobo", label: "Deducible robo total", type: "percent", placeholder: "Ej. 10" },
      ],
    },
  ],
  gmm_individual: [
    {
      titulo: "Condiciones del plan",
      campos: [
        ...CONDICIONES_GMM,
        { name: "tipoPlan", label: "Tipo de plan", type: "select", required: true, options: ["Individual", "Familiar"] },
      ],
    },
    { titulo: "Coberturas adicionales", campos: COBERTURAS_GMM },
  ],
  gmm_colectivo: [
    { titulo: "Condiciones del plan · subgrupo principal", campos: CONDICIONES_GMM },
    { titulo: "Coberturas adicionales", campos: COBERTURAS_GMM },
    {
      titulo: "Subgrupo",
      campos: [
        {
          name: "condicionesSubgrupo",
          label: "Condiciones del Subgrupo / Reglas",
          type: "textarea",
          wide: true,
          placeholder: "Suma asegurada, deducible, coaseguro y coberturas principales de cada subgrupo",
          hint: "Resumen de las reglas del plan; la IA lo llena desde el formato de negociación u orden de emisión.",
        },
      ],
    },
  ],
  vida_individual: [
    {
      titulo: "Plan",
      campos: [
        {
          name: "plan",
          label: "Plan",
          type: "text",
          required: true,
          placeholder: "Ej. PerfectLife",
          sugerencias: [...new Set(Object.values(PLANES_VIDA).flat())],
          sugerenciasPorAseguradora: PLANES_VIDA,
        },
        { name: "sumaAsegurada", label: "Suma asegurada", type: "currency", required: true, placeholder: "0.00" },
        {
          name: "plazo",
          label: "Plazo (años)",
          type: "number",
          placeholder: "Se calcula con la vigencia",
          hint: "Años entre el inicio y el fin de vigencia.",
          derivado: true,
        },
        {
          name: "plazoPago",
          label: "Plazo de pago (años)",
          type: "number",
          placeholder: "Toda la vigencia",
          hint: "Años en que se pagan primas (pago limitado); los recibos se generan solo en esos años. Vacío si se paga toda la vigencia.",
        },
        { name: "moneda", label: "Moneda", type: "select", required: true, options: ["MXN", "USD", "UDIS"] },
        { name: "fumador", label: "Fumador", type: "select", required: true, options: ["No", "Sí"] },
        { name: "coberturasAdicionales", label: "Coberturas adicionales", type: "text", placeholder: "Ej. Invalidez, muerte accidental", wide: true },
      ],
    },
    {
      titulo: "Beneficiario principal",
      campos: [
        { name: "beneficiario", label: "Nombre del beneficiario", type: "text", required: true, placeholder: "Nombre completo" },
        { name: "parentesco", label: "Parentesco", type: "select", required: true, options: ["Cónyuge", "Hijo(a)", "Padre / Madre", "Hermano(a)", "Otro"] },
        { name: "porcentaje", label: "Porcentaje asignado", type: "percent", required: true, placeholder: "Ej. 100" },
      ],
    },
  ],
  vida_grupo: [
    {
      titulo: "Colectivo",
      campos: [
        { name: "numeroAsegurados", label: "Número de asegurados", type: "number", required: true, placeholder: "Ej. 120" },
        { name: "reglaSuma", label: "Regla de suma asegurada", type: "select", required: true, options: ["Uniforme", "Múltiplo de sueldo", "Por categoría"] },
        { name: "sumaAsegurada", label: "Suma asegurada por asegurado", type: "currency", required: true, placeholder: "0.00", hint: "Si varía por asegurado, captura el promedio." },
        { name: "moneda", label: "Moneda", type: "select", required: true, options: ["MXN", "USD", "UDIS"] },
        { name: "coberturasAdicionales", label: "Coberturas adicionales", type: "text", placeholder: "Ej. Invalidez, muerte accidental", wide: true },
      ],
    },
  ],
  danos: [
    {
      titulo: "Empresa",
      campos: [
        { name: "rfc", label: "RFC", type: "text", required: true, placeholder: "12 o 13 caracteres" },
        { name: "giro", label: "Giro / Actividad", type: "text", required: true, placeholder: "Ej. Manufactura de autopartes" },
        { name: "domicilioRiesgo", label: "Domicilio del riesgo", type: "text", required: true, placeholder: "Calle, número, colonia, municipio", wide: true },
        { name: "numeroEmpleados", label: "Número de empleados", type: "number", placeholder: "Ej. 45" },
      ],
    },
    {
      titulo: "Bienes y coberturas",
      campos: [
        { name: "valorEdificio", label: "Valor del edificio", type: "currency", required: true, placeholder: "0.00" },
        { name: "valorContenidos", label: "Valor de contenidos", type: "currency", required: true, placeholder: "0.00" },
        { name: "coberturaPrincipal", label: "Cobertura principal", type: "select", required: true, options: ["Incendio todo riesgo", "Paquete empresarial", "Responsabilidad Civil General", "Transporte de mercancías"] },
        { name: "sumaRC", label: "Suma asegurada RC", type: "currency", placeholder: "0.00" },
      ],
    },
  ],
  rc_profesional: [
    {
      titulo: "Cobertura",
      campos: [
        { name: "profesion", label: "Profesión / Actividad", type: "text", required: true, placeholder: "Ej. Médico cirujano" },
        { name: "cedulaProfesional", label: "Cédula profesional", type: "text", placeholder: "Ej. 1234567" },
        { name: "sumaAsegurada", label: "Suma asegurada", type: "currency", required: true, placeholder: "0.00" },
        { name: "deducible", label: "Deducible", type: "currency", placeholder: "0.00" },
        { name: "coberturaTerritorial", label: "Cobertura territorial", type: "select", options: ["Nacional", "Extranjero", "Mundial"] },
      ],
    },
  ],
  hogar: [
    {
      titulo: "Inmueble",
      campos: [
        { name: "domicilioRiesgo", label: "Domicilio del riesgo", type: "text", required: true, placeholder: "Calle, número, colonia, municipio", wide: true },
        { name: "tipoVivienda", label: "Tipo de vivienda", type: "select", required: true, options: ["Casa", "Departamento", "Casa en condominio"] },
        { name: "usoVivienda", label: "Uso", type: "select", required: true, options: ["Habitada por el propietario", "Rentada a terceros", "Casa de descanso"] },
      ],
    },
    {
      titulo: "Coberturas",
      campos: [
        { name: "valorConstruccion", label: "Valor de la construcción", type: "currency", required: true, placeholder: "0.00" },
        { name: "valorContenidos", label: "Valor de contenidos", type: "currency", required: true, placeholder: "0.00" },
        { name: "sumaRC", label: "Suma asegurada RC familiar", type: "currency", placeholder: "0.00" },
        { name: "deducibleInmueble", label: "Deducible", type: "percent", placeholder: "Ej. 2" },
      ],
    },
  ],
  otros: [
    {
      titulo: "Detalle",
      campos: [
        { name: "descripcionRiesgo", label: "Tipo de seguro / riesgo cubierto", type: "text", required: true, placeholder: "Ej. Seguro de mascotas", wide: true },
        { name: "sumaAsegurada", label: "Suma asegurada", type: "currency", placeholder: "0.00" },
      ],
    },
  ],
};
