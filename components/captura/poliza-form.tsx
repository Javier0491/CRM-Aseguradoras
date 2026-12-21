"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Controller,
  useForm,
  useFieldArray,
  useFormState,
  useWatch,
  type Control,
  type UseFormGetValues,
  type UseFormSetValue,
  type FieldErrors,
  type Resolver,
} from "react-hook-form";
import {
  AlertCircle,
  ArrowRight,
  Briefcase,
  Car,
  CheckCircle2,
  HeartPulse,
  House,
  Loader2,
  Mail,
  RotateCcw,
  Save,
  Scale,
  Trash2,
  UserCheck,
  UserPlus,
  Shapes,
  ShieldCheck,
  Stethoscope,
  Users,
  type LucideIcon,
} from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Separator } from "@/components/ui/separator";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { ArchivoInput } from "@/components/archivos/archivo-input";
import { ActividadesCaptura } from "@/components/captura/actividades-captura";
import type { VincularArchivoResultado } from "@/lib/archivos/actions";
import { ARCHIVOS, TIPOS_ARCHIVO, validarArchivo, type TipoArchivo } from "@/lib/archivos/config";
import { esArchivoIlegible, MENSAJE_ARCHIVO_PERDIDO } from "@/lib/archivos/memoria";
import { etiquetaPolizaVigor, usaFolioInterno, usaPolizaVigorEn } from "@/lib/aseguradoras/poliza-vigor";
import { subirArchivo } from "@/lib/archivos/subir";
import { CAMPOS_FIJOS_ENDOSO } from "@/lib/captura/combinar";
import { buscarContactoPorRfc, type ContactoCliente } from "@/lib/clientes/actions";
import { leerCco, MAX_CCO } from "@/lib/comunicaciones/correo";
import { claveNombre, RFC_GENERICOS } from "@/lib/clientes/reglas";
import { hoyISO } from "@/lib/format";
import { validarActividad, type ActividadCaptura } from "@/lib/tareas/actividades";
import {
  editarPoliza,
  enviarAgradecimientoDeRenovacion,
  enviarEndosoAlCliente,
  guardarPoliza,
} from "@/lib/polizas/actions";
import { registrarEndoso } from "@/lib/polizas/estatus-actions";
import {
  etiquetaEndoso,
  TIPOS_ENDOSO,
  validarEndoso,
  type EndosoValores,
  type ErroresEndoso,
} from "@/lib/polizas/estatus";
import type { GuardarPolizaResultado } from "@/lib/polizas/guardar";
import {
  aseguradoVacio,
  edadAl,
  fechaNacimientoDeRfc,
  PARENTESCOS,
  parentescoLabels,
  SEXOS,
  validarAsegurados,
  type AseguradoValores,
} from "@/lib/polizas/asegurados";
import { extraerPolizaVigor } from "@/lib/polizas/polizaParser";
import {
  admiteVariosTitulares,
  camposGenerales,
  camposSumaAsegurada,
  COBERTURAS_SI_NO_GMM,
  normalizarOpcion,
  primaEsAnual,
  RAMOS,
  RAMOS_CON_CENSO,
  ramoLabels,
  seccionesPorRamo,
  sugerenciasDeAseguradora,
  SUMA_ASEGURADA,
  TEXTO_SUMA_ILIMITADA,
  type CampoDef,
  type Opcion,
  type Ramo,
} from "@/lib/polizas/ramos";
import { normalizarRfc, plazoDerivado, rfcValido, validarPoliza, type Errores, type Valores } from "@/lib/polizas/validacion";
import { cn } from "@/lib/utils";

export type PolizaFormInicial = {
  ramo?: Ramo;
  generales?: Valores;
  /** Campos específicos del ramo inicial. */
  especificos?: Valores;
  asegurados?: AseguradoValores[];
  /** La IA detectó la suma asegurada como "Sin límite". */
  sumaAseguradaIlimitada?: boolean;
  /** Ejecutivo responsable ("" = sin asignar). */
  ejecutivoId?: string;
};

/** Valor del selector para "Sin asignar" (Radix Select no admite un valor vacío). */
const SIN_EJECUTIVO = "__sin_asignar__";

/**
 * Para qué se usa el formulario:
 * - captura: póliza nueva.
 * - renovacion: póliza nueva que renueva `anterior`; conserva su póliza vigor (la cadena).
 * - edicion: corrige una póliza guardada; `bloqueados` son campos que no se pueden cambiar
 *   (el calendario de recibos cuando ya hay recibos cobrados).
 * - endoso: actualiza los datos de una póliza guardada con la póliza endosada (la que lee la IA) y
 *   registra el endoso; el número, la póliza vigor y la vigencia no cambian (van en `bloqueados`).
 */
export type ModoPoliza =
  | { tipo: "captura" }
  | { tipo: "renovacion"; anterior: { id: string; numero: string } }
  | { tipo: "edicion"; polizaId: string; numero: string; bloqueados: readonly string[]; cancelada?: boolean }
  | {
      tipo: "endoso";
      polizaId: string;
      numero: string;
      bloqueados: readonly string[];
      /** Vigencia de la póliza (YYYY-MM-DD): el endoso debe surtir efecto dentro de ella. */
      vigencia: { inicio: string; fin: string };
    };

/** La fecha dada, o el extremo más cercano de la vigencia si cae fuera. */
const fechaDentro = (fecha: string, v: { inicio: string; fin: string }) =>
  fecha < v.inicio ? v.inicio : fecha > v.fin ? v.fin : fecha;

/** Acciones del formulario disponibles para el contenedor (vía `ref`). */
export type PolizaFormHandle = {
  /**
   * Complementa la captura con los datos de un segundo documento (formato de negociación u
   * orden de emisión). Solo llena campos vacíos, salvo "Condiciones del Subgrupo", que se
   * toma siempre del documento porque es su fuente.
   */
  aplicarComplemento: (datos: PolizaFormInicial) => void;
};

const SUBIENDO: Record<TipoArchivo, string> = {
  caratula: "carátula",
  negociacion: "formato de negociación",
  expediente: "expediente",
};

/** Campos del complemento que reemplazan lo capturado en lugar de solo llenar vacíos. */
const CAMPOS_DEL_COMPLEMENTO = new Set(["condicionesSubgrupo"]);
/** Coberturas que la carátula deja en "No" cuando no las menciona: un "Sí" del complemento manda. */
const COBERTURAS_SI_GANA = new Set<string>(COBERTURAS_SI_NO_GMM);

/**
 * Complementa una captura con lo leído de un segundo documento (formato de negociación u orden de
 * emisión de GMM Colectivo): solo llena lo vacío, salvo "Condiciones del Subgrupo", que se toma
 * siempre del documento porque es su fuente. Un RFC genérico cuenta como vacío (la carátula de
 * grupo a veces no trae el de la empresa). Con la suma "Sin límite" sus campos quedan vacíos.
 */
export function combinarComplemento(base: PolizaFormInicial, extra: PolizaFormInicial): PolizaFormInicial {
  const ramo = extra.ramo ?? base.ramo;
  const ilimitada = Boolean(base.sumaAseguradaIlimitada || extra.sumaAseguradaIlimitada);
  const camposSuma = new Set(ramo ? camposSumaAsegurada(ramo) : []);
  const generales = { ...base.generales };
  for (const [nombre, valor] of Object.entries(extra.generales ?? {})) {
    const actual = generales[nombre]?.trim() ?? "";
    const vacio = !actual || (nombre === "rfcCliente" && RFC_GENERICOS.has(normalizarRfc(actual)));
    if (valor && vacio) generales[nombre] = valor;
  }
  // Los datos del ramo anterior no sirven si el documento dice que es otro ramo.
  const especificos = ramo === base.ramo ? { ...base.especificos } : {};
  if (ilimitada) for (const nombre of camposSuma) especificos[nombre] = "";
  for (const [nombre, valor] of Object.entries(extra.especificos ?? {})) {
    if (ilimitada && camposSuma.has(nombre)) continue;
    const reemplaza = CAMPOS_DEL_COMPLEMENTO.has(nombre) || (COBERTURAS_SI_GANA.has(nombre) && valor === "Sí");
    if (valor && (!especificos[nombre]?.trim() || reemplaza)) especificos[nombre] = valor;
  }
  return { ...base, ramo, generales, especificos, sumaAseguradaIlimitada: ilimitada };
}

type Exito = Extract<GuardarPolizaResultado, { ok: true }> & {
  /** Resultado de la subida de cada archivo adjuntado. */
  archivos: Partial<Record<TipoArchivo, VincularArchivoResultado>>;
  /** El correo de agradecimiento de la renovación todavía se está enviando. */
  enviandoAgradecimiento?: boolean;
};

type FormValues = {
  ramo: Ramo;
  generales: Valores;
  // Se conservan los valores de cada ramo para no perder captura al cambiar de producto.
  especificos: Record<Ramo, Valores>;
  asegurados: AseguradoValores[];
  /**
   * Suma asegurada "Sin límite". Aplica solo a los ramos con suma asegurada (SUMA_ASEGURADA):
   * su cantidad y unidad se vacían, se deshabilitan y no se validan.
   */
  sumaIlimitada: boolean;
  /** Expediente de respaldo; se sube a Storage después de guardar la póliza. */
  expediente: File | null;
  /** Ejecutivo responsable ("" = sin asignar). */
  ejecutivoId: string;
  /** Botón «Póliza de agente»: con él se pide el nombre del agente (generales.agente). */
  deAgente: boolean;
};

/** La bandera solo cuenta en ramos que tienen suma asegurada. */
const esSumaIlimitada = (values: Pick<FormValues, "ramo" | "sumaIlimitada">) =>
  values.sumaIlimitada && camposSumaAsegurada(values.ramo).length > 0;

const iconosRamo: Record<Ramo, LucideIcon> = {
  autos: Car,
  gmm_individual: HeartPulse,
  gmm_colectivo: Stethoscope,
  vida_individual: ShieldCheck,
  vida_grupo: Users,
  danos: Briefcase,
  rc_profesional: Scale,
  hogar: House,
  otros: Shapes,
};

// Los datos generales se agrupan en dos bloques; el orden de cada lista es el de pantalla.
const CAMPOS_POLIZA = [
  "aseguradora",
  "formaPago",
  "comisionPersonalizadaPct",
  "numeroImpreso",
  "polizaVigor",
  "vigenciaInicio",
  "vigenciaFin",
  "primaTotal",
  "primaNeta",
];
const NOMBRES_GENERALES = new Set(camposGenerales.map((c) => c.name));

// En Vida la prima de la carátula es anual y se repite cada año de la vigencia.
const PRIMAS_ANUALES: Record<string, Partial<CampoDef>> = {
  primaTotal: {
    label: "Prima total anual",
    hint: "Prima de un año; se repite cada año de la vigencia y se reparte entre los recibos del año.",
  },
  primaNeta: {
    label: "Prima neta anual",
    hint: "En MetLife, la «Prima anual total de coberturas»; en Atlas, el total de «Coberturas y Primas». Sin recargos ni derecho de póliza: es la base de la comisión.",
  },
};

// Todos los campos con "" explícito: `reset()` no vacía un campo cuyo valor nuevo es
// undefined (conserva el anterior), así que "Limpiar" necesita cada clave presente.
const vacios = (campos: CampoDef[]): Valores => Object.fromEntries(campos.map((c) => [c.name, ""]));

function valoresIniciales(inicial?: PolizaFormInicial, ejecutivoPredeterminado = ""): FormValues {
  const especificos = Object.fromEntries(
    RAMOS.map((r) => [r, vacios(seccionesPorRamo[r].flatMap((s) => s.campos))])
  ) as Record<Ramo, Valores>;
  if (inicial?.ramo && inicial.especificos) {
    especificos[inicial.ramo] = { ...especificos[inicial.ramo], ...inicial.especificos };
  }
  if (inicial?.ramo && inicial.sumaAseguradaIlimitada) {
    for (const nombre of camposSumaAsegurada(inicial.ramo)) especificos[inicial.ramo][nombre] = "";
  }
  return {
    ramo: inicial?.ramo ?? "autos",
    generales: { ...vacios(camposGenerales), ...inicial?.generales },
    especificos,
    asegurados: (inicial?.asegurados ?? []).map((a) => ({ ...aseguradoVacio(), ...a })),
    sumaIlimitada: inicial?.sumaAseguradaIlimitada ?? false,
    expediente: null,
    ejecutivoId: inicial?.ejecutivoId ?? ejecutivoPredeterminado,
    deAgente: Boolean(inicial?.generales?.agente?.trim()),
  };
}

/** Lo que se manda a guardar. Sin selector de ejecutivo (quien solo ve su cartera) decide el servidor. */
function datosDelFormulario(values: FormValues, conEjecutivo: boolean) {
  return {
    ramo: values.ramo,
    // Sin el botón de agente la póliza es de la agencia: el nombre no se guarda.
    generales: { ...values.generales, agente: values.deAgente ? (values.generales.agente ?? "") : "" },
    especificos: values.especificos[values.ramo],
    // En los ramos con censo los asegurados no se capturan uno por uno.
    asegurados: RAMOS_CON_CENSO.includes(values.ramo) ? [] : values.asegurados,
    sumaAseguradaIlimitada: esSumaIlimitada(values),
    ...(conEjecutivo && { ejecutivoId: values.ejecutivoId }),
  };
}

/** La póliza tal como la guardaría el formulario prellenado con `inicial` (p. ej. la carga masiva). */
export const datosParaGuardar = (inicial: PolizaFormInicial, ejecutivoId: string | undefined) =>
  datosDelFormulario(valoresIniciales(inicial, ejecutivoId ?? ""), ejecutivoId !== undefined);

/** Ruta del campo dentro del formulario para un error plano de la validación. */
function rutaCampo(nombre: string, ramo: Ramo) {
  // Los errores de asegurados ya vienen con su ruta ("asegurados.2.nombre").
  if (nombre.startsWith("asegurados.")) return nombre as `asegurados.${number}.${keyof AseguradoValores}`;
  return NOMBRES_GENERALES.has(nombre)
    ? (`generales.${nombre}` as const)
    : (`especificos.${ramo}.${nombre}` as const);
}

export function PolizaForm({
  inicial,
  aseguradoras,
  verComisiones,
  ejecutivos,
  ejecutivoPredeterminado = "",
  extrayendo = false,
  leidaConIa = false,
  caratula = null,
  negociacion = null,
  expediente = null,
  onReiniciar,
  onRamoChange,
  onGuardada,
  modo = { tipo: "captura" },
  ref,
}: {
  /**
   * Cuentas a las que se puede asignar la póliza. Sin ella no se muestra el selector (el ejecutivo
   * que solo ve su cartera siempre queda como responsable).
   */
  ejecutivos?: { id: string; nombre: string }[];
  /** Responsable de una póliza nueva: quien la captura, si es del equipo. */
  ejecutivoPredeterminado?: string;
  modo?: ModoPoliza;
  /** Avisa al contenedor el ramo seleccionado (p. ej. para mostrar el segundo documento). */
  onRamoChange?: (ramo: Ramo) => void;
  ref?: React.Ref<PolizaFormHandle>;
  inicial?: PolizaFormInicial;
  /** `usaPolizaVigor: false` (p. ej. Quálitas): no se pide la póliza vigor. */
  aseguradoras: (Opcion & { usaPolizaVigor?: boolean })[];
  /** false para ejecutivos: se oculta el % de comisión personalizado (el servidor lo ignora). */
  verComisiones: boolean;
  /** El OCR está leyendo un documento; el formulario se reemplaza por un skeleton. */
  extrayendo?: boolean;
  /** Los datos los leyó la Captura Inteligente (OCR): se anota en la bitácora de la póliza. */
  leidaConIa?: boolean;
  /**
   * PDF subido en el panel de Captura inteligente. No tiene campo propio: se guarda
   * como carátula de la póliza al pulsar "Guardar".
   */
  caratula?: File | null;
  /** PDF del formato de negociación (GMM Colectivo), del segundo panel. Se guarda igual. */
  negociacion?: File | null;
  /** Expediente ya armado (p. ej. en la carga masiva) si no se elige uno en el formulario. */
  expediente?: File | null;
  /** "Limpiar" o "Capturar otra": el contenedor también debe descartar el documento leído. */
  onReiniciar?: () => void;
  /** La póliza nueva quedó guardada (con sus archivos ya subidos). */
  onGuardada?: (resultado: Extract<GuardarPolizaResultado, { ok: true }>) => void;
}) {
  const [errorGeneral, setErrorGeneral] = React.useState<string | null>(null);
  const [exito, setExito] = React.useState<Exito | null>(null);
  // Si el usuario corrige a mano la póliza vigor, deja de recalcularse desde el número impreso.
  // Lo mismo si llega precargada sin salir del número (p. ej. calculada de la referencia de pago).
  const [vigorManual, setVigorManual] = React.useState(() => {
    const vigor = inicial?.generales?.polizaVigor;
    return Boolean(vigor) && vigor !== extraerPolizaVigor(inicial?.generales?.numeroImpreso ?? "");
  });
  const [subiendo, setSubiendo] = React.useState<TipoArchivo | null>(null);
  // Renovación: al guardar, el cliente recibe "Gracias por continuar con nosotros" (se puede apagar).
  const [agradecer, setAgradecer] = React.useState(true);
  // Copia oculta del agradecimiento, escrita a mano (opcional).
  const [cco, setCco] = React.useState("");
  const ocultas = leerCco(cco);
  const errorCco =
    ocultas.invalidos.length > 0
      ? `Correo inválido en CCO: ${ocultas.invalidos[0]}`
      : ocultas.correos.length > MAX_CCO
        ? `La copia oculta admite como máximo ${MAX_CCO} correos.`
        : null;
  // Actividades de la póliza (cambio de agente, …): quedan como pendientes al guardar.
  const [actividades, setActividades] = React.useState<ActividadCaptura[]>([]);
  const [erroresActividades, setErroresActividades] = React.useState(false);
  const router = useRouter();
  const editando = modo.tipo === "edicion";
  // Endoso: el movimiento que se registra junto con los datos actualizados.
  const [endoso, setEndoso] = React.useState<EndosoValores>(() => ({
    tipo: "",
    fecha: modo.tipo === "endoso" ? fechaDentro(hoyISO(), modo.vigencia) : "",
    numero: "",
    descripcion: "",
    prima: "",
  }));
  const [erroresEndoso, setErroresEndoso] = React.useState<ErroresEndoso>({});

  // La validación es la misma que aplica la Server Action (lib/polizas/validacion.ts).
  const resolver = React.useCallback<Resolver<FormValues>>(
    async (values) => {
      const errores = validarPoliza(
        values.ramo,
        values.generales,
        values.especificos[values.ramo],
        aseguradoras.map((a) => a.value),
        esSumaIlimitada(values)
      );
      if (values.deAgente && !values.generales.agente?.trim()) errores.agente = "Escribe el nombre del agente";
      // En los ramos con censo la lista no se usa, así que no se valida.
      const erroresAsegurados = RAMOS_CON_CENSO.includes(values.ramo)
        ? {}
        : validarAsegurados(values.asegurados, { variosTitulares: admiteVariosTitulares(values.ramo) });
      const errorExpediente = values.expediente
        ? await validarArchivo("expediente", values.expediente)
        : null;
      if (
        Object.keys(errores).length === 0 &&
        Object.keys(erroresAsegurados).length === 0 &&
        !errorExpediente
      ) {
        return { values, errors: {} };
      }

      const errors: Record<string, unknown> & {
        generales: Record<string, unknown>;
        especificos: Record<string, unknown>;
      } = { generales: {}, especificos: {} };
      if (errorExpediente) errors.expediente = { type: "validate", message: errorExpediente };
      const porRamo: Record<string, unknown> = {};
      for (const [nombre, message] of Object.entries(errores)) {
        const destino = NOMBRES_GENERALES.has(nombre) ? errors.generales : porRamo;
        destino[nombre] = { type: "validate", message };
      }
      errors.especificos[values.ramo] = porRamo;
      // "asegurados.2.nombre" → errors.asegurados[2].nombre
      const porAsegurado: Record<string, unknown>[] = [];
      for (const [ruta, message] of Object.entries(erroresAsegurados)) {
        const [, indice, campo] = ruta.split(".");
        if (campo === undefined) continue;
        (porAsegurado[Number(indice)] ??= {})[campo] = { type: "validate", message };
      }
      if (porAsegurado.length > 0) errors.asegurados = porAsegurado;
      if (erroresAsegurados.asegurados) {
        errors.asegurados = Object.assign(porAsegurado, {
          root: { type: "validate", message: erroresAsegurados.asegurados },
        });
      }
      return { values: {}, errors: errors as FieldErrors<FormValues> };
    },
    [aseguradoras]
  );

  const {
    control,
    handleSubmit,
    reset,
    setError,
    setValue,
    getValues,
    clearErrors,
    formState: { errors, isSubmitting, submitCount },
  } = useForm<FormValues>({ defaultValues: valoresIniciales(inicial, ejecutivoPredeterminado), resolver });

  // En una edición la póliza ya está ligada a su cliente; al capturar o renovar se busca por RFC.
  const clienteRegistrado = useClienteRegistrado(
    control,
    getValues,
    setValue,
    modo.tipo !== "edicion" && modo.tipo !== "endoso"
  );

  const ramo = useWatch({ control, name: "ramo" });
  const secciones = seccionesPorRamo[ramo];
  const RamoIcon = iconosRamo[ramo];
  const conCenso = RAMOS_CON_CENSO.includes(ramo);
  const sumaDelRamo = SUMA_ASEGURADA[ramo];
  const sumaIlimitada = useWatch({ control, name: "sumaIlimitada" }) && Boolean(sumaDelRamo);
  const deAgente = useWatch({ control, name: "deAgente" });

  // El plazo de Vida no se captura: son los años entre el inicio y el fin de vigencia.
  const vigenciaInicio = useWatch({ control, name: "generales.vigenciaInicio" }) ?? "";
  const vigenciaFin = useWatch({ control, name: "generales.vigenciaFin" }) ?? "";
  React.useEffect(() => {
    const plazo = plazoDerivado(ramo, { vigenciaInicio, vigenciaFin });
    if (plazo !== null && getValues(`especificos.${ramo}.plazo`) !== plazo) {
      setValue(`especificos.${ramo}.plazo`, plazo, { shouldValidate: submitCount > 0 });
    }
  }, [ramo, vigenciaInicio, vigenciaFin, getValues, setValue, submitCount]);

  function cambiarSumaIlimitada(activa: boolean) {
    setValue("sumaIlimitada", activa, { shouldDirty: true });
    if (activa) {
      // Se vacían la cantidad y su unidad: la póliza no tiene tope.
      for (const nombre of camposSumaAsegurada(ramo)) {
        setValue(`especificos.${ramo}.${nombre}`, "", { shouldDirty: true });
        clearErrors(`especificos.${ramo}.${nombre}`);
      }
    }
    limpiarAvisos();
  }
  const aseguradoraId = useWatch({ control, name: "generales.aseguradora" });
  const aseguradoraElegida = aseguradoras.find((a) => a.value === aseguradoraId);
  const nombreAseguradora = aseguradoraElegida?.label;
  // Su cobranza usa el número de póliza completo (p. ej. Quálitas, o AXA en Autos): el campo no se
  // muestra (el servidor asigna la clave interna que encadena las renovaciones).
  const sinPolizaVigor =
    aseguradoraElegida !== undefined &&
    !usaPolizaVigorEn({ nombre: aseguradoraElegida.label, usaPolizaVigor: aseguradoraElegida.usaPolizaVigor !== false }, ramo);
  // SURA: la clave de cobranza es el "Folio interno" del recibo; se captura, no se calcula.
  const conFolioInterno = usaFolioInterno(aseguradoraElegida?.label);

  React.useEffect(() => {
    onRamoChange?.(ramo);
  }, [ramo, onRamoChange]);

  React.useImperativeHandle(
    ref,
    () => ({
      aplicarComplemento(datos) {
        const opciones = { shouldDirty: true, shouldValidate: submitCount > 0 };
        const actuales = getValues();
        const destino = datos.ramo ?? actuales.ramo;
        const combinado = combinarComplemento(
          {
            ramo: destino,
            generales: actuales.generales,
            especificos: actuales.especificos[destino],
            sumaAseguradaIlimitada: actuales.sumaIlimitada,
          },
          datos
        );
        if (destino !== actuales.ramo) setValue("ramo", destino, opciones);
        if (combinado.sumaAseguradaIlimitada && !actuales.sumaIlimitada && camposSumaAsegurada(destino).length > 0) {
          setValue("sumaIlimitada", true, opciones);
        }
        for (const [nombre, valor] of Object.entries(combinado.generales ?? {})) {
          if (valor !== actuales.generales[nombre]) setValue(`generales.${nombre}`, valor, opciones);
        }
        for (const [nombre, valor] of Object.entries(combinado.especificos ?? {})) {
          if (valor !== actuales.especificos[destino]?.[nombre]) setValue(`especificos.${destino}.${nombre}`, valor, opciones);
        }
        setErrorGeneral(null);
        setExito(null);
      },
    }),
    [getValues, setValue, submitCount]
  );

  const generalesDefs = React.useMemo(
    () =>
      camposGenerales.map((c) => (c.name === "aseguradora" ? { ...c, options: aseguradoras } : c)),
    [aseguradoras]
  );
  const camposPoliza = CAMPOS_POLIZA.filter(
    (n) => (verComisiones || n !== "comisionPersonalizadaPct") && !(sinPolizaVigor && n === "polizaVigor")
  ).map((n) => {
    const campo = generalesDefs.find((c) => c.name === n)!;
    return primaEsAnual(ramo) ? { ...campo, ...PRIMAS_ANUALES[n] } : campo;
  });
  const campoAgente = generalesDefs.find((c) => c.name === "agente")!;
  const camposContratante = generalesDefs.filter((c) => !CAMPOS_POLIZA.includes(c.name) && c.name !== "agente");

  function limpiarAvisos() {
    setErrorGeneral(null);
    setExito(null);
  }

  function actualizarVigor(numeroImpreso: string) {
    setValue("generales.polizaVigor", extraerPolizaVigor(numeroImpreso), {
      shouldValidate: submitCount > 0,
    });
  }

  function reiniciar() {
    // En una renovación se vuelve a los datos de la vigencia anterior, no a un formulario vacío.
    reset(valoresIniciales(modo.tipo === "renovacion" ? inicial : undefined, ejecutivoPredeterminado));
    setVigorManual(false);
    setActividades([]);
    setErroresActividades(false);
    limpiarAvisos();
    onReiniciar?.();
  }

  const onSubmit = handleSubmit(async (values) => {
    limpiarAvisos();
    if ((modo.tipo === "renovacion" || modo.tipo === "endoso") && agradecer && errorCco) {
      setErrorGeneral(`${errorCco}. Corrígelo o apaga el aviso al cliente para guardar.`);
      return;
    }
    if (modo.tipo === "endoso") {
      const e = validarEndoso(endoso, modo.vigencia);
      setErroresEndoso(e);
      if (Object.keys(e).length > 0) {
        setErrorGeneral("Completa los datos del endoso.");
        return;
      }
    }
    try {
      await enviar(values);
    } catch (e) {
      // Sin esto, un error del navegador (p. ej. un archivo que ya no se puede leer) solo se ve en
      // la consola y el formulario se queda sin respuesta.
      console.error("[PolizaForm]", e);
      setErrorGeneral(
        esArchivoIlegible(e)
          ? `Uno de los documentos ${MENSAJE_ARCHIVO_PERDIDO}`
          : "Ocurrió un error inesperado al guardar. Revisa si la póliza aparece en Pólizas antes de volver a intentarlo."
      );
    }
  });

  async function enviar(values: FormValues) {
    for (const [tipo, archivo] of [["caratula", caratula], ["negociacion", negociacion]] as const) {
      const error = archivo ? await validarArchivo(tipo, archivo) : null;
      if (error) {
        setErrorGeneral(`${ARCHIVOS[tipo].etiqueta}: ${error}`);
        return;
      }
    }

    const datos = datosDelFormulario(values, Boolean(ejecutivos));

    if (modo.tipo === "endoso") {
      await guardarEndoso(modo, datos, values);
      return;
    }

    if (modo.tipo === "edicion") {
      const editada = await editarPoliza(modo.polizaId, datos);
      if (editada.ok) {
        toast.success(`Póliza ${modo.numero} actualizada`);
        router.push(`/polizas/${modo.polizaId}`);
        router.refresh();
        return;
      }
      setErrorGeneral(editada.error ?? null);
      for (const [nombre, message] of Object.entries(editada.errores ?? ({} as Errores))) {
        setError(rutaCampo(nombre, values.ramo), { type: "server", message });
      }
      return;
    }

    if (actividades.some((a) => validarActividad(a))) {
      setErroresActividades(true);
      setErrorGeneral("Completa o quita las actividades de la póliza marcadas.");
      return;
    }
    const res = await guardarPoliza({
      ...datos,
      actividades,
      ...(modo.tipo === "renovacion" && { renuevaA: modo.anterior.id }),
      ...(leidaConIa && { origen: "ocr" }),
    });
    if (res.ok) {
      // La póliza ya existe: si un archivo falla no se revierte, se puede subir desde su detalle.
      const archivos: Exito["archivos"] = {};
      const porTipo: Record<TipoArchivo, File | null> = {
        caratula,
        negociacion,
        expediente: values.expediente ?? expediente,
      };
      for (const tipo of TIPOS_ARCHIVO) {
        const archivo = porTipo[tipo];
        if (!archivo) continue;
        setSubiendo(tipo);
        archivos[tipo] = await subirArchivo(res.poliza.id, tipo, archivo);
      }
      setSubiendo(null);
      onGuardada?.(res);
      // Renovación: el agradecimiento sale ya con la carátula y el expediente que se acaban de subir.
      if (modo.tipo === "renovacion" && agradecer) {
        setExito({ ...res, archivos, enviandoAgradecimiento: true });
        const agradecimiento = await enviarAgradecimientoDeRenovacion(res.poliza.id, ocultas.correos.join(", "));
        setExito({ ...res, archivos, agradecimiento });
      } else {
        setExito({ ...res, archivos });
      }
      return;
    }
    setErrorGeneral(res.error ?? null);
    for (const [nombre, message] of Object.entries(res.errores ?? ({} as Errores))) {
      setError(rutaCampo(nombre, values.ramo), { type: "server", message });
    }
  }

  /**
   * Endoso: actualiza los datos de la póliza, registra el endoso, reemplaza sus documentos y, si se
   * pidió, le avisa al cliente con la póliza ya actualizada. Termina en el detalle de la póliza.
   */
  async function guardarEndoso(
    m: Extract<ModoPoliza, { tipo: "endoso" }>,
    datos: ReturnType<typeof datosDelFormulario>,
    values: FormValues
  ) {
    const editada = await editarPoliza(m.polizaId, datos);
    if (!editada.ok) {
      setErrorGeneral(editada.error ?? null);
      for (const [nombre, message] of Object.entries(editada.errores ?? ({} as Errores))) {
        setError(rutaCampo(nombre, values.ramo), { type: "server", message });
      }
      return;
    }
    const registrado = await registrarEndoso(m.polizaId, endoso);
    if (!registrado.ok) {
      setErroresEndoso(registrado.errores ?? {});
      setErrorGeneral(
        `Los datos de la póliza se guardaron, pero el endoso no: ${registrado.error ?? "revisa sus datos"}. Corrígelo y vuelve a guardar.`
      );
      return;
    }
    // Los documentos nuevos reemplazan a los anteriores de la póliza.
    const porTipo: Record<TipoArchivo, File | null> = {
      caratula,
      negociacion,
      expediente: values.expediente ?? expediente,
    };
    const fallidos: string[] = [];
    for (const tipo of TIPOS_ARCHIVO) {
      const archivo = porTipo[tipo];
      if (!archivo) continue;
      setSubiendo(tipo);
      const r = await subirArchivo(m.polizaId, tipo, archivo);
      if (!r.ok) fallidos.push(`${ARCHIVOS[tipo].etiqueta}: ${r.error}`);
    }
    setSubiendo(null);
    toast.success(`Endoso de la póliza ${m.numero} guardado`, {
      description: caratula && fallidos.length === 0 ? "Datos y carátula actualizados." : "Datos actualizados.",
    });
    if (fallidos.length > 0) {
      toast.error("No se subieron algunos documentos; súbelos desde la póliza.", { description: fallidos.join(" · ") });
    }
    // El aviso sale con la carátula recién subida: si no se pudo subir, no se manda la anterior.
    if (agradecer && fallidos.length === 0) {
      const aviso = await enviarEndosoAlCliente(m.polizaId, registrado.id, ocultas.correos.join(", "));
      if (aviso.enviado) toast.success(`Se le avisó del endoso a ${aviso.email}.`);
      else toast.error(`No se envió el aviso al cliente: ${aviso.motivo} Puedes enviarlo desde la póliza.`);
    } else if (agradecer) {
      toast.warning("No se envió el aviso al cliente porque faltó subir un documento. Envíalo desde la póliza.");
    }
    router.push(`/polizas/${m.polizaId}`);
    router.refresh();
  }

  const bloqueado = isSubmitting || extrayendo;
  const totalErrores =
    Object.keys(errors.generales ?? {}).length +
    Object.keys(errors.especificos?.[ramo] ?? {}).length +
    (Array.isArray(errors.asegurados)
      ? errors.asegurados.reduce((n, e) => n + (e ? Object.keys(e).length : 0), 0)
      : 0) +
    (errors.expediente ? 1 : 0);

  function renderGeneral(campo: CampoDef) {
    const esImpreso = campo.name === "numeroImpreso";
    const esVigor = campo.name === "polizaVigor";
    const bloqueadoPorModo =
      ((modo.tipo === "edicion" || modo.tipo === "endoso") && modo.bloqueados.includes(campo.name)) ||
      (modo.tipo === "renovacion" && esImpreso);
    const ayudaModo = !bloqueadoPorModo
      ? undefined
      : modo.tipo === "endoso"
        ? CAMPOS_FIJOS_ENDOSO.includes(campo.name)
          ? "En un endoso se conservan el número de póliza y la vigencia."
          : "Tiene recibos cobrados: la forma de pago y la prima total quedan fijas."
      : modo.tipo === "renovacion"
        ? "Se conserva el número original; en la renovación cambia la póliza vigor."
        : modo.tipo === "edicion" && modo.cancelada
          ? "La póliza está cancelada: reactívala para cambiarlo."
          : "Tiene recibos cobrados: para cambiarlo, revierte primero su conciliación.";

    return (
      <Controller
        key={campo.name}
        name={`generales.${campo.name}`}
        control={control}
        render={({ field, fieldState }) => (
          <Campo
            campo={esVigor && conFolioInterno ? { ...campo, ...CAMPO_FOLIO_INTERNO } : campo}
            valor={field.value ?? ""}
            error={fieldState.error?.message}
            disabled={bloqueado || bloqueadoPorModo}
            inputRef={field.ref}
            onBlur={field.onBlur}
            destacado={esVigor}
            ayuda={
              ayudaModo ??
              (campo.name === "rfcCliente" && clienteRegistrado ? (
                <AvisoClienteRegistrado {...clienteRegistrado} />
              ) : undefined) ??
              (esVigor && vigorManual && !conFolioInterno ? (
                <button
                  type="button"
                  onClick={() => {
                    setVigorManual(false);
                    actualizarVigor(getValues("generales.numeroImpreso") ?? "");
                  }}
                  className="inline-flex items-center gap-1 text-primary hover:underline"
                >
                  <RotateCcw className="size-3" /> Recalcular desde el número impreso
                </button>
              ) : undefined)
            }
            onChange={(v) => {
              field.onChange(v);
              limpiarAvisos();
              // En una renovación la póliza vigor es la de la cadena: no se recalcula.
              if (esImpreso && !vigorManual && !conFolioInterno && modo.tipo !== "renovacion") actualizarVigor(v);
              if (esVigor) setVigorManual(true);
            }}
          />
        )}
      />
    );
  }

  return (
    <Card className="gap-0 py-0">
      <form onSubmit={onSubmit} noValidate>
        <CardHeader className="border-b px-6 py-5 [.border-b]:pb-5">
          <CardTitle className="text-base">
            {modo.tipo === "edicion"
              ? `Editar póliza ${modo.numero}`
              : modo.tipo === "endoso"
                ? `Endoso de la póliza ${modo.numero}`
              : modo.tipo === "renovacion"
                ? `Renovación de la póliza ${modo.anterior.numero}`
                : "Nueva póliza"}
          </CardTitle>
          <CardDescription>
            {modo.tipo === "edicion"
              ? modo.cancelada
                ? "La póliza está cancelada: la vigencia, la forma de pago y la prima total quedan fijas."
                : modo.bloqueados.length > 0
                ? "La póliza ya tiene recibos cobrados: la vigencia, la forma de pago y la prima total quedan fijas."
                : "Si cambias la vigencia, la forma de pago o la prima total, sus recibos se vuelven a generar."
              : modo.tipo === "endoso"
                ? "Datos actuales de la póliza precargados. Sube la póliza endosada para que la IA los actualice; el número y la vigencia no cambian."
              : modo.tipo === "renovacion"
                ? "Datos de la vigencia anterior precargados. Sube la carátula nueva o captura la póliza vigor y las primas."
                : "Revisa los datos extraídos antes de guardar; todos los campos son editables."}
          </CardDescription>
        </CardHeader>

        {extrayendo ? (
          <CardContent className="px-6 py-6">
            <ExtrayendoSkeleton />
          </CardContent>
        ) : (
          <fieldset disabled={isSubmitting} className="contents">
            <CardContent className="space-y-8 px-6 py-6">
              <div className="grid gap-4 rounded-lg border bg-background/60 p-4 sm:grid-cols-[1fr_auto] sm:items-end">
                <div className="space-y-2">
                  <Label htmlFor="ramo">Ramo / Producto</Label>
                  <Controller
                    name="ramo"
                    control={control}
                    render={({ field }) => (
                      <Select
                        value={field.value}
                        onValueChange={(v) => {
                          field.onChange(v);
                          clearErrors();
                          limpiarAvisos();
                        }}
                        disabled={bloqueado}
                      >
                        <SelectTrigger id="ramo" className="w-full bg-card sm:max-w-xs">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {RAMOS.map((r) => {
                            const Icon = iconosRamo[r];
                            return (
                              <SelectItem key={r} value={r}>
                                <Icon /> {ramoLabels[r]}
                              </SelectItem>
                            );
                          })}
                        </SelectContent>
                      </Select>
                    )}
                  />
                </div>
                <div className="flex items-center gap-2 text-xs text-muted-foreground">
                  <div className="flex size-8 items-center justify-center rounded-md border bg-card text-primary">
                    <RamoIcon className="size-4" />
                  </div>
                  {secciones.reduce((n, s) => n + s.campos.length, 0)} campos específicos de{" "}
                  {ramoLabels[ramo]}
                </div>
              </div>

              <FormSection titulo="Póliza">
                {camposPoliza.map(renderGeneral)}
                {ejecutivos && (
                  <Controller
                    name="ejecutivoId"
                    control={control}
                    render={({ field }) => (
                      <div className="space-y-2">
                        <Label htmlFor="campo-ejecutivo" className="text-xs">
                          Ejecutivo responsable
                        </Label>
                        <Select
                          value={field.value || SIN_EJECUTIVO}
                          onValueChange={(v) => {
                            field.onChange(v === SIN_EJECUTIVO ? "" : v);
                            limpiarAvisos();
                          }}
                          disabled={bloqueado}
                        >
                          <SelectTrigger id="campo-ejecutivo" ref={field.ref} className="w-full">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value={SIN_EJECUTIVO}>Sin asignar</SelectItem>
                            {/* El responsable actual se conserva aunque su cuenta ya no esté activa. */}
                            {field.value && !ejecutivos.some((e) => e.id === field.value) && (
                              <SelectItem value={field.value}>Cuenta desactivada</SelectItem>
                            )}
                            {ejecutivos.map((e) => (
                              <SelectItem key={e.id} value={e.id}>
                                {e.nombre}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                        <p className="text-xs text-muted-foreground">Cartera a la que pertenece la póliza.</p>
                      </div>
                    )}
                  />
                )}
                <Controller
                  name="deAgente"
                  control={control}
                  render={({ field }) => (
                    <div className="space-y-2">
                      <Label htmlFor="poliza-de-agente" className="text-xs">
                        Póliza de agente
                      </Label>
                      <div className="flex h-9 items-center gap-2">
                        <Switch
                          id="poliza-de-agente"
                          ref={field.ref}
                          checked={field.value}
                          onCheckedChange={(v) => {
                            field.onChange(v);
                            if (!v) clearErrors("generales.agente");
                            limpiarAvisos();
                          }}
                          disabled={bloqueado}
                        />
                        <span className="text-sm text-muted-foreground">{field.value ? "Sí, es de agente" : "No"}</span>
                      </div>
                      <p className="text-xs text-muted-foreground">Actívalo si la póliza la trae un agente.</p>
                    </div>
                  )}
                />
                {deAgente && renderGeneral({ ...campoAgente, required: true })}
              </FormSection>

              <FormSection titulo="Contratante">{camposContratante.map(renderGeneral)}</FormSection>

              {conCenso ? (
                <p className="rounded-lg border border-dashed px-4 py-3 text-xs text-muted-foreground">
                  En {ramoLabels[ramo]} los asegurados se manejan con un censo poblacional externo; las
                  reglas de cada subgrupo se capturan en &quot;Condiciones del Subgrupo&quot;.
                </p>
              ) : (
                <AseguradosFieldArray
                  control={control}
                  setValue={setValue}
                  validar={submitCount > 0}
                  disabled={bloqueado}
                  onCambio={limpiarAvisos}
                />
              )}

              {secciones.map((seccion) => (
                <FormSection
                  key={`${ramo}-${seccion.titulo}`}
                  titulo={seccion.titulo}
                  badge={ramoLabels[ramo]}
                >
                  {seccion.campos.map((campo) => {
                    const esSuma = campo.name === sumaDelRamo?.valor;
                    // Cantidad y unidad de una suma "Sin límite": deshabilitadas y sin requerir.
                    const bloqueadoPorSuma = sumaIlimitada && (esSuma || campo.name === sumaDelRamo?.unidad);
                    return (
                      <Controller
                        key={`${ramo}-${campo.name}`}
                        name={`especificos.${ramo}.${campo.name}`}
                        control={control}
                        render={({ field, fieldState }) => (
                          <Campo
                            campo={
                              bloqueadoPorSuma
                                ? { ...campo, required: false, placeholder: TEXTO_SUMA_ILIMITADA, hint: undefined }
                                : campo
                            }
                            accesorio={
                              esSuma ? (
                                <span className="flex items-center gap-2">
                                  <Switch
                                    id="suma-ilimitada"
                                    checked={sumaIlimitada}
                                    onCheckedChange={cambiarSumaIlimitada}
                                    disabled={bloqueado}
                                  />
                                  <Label htmlFor="suma-ilimitada" className="text-xs font-normal">
                                    Suma Ilimitada
                                  </Label>
                                </span>
                              ) : undefined
                            }
                            // Las redes médicas y los planes de Vida se sugieren según la aseguradora elegida.
                            sugerencias={sugerenciasDeAseguradora(campo, nombreAseguradora)}
                            valor={field.value ?? ""}
                            error={fieldState.error?.message}
                            disabled={
                              bloqueado ||
                              bloqueadoPorSuma ||
                              campo.derivado ||
                              ((modo.tipo === "edicion" || modo.tipo === "endoso") && modo.bloqueados.includes(campo.name))
                            }
                            inputRef={field.ref}
                            onBlur={field.onBlur}
                            onChange={(v) => {
                              field.onChange(v);
                              limpiarAvisos();
                            }}
                          />
                        )}
                      />
                    );
                  })}
                </FormSection>
              ))}

              {!editando && (
                <FormSection titulo="Documentos">
                  <Controller
                    name="expediente"
                    control={control}
                    render={({ field, fieldState }) => (
                      <div className="space-y-2 sm:col-span-2">
                        <Label htmlFor="campo-expediente" className="text-xs">
                          {ARCHIVOS.expediente.etiqueta}
                        </Label>
                        <ArchivoInput
                          tipo="expediente"
                          id="campo-expediente"
                          value={field.value}
                          onChange={(archivo) => {
                            field.onChange(archivo);
                            limpiarAvisos();
                          }}
                          onBlur={field.onBlur}
                          disabled={bloqueado}
                          invalid={fieldState.invalid}
                          describedBy="campo-expediente-hint"
                        />
                        <p
                          id="campo-expediente-hint"
                          className={cn("text-xs", fieldState.error ? "text-destructive" : "text-muted-foreground")}
                        >
                          {fieldState.error?.message ??
                            "Opcional. Solo se guarda como respaldo; no se analiza con IA."}
                        </p>
                      </div>
                    )}
                  />
                </FormSection>
              )}

              {modo.tipo === "endoso" && (
                <SeccionEndoso
                  valores={endoso}
                  errores={erroresEndoso}
                  disabled={bloqueado}
                  onChange={(v) => {
                    setEndoso(v);
                    limpiarAvisos();
                  }}
                />
              )}

              {!editando && modo.tipo !== "endoso" && (
                <ActividadesCaptura
                  actividades={actividades}
                  onChange={(lista) => {
                    setActividades(lista);
                    limpiarAvisos();
                  }}
                  disabled={bloqueado || exito !== null}
                  mostrarErrores={erroresActividades}
                />
              )}
            </CardContent>
          </fieldset>
        )}

        {exito && (
          <div className="mx-6 mb-6 flex flex-wrap items-center gap-3 rounded-lg border border-success/30 bg-success/10 px-4 py-3 text-sm">
            <CheckCircle2 className="size-5 shrink-0 text-success" />
            <div className="min-w-0 flex-1">
              <p className="font-medium text-success">
                Póliza {exito.poliza.numero} guardada con {exito.recibos}{" "}
                {exito.recibos === 1 ? "recibo pendiente" : "recibos pendientes"}.
              </p>
              <p className="text-xs text-muted-foreground">
                {exito.cliente.nuevo ? "Cliente nuevo registrado" : "Asignada al cliente existente"}:{" "}
                {exito.cliente.nombre}
              </p>
              {exito.actividades > 0 && (
                <p className="text-xs font-medium text-destructive">
                  {exito.actividades === 1
                    ? "1 actividad pendiente: se te recordará hasta que la finalices."
                    : `${exito.actividades} actividades pendientes: se te recordarán hasta que las finalices.`}
                </p>
              )}
              {exito.enviandoAgradecimiento && (
                <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                  <Loader2 className="size-3.5 shrink-0 animate-spin" /> Enviando el agradecimiento con sus documentos…
                </p>
              )}
              {exito.agradecimiento &&
                (exito.agradecimiento.enviado ? (
                  <p className="flex items-center gap-1.5 text-xs text-muted-foreground wrap-anywhere">
                    <Mail className="size-3.5 shrink-0 text-success" />
                    Se le envió el agradecimiento por renovar a {exito.agradecimiento.email}.
                  </p>
                ) : (
                  <p className="mt-1 flex items-center gap-1.5 text-xs text-warning">
                    <AlertCircle className="size-3.5 shrink-0" />
                    No se envió el agradecimiento: {exito.agradecimiento.motivo}
                  </p>
                ))}
              {TIPOS_ARCHIVO.map((tipo) => {
                const r = exito.archivos[tipo];
                if (!r) return null;
                return r.ok ? (
                  <p key={tipo} className="text-xs text-muted-foreground">
                    {ARCHIVOS[tipo].etiqueta} adjunto: {r.archivo.nombre}
                  </p>
                ) : (
                  <p key={tipo} className="mt-1 flex items-center gap-1.5 text-xs text-warning">
                    <AlertCircle className="size-3.5 shrink-0" />
                    {ARCHIVOS[tipo].etiqueta}: no se adjuntó ({r.error}). Puedes subirlo desde el
                    detalle de la póliza.
                  </p>
                );
              })}
            </div>
            <Button asChild size="sm" variant="outline">
              <Link href={`/polizas/${exito.poliza.id}`}>
                Ver póliza <ArrowRight />
              </Link>
            </Button>
            <Button type="button" size="sm" onClick={reiniciar}>
              Capturar otra
            </Button>
          </div>
        )}

        {(modo.tipo === "renovacion" || modo.tipo === "endoso") && !exito && (
          <div className="mx-6 mb-6 flex items-start justify-between gap-4 rounded-lg border bg-background/60 px-4 py-3">
            <div className="space-y-0.5">
              <Label htmlFor="agradecer-renovacion" className="flex items-center gap-2">
                <Mail className="size-4 text-primary" />{" "}
                {modo.tipo === "endoso"
                  ? "Avisar al cliente de los cambios"
                  : "Enviar al cliente el agradecimiento por renovar"}
              </Label>
              <p className="text-xs text-muted-foreground">
                {modo.tipo === "endoso"
                  ? "Al guardar, le llega a su correo registrado «Se realizaron los cambios a tu póliza» con el detalle del endoso y, adjuntos, la carátula y el expediente actualizados."
                  : "Al guardar, le llega a su correo registrado «¡Gracias por continuar con nosotros!» con la vigencia nueva y, adjuntos, la carátula y el expediente (ZIP) que subas aquí."}
              </p>
            </div>
            <Switch
              id="agradecer-renovacion"
              checked={agradecer}
              onCheckedChange={setAgradecer}
              disabled={bloqueado}
              className="mt-0.5"
            />
          </div>
        )}
        {(modo.tipo === "renovacion" || modo.tipo === "endoso") && !exito && agradecer && (
          <div className="mx-6 -mt-3 mb-6 space-y-1.5 rounded-lg border bg-background/60 px-4 py-3">
            <Label htmlFor="agradecer-cco" className="text-xs">
              CCO (copia oculta, opcional)
            </Label>
            <Input
              id="agradecer-cco"
              type="text"
              inputMode="email"
              autoComplete="off"
              value={cco}
              onChange={(e) => setCco(e.target.value)}
              disabled={bloqueado}
              maxLength={1000}
              placeholder="Ej. correo@ejemplo.com, otro@ejemplo.com"
              aria-invalid={errorCco ? true : undefined}
              aria-describedby="agradecer-cco-ayuda"
            />
            <p id="agradecer-cco-ayuda" className={errorCco ? "text-xs text-destructive" : "text-xs text-muted-foreground"}>
              {errorCco ?? "Reciben una copia del correo sin que el cliente lo vea. Separa varios con comas."}
            </p>
          </div>
        )}

        <CardFooter className="flex flex-wrap items-center gap-3 border-t px-6 py-4 [.border-t]:pt-4">
          <div className="mr-auto text-sm" aria-live="polite">
            {errorGeneral && (
              <span className="flex items-center gap-1.5 text-destructive">
                <AlertCircle className="size-4" /> {errorGeneral}
              </span>
            )}
            {!errorGeneral && totalErrores > 0 && (
              <span className="text-destructive">
                Revisa {totalErrores} {totalErrores === 1 ? "campo marcado" : "campos marcados"}.
              </span>
            )}
          </div>
          {modo.tipo === "edicion" || modo.tipo === "endoso" ? (
            <Button type="button" variant="ghost" asChild>
              <Link href={`/polizas/${modo.polizaId}`}>Cancelar</Link>
            </Button>
          ) : (
            <Button type="button" variant="ghost" onClick={reiniciar} disabled={bloqueado}>
              <RotateCcw /> Limpiar
            </Button>
          )}
          <Button type="submit" disabled={bloqueado || exito !== null}>
            {isSubmitting ? <Loader2 className="animate-spin" /> : <Save />}
            {subiendo
              ? `Subiendo ${SUBIENDO[subiendo]}…`
              : isSubmitting
                ? "Guardando…"
                : editando
                  ? "Guardar cambios"
                  : modo.tipo === "endoso"
                    ? "Guardar endoso"
                  : modo.tipo === "renovacion"
                    ? "Guardar renovación"
                    : "Guardar póliza"}
          </Button>
        </CardFooter>
      </form>
    </Card>
  );
}

function FormSection({
  titulo,
  badge,
  children,
}: {
  titulo: string;
  badge?: string;
  children: React.ReactNode;
}) {
  return (
    <section className="space-y-4">
      <div className="flex items-center gap-3">
        <h3 className="text-xs font-semibold tracking-wider text-muted-foreground uppercase">
          {titulo}
        </h3>
        {badge && (
          <span className="rounded border border-primary/30 px-1.5 py-0.5 text-[10px] font-medium text-primary">
            {badge}
          </span>
        )}
        <Separator className="flex-1" />
      </div>
      <div className="grid gap-x-4 gap-y-5 sm:grid-cols-2">{children}</div>
    </section>
  );
}

function ExtrayendoSkeleton() {
  return (
    <div className="space-y-6" aria-live="polite" aria-busy="true">
      <p className="flex items-center gap-2 text-sm font-medium text-primary">
        <Loader2 className="size-4 animate-spin" />
        Extrayendo datos con IA...
      </p>
      <div className="grid gap-x-4 gap-y-5 sm:grid-cols-2">
        {Array.from({ length: 12 }).map((_, i) => (
          <div key={i} className="space-y-2">
            <Skeleton className="h-3.5 w-24" />
            <Skeleton className="h-9 w-full" />
          </div>
        ))}
      </div>
    </div>
  );
}

const tipoInput: Partial<Record<CampoDef["type"], string>> = {
  date: "date",
  email: "email",
  tel: "tel",
};

const CAMPOS_CLAVE = new Set(["numeroImpreso", "polizaVigor"]);

/** La póliza vigor de SURA es el folio interno de su recibo. */
const CAMPO_FOLIO_INTERNO = {
  label: etiquetaPolizaVigor("SURA"),
  placeholder: "Ej. 1868609",
  hint: "Clave de cobranza de SURA; viene en la información del recibo.",
};

type ClienteHallado = { clave: string; cliente: ContactoCliente; completados: ("teléfono" | "correo")[] };

/**
 * Cliente con más de una póliza: si el RFC capturado (o el RFC genérico + nombre) ya es de un
 * cliente registrado, toma de su expediente el teléfono y el correo que falten en el formulario.
 * Nunca pisa lo que ya está escrito o lo que leyó la IA; lo que llenó solo sí se cambia (o se
 * borra) si el RFC se corrige. Al guardar, la póliza se liga a ese cliente con el mismo criterio
 * (lib/polizas/guardar.ts).
 */
function useClienteRegistrado(
  control: Control<FormValues>,
  getValues: UseFormGetValues<FormValues>,
  setValue: UseFormSetValue<FormValues>,
  activo: boolean
): ClienteHallado | null {
  const rfc = normalizarRfc(useWatch({ control, name: "generales.rfcCliente" }) ?? "");
  const nombre = useWatch({ control, name: "generales.cliente" }) ?? "";
  // Qué identifica al cliente: el nombre solo cuenta con un RFC genérico.
  const clave = !activo || !rfcValido(rfc) ? null : RFC_GENERICOS.has(rfc) ? `${rfc}|${claveNombre(nombre)}` : rfc;
  const [hallado, setHallado] = React.useState<ClienteHallado | null>(null);
  // Lo último que se tomó del expediente, por campo.
  const autollenado = React.useRef<Partial<Record<"telefono" | "email", string>>>({});

  React.useEffect(() => {
    if (!clave) return;
    let vigente = true;
    // Espera a que se termine de escribir el RFC.
    const espera = setTimeout(async () => {
      const g = getValues("generales");
      const cliente = await buscarContactoPorRfc(g.rfcCliente ?? "", g.cliente ?? "").catch(() => null);
      if (!vigente) return;
      const actuales = getValues("generales");
      const completados: ClienteHallado["completados"] = [];
      for (const [campo, etiqueta] of [["telefono", "teléfono"], ["email", "correo"]] as const) {
        const actual = actuales[campo]?.trim() ?? "";
        // Solo se toca un campo vacío o con lo que se llenó solo para otro RFC.
        if (actual && actual !== autollenado.current[campo]) continue;
        const nuevo = cliente?.[campo] ?? "";
        if (actual !== nuevo) setValue(`generales.${campo}`, nuevo, { shouldDirty: true });
        autollenado.current[campo] = nuevo || undefined;
        if (nuevo) completados.push(etiqueta);
      }
      setHallado(cliente && { clave, cliente, completados });
    }, 400);
    return () => {
      vigente = false;
      clearTimeout(espera);
    };
  }, [clave, getValues, setValue]);

  return hallado && hallado.clave === clave ? hallado : null;
}

function AvisoClienteRegistrado({ cliente, completados }: ClienteHallado) {
  const sinContacto = !cliente.telefono && !cliente.email;
  return (
    <span className="flex items-start gap-1.5 text-success">
      <UserCheck className="mt-px size-3.5 shrink-0" />
      <span>
        Cliente ya registrado: <span className="font-medium">{cliente.nombre}</span>
        {cliente.polizas > 0 && ` (${cliente.polizas} ${cliente.polizas === 1 ? "póliza" : "pólizas"})`}.{" "}
        {completados.length > 0
          ? `Se ${completados.length === 1 ? "tomó su" : "tomaron su"} ${completados.join(" y ")} de su expediente.`
          : sinContacto
            ? "Su expediente no tiene teléfono ni correo."
            : "La póliza se agregará a su expediente."}
      </span>
    </span>
  );
}

function Campo({
  campo,
  valor,
  error,
  disabled,
  destacado,
  ayuda,
  sugerencias = campo.sugerencias,
  accesorio,
  inputRef,
  onBlur,
  onChange,
}: {
  campo: CampoDef;
  /** Control extra alineado a la derecha de la etiqueta (p. ej. el switch "Suma Ilimitada"). */
  accesorio?: React.ReactNode;
  /** Reemplaza a `campo.sugerencias` (p. ej. filtradas por aseguradora). */
  sugerencias?: readonly string[];
  valor: string;
  error?: string;
  disabled?: boolean;
  /** Resalta el campo con el acento corporativo. */
  destacado?: boolean;
  /** Reemplaza al `hint` del campo. */
  ayuda?: React.ReactNode;
  inputRef?: React.Ref<HTMLInputElement & HTMLButtonElement>;
  onBlur?: () => void;
  onChange: (value: string) => void;
}) {
  const id = `campo-${campo.name}`;
  const errorId = `${id}-error`;
  const invalid = Boolean(error);
  const pista = ayuda ?? campo.hint;

  let control: React.ReactNode;
  if (campo.type === "textarea") {
    control = (
      <Textarea
        id={id}
        ref={inputRef as React.Ref<HTMLTextAreaElement>}
        placeholder={campo.placeholder}
        value={valor}
        onChange={(e) => onChange(e.target.value)}
        onBlur={onBlur}
        disabled={disabled}
        rows={5}
        aria-invalid={invalid}
        aria-describedby={error ? errorId : pista ? `${id}-hint` : undefined}
        className="min-h-28"
      />
    );
  } else if (campo.type === "select") {
    const opciones = (campo.options ?? []).map(normalizarOpcion);
    control = (
      <Select value={valor} onValueChange={onChange} disabled={disabled}>
        <SelectTrigger
          id={id}
          ref={inputRef}
          onBlur={onBlur}
          aria-invalid={invalid}
          aria-describedby={error ? errorId : undefined}
          className="w-full"
        >
          <SelectValue
            placeholder={campo.placeholder ?? (opciones.length ? "Selecciona…" : "Sin opciones disponibles")}
          />
        </SelectTrigger>
        <SelectContent>
          {opciones.map((o) => (
            <SelectItem key={o.value} value={o.value}>
              {o.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    );
  } else {
    const numerico = campo.type === "number" || campo.type === "currency" || campo.type === "percent";
    control = (
      <div className="relative">
        {campo.type === "currency" && (
          <span className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-sm text-muted-foreground">
            $
          </span>
        )}
        <Input
          id={id}
          ref={inputRef}
          type={tipoInput[campo.type] ?? "text"}
          inputMode={numerico ? "decimal" : campo.type === "tel" ? "tel" : undefined}
          placeholder={campo.placeholder}
          value={valor}
          onChange={(e) => onChange(e.target.value)}
          onBlur={onBlur}
          disabled={disabled}
          autoComplete={CAMPOS_CLAVE.has(campo.name) || sugerencias ? "off" : undefined}
          list={sugerencias ? `${id}-sugerencias` : undefined}
          aria-invalid={invalid}
          aria-describedby={error ? errorId : pista ? `${id}-hint` : undefined}
          className={cn(
            numerico && "tabular-nums",
            campo.type === "currency" && "pl-7",
            campo.type === "percent" && "pr-8",
            (campo.name === "rfc" || campo.name === "rfcCliente") && "uppercase",
            CAMPOS_CLAVE.has(campo.name) && "font-mono uppercase",
            destacado && "border-primary/40"
          )}
        />
        {campo.type === "percent" && (
          <span className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-sm text-muted-foreground">
            %
          </span>
        )}
        {sugerencias && (
          <datalist id={`${id}-sugerencias`}>
            {sugerencias.map((s) => (
              <option key={s} value={s} />
            ))}
          </datalist>
        )}
      </div>
    );
  }

  return (
    <div className={cn("space-y-2", campo.wide && "sm:col-span-2")}>
      <div className="flex min-h-5 items-center justify-between gap-3">
        <Label htmlFor={id} className="text-xs">
          {campo.label}
          {campo.required && <span className="text-primary">*</span>}
        </Label>
        {accesorio}
      </div>
      {control}
      {error ? (
        <p id={errorId} className="text-xs text-destructive">
          {error}
        </p>
      ) : (
        pista && (
          <p id={`${id}-hint`} className="text-xs text-muted-foreground">
            {pista}
          </p>
        )
      )}
    </div>
  );
}

/** Lista dinámica de asegurados (useFieldArray): editar, agregar y eliminar. */
function AseguradosFieldArray({
  control,
  setValue,
  validar,
  disabled,
  onCambio,
}: {
  control: Control<FormValues>;
  setValue: UseFormSetValue<FormValues>;
  /** Revalidar al cambiar valores (tras el primer intento de guardar). */
  validar: boolean;
  disabled?: boolean;
  onCambio: () => void;
}) {
  const { fields, append, remove } = useFieldArray({ control, name: "asegurados" });
  const errorLista = useFormState({ control, name: "asegurados" }).errors.asegurados?.root?.message;
  const contratante = (useWatch({ control, name: "generales.cliente" }) ?? "").replace(/\s+/g, " ").trim();
  const asegurados = useWatch({ control, name: "asegurados" });
  const variosTitulares = admiteVariosTitulares(useWatch({ control, name: "ramo" }));

  // El switch no guarda estado propio: está activo mientras el asegurado sea el contratante
  // como titular. Si alguien edita el nombre o el parentesco, se apaga solo.
  const esContratante = (i: number) =>
    contratante !== "" &&
    asegurados?.[i]?.parentesco === "Titular" &&
    asegurados[i].nombre.replace(/\s+/g, " ").trim().toLowerCase() === contratante.toLowerCase();

  // Datos que el formulario llenó solo (por asegurado): se actualizan mientras nadie los edite.
  const rfc = useWatch({ control, name: "generales.rfcCliente" }) ?? "";
  const inicioVigencia = useWatch({ control, name: "generales.vigenciaInicio" }) ?? "";
  const autollenado = React.useRef<Record<string, { fecha?: string; edad?: string }>>({});

  // El RFC de persona física trae la fecha de nacimiento del contratante; con ella (o con la
  // capturada) se calcula la edad al inicio de vigencia. Nunca pisa un valor escrito a mano.
  React.useEffect(() => {
    const hoy = hoyISO();
    const fechaRfc = fechaNacimientoDeRfc(rfc, hoy);
    const opciones = { shouldDirty: true, shouldValidate: validar };
    fields.forEach((field, i) => {
      const a = asegurados?.[i];
      if (!a) return;
      const previo = autollenado.current[field.id] ?? {};
      let fecha = a.fecha_nacimiento;
      if (esContratante(i) && fechaRfc && (!fecha || fecha === previo.fecha)) {
        if (fecha !== fechaRfc) setValue(`asegurados.${i}.fecha_nacimiento`, fechaRfc, opciones);
        fecha = previo.fecha = fechaRfc;
      }
      const edad = edadAl(fecha, inicioVigencia || hoy);
      if (edad !== null && (!a.edad || a.edad === previo.edad)) {
        if (a.edad !== String(edad)) setValue(`asegurados.${i}.edad`, String(edad), opciones);
        previo.edad = String(edad);
      }
      autollenado.current[field.id] = previo;
    });
  });

  function marcarContratante(i: number, activo: boolean) {
    const opciones = { shouldDirty: true, shouldValidate: validar };
    // Al desactivar se deshace lo que hizo la casilla.
    setValue(`asegurados.${i}.nombre`, activo ? contratante : "", opciones);
    setValue(`asegurados.${i}.parentesco`, activo ? "Titular" : "", opciones);
    onCambio();
  }

  return (
    <section className="space-y-4">
      <div className="flex items-center gap-3">
        <h3 className="text-xs font-semibold tracking-wider text-muted-foreground uppercase">
          Asegurados
        </h3>
        <span className="rounded border px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground tabular-nums">
          {fields.length}
        </span>
        <Separator className="flex-1" />
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={disabled}
          onClick={() => {
            // El primero se propone como titular; en Vida Grupo, todos (cada uno tiene su certificado).
            append(aseguradoVacio(fields.length === 0 || variosTitulares ? "Titular" : ""));
            onCambio();
          }}
        >
          <UserPlus /> Agregar asegurado
        </Button>
      </div>

      {fields.length === 0 && (
        <p className="rounded-lg border border-dashed px-4 py-3 text-xs text-muted-foreground">
          Sin asegurados. La IA los llena desde la carátula; también puedes agregarlos manualmente.
        </p>
      )}
      {errorLista && <p className="text-xs text-destructive">{errorLista}</p>}

      <div className="space-y-3">
        {fields.map((field, i) => (
          <div key={field.id} className="rounded-lg border bg-background/60 p-4">
            <div className="mb-3 flex items-center gap-3">
              <span className="text-xs font-medium text-muted-foreground">Asegurado {i + 1}</span>
              <div
                className="ml-auto flex items-center gap-2"
                title={contratante ? undefined : "Captura primero el nombre del contratante"}
              >
                <Switch
                  id={`asegurado-${i}-contratante`}
                  checked={esContratante(i)}
                  onCheckedChange={(activo) => marcarContratante(i, activo)}
                  disabled={disabled || !contratante}
                />
                <Label htmlFor={`asegurado-${i}-contratante`} className="text-xs font-normal">
                  Contratante asegurado
                </Label>
              </div>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="size-7 text-muted-foreground hover:text-destructive"
                aria-label={`Eliminar asegurado ${i + 1}`}
                disabled={disabled}
                onClick={() => {
                  remove(i);
                  onCambio();
                }}
              >
                <Trash2 />
              </Button>
            </div>
            <div className="grid gap-x-4 gap-y-4 sm:grid-cols-2 lg:grid-cols-3">
              {CAMPOS_ASEGURADO_UI.map((def) => (
                <Controller
                  key={def.campo}
                  name={`asegurados.${i}.${def.campo}`}
                  control={control}
                  render={({ field: f, fieldState }) => (
                    <Campo
                      campo={{ ...def.definicion, name: `asegurado-${i}-${def.campo}` }}
                      valor={f.value ?? ""}
                      error={fieldState.error?.message}
                      disabled={disabled}
                      inputRef={f.ref}
                      onBlur={f.onBlur}
                      onChange={(v) => {
                        f.onChange(v);
                        onCambio();
                      }}
                    />
                  )}
                />
              ))}
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}

// Campos de cada asegurado, reutilizando el componente <Campo> del formulario.
const CAMPOS_ASEGURADO_UI: { campo: keyof AseguradoValores; definicion: CampoDef }[] = [
  { campo: "nombre", definicion: { name: "nombre", label: "Nombre completo", type: "text", required: true, wide: true, placeholder: "Nombre y apellidos" } },
  {
    campo: "parentesco",
    definicion: {
      name: "parentesco",
      label: "Parentesco",
      type: "select",
      required: true,
      options: PARENTESCOS.map((p) => ({ value: p, label: parentescoLabels[p] })),
    },
  },
  { campo: "sexo", definicion: { name: "sexo", label: "Sexo", type: "select", options: [...SEXOS] } },
  { campo: "edad", definicion: { name: "edad", label: "Edad", type: "number", placeholder: "Años", hint: "Se calcula con la fecha de nacimiento." } },
  { campo: "fecha_nacimiento", definicion: { name: "fecha_nacimiento", label: "Fecha de nacimiento", type: "date", hint: "Del contratante asegurado, se toma de su RFC." } },
  { campo: "antiguedad", definicion: { name: "antiguedad", label: "Antigüedad", type: "text", placeholder: "Ej. 2015-03-01" } },
];

/** Datos del endoso que se registra junto con la póliza actualizada. */
function SeccionEndoso({
  valores,
  errores,
  disabled,
  onChange,
}: {
  valores: EndosoValores;
  errores: ErroresEndoso;
  disabled: boolean;
  onChange: (v: EndosoValores) => void;
}) {
  const campo = (k: keyof EndosoValores) => (v: string) => onChange({ ...valores, [k]: v });
  const error = (k: keyof EndosoValores) =>
    errores[k] ? <p className="text-xs text-destructive">{errores[k]}</p> : null;

  return (
    <FormSection titulo="Endoso" badge="Se registra en la póliza">
      <div className="grid gap-4 sm:col-span-2 sm:grid-cols-2">
        <div className="space-y-2">
          <Label htmlFor="endoso-tipo" className="text-xs">
            Tipo de endoso
          </Label>
          <Select value={valores.tipo} onValueChange={campo("tipo")} disabled={disabled}>
            <SelectTrigger id="endoso-tipo" className="w-full" aria-invalid={Boolean(errores.tipo)}>
              <SelectValue placeholder="Selecciona…" />
            </SelectTrigger>
            <SelectContent>
              {TIPOS_ENDOSO.map((t) => (
                <SelectItem key={t.value} value={t.value}>
                  {t.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {error("tipo")}
        </div>
        <div className="space-y-2">
          <Label htmlFor="endoso-fecha" className="text-xs">
            Fecha efectiva
          </Label>
          <Input
            id="endoso-fecha"
            type="date"
            value={valores.fecha}
            onChange={(e) => campo("fecha")(e.target.value)}
            disabled={disabled}
            aria-invalid={Boolean(errores.fecha)}
          />
          {error("fecha")}
        </div>
        <div className="space-y-2">
          <Label htmlFor="endoso-numero" className="text-xs">
            Número de endoso (opcional)
          </Label>
          <Input
            id="endoso-numero"
            value={valores.numero}
            onChange={(e) => campo("numero")(e.target.value)}
            maxLength={60}
            disabled={disabled}
            aria-invalid={Boolean(errores.numero)}
          />
          {error("numero")}
        </div>
        <div className="space-y-2">
          <Label htmlFor="endoso-prima" className="text-xs">
            Movimiento de prima (opcional)
          </Label>
          <Input
            id="endoso-prima"
            inputMode="decimal"
            value={valores.prima}
            onChange={(e) => campo("prima")(e.target.value)}
            placeholder="1,250.00 o -1,250.00 si es devolución"
            disabled={disabled}
            aria-invalid={Boolean(errores.prima)}
          />
          {error("prima")}
        </div>
        <div className="space-y-2 sm:col-span-2">
          <Label htmlFor="endoso-descripcion" className="text-xs">
            Descripción del cambio
          </Label>
          <Textarea
            id="endoso-descripcion"
            value={valores.descripcion}
            onChange={(e) => campo("descripcion")(e.target.value)}
            rows={3}
            maxLength={1000}
            placeholder={valores.tipo ? `${etiquetaEndoso(valores.tipo)}: …` : "Qué cambió en la póliza"}
            disabled={disabled}
            aria-invalid={Boolean(errores.descripcion)}
          />
          {error("descripcion") ?? (
            <p className="text-xs text-muted-foreground">Se incluye en el aviso al cliente.</p>
          )}
        </div>
      </div>
    </FormSection>
  );
}
