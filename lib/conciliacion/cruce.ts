// Cruce de un estado de cuenta contra las pólizas y recibos de una aseguradora (función pura: los
// datos los carga cruzarEstadoDeCuenta en lib/conciliacion/motor.ts).
import {
  anioParaComision,
  comisionEsperada,
  edadDelTitular,
  primaNetaDelRecibo,
  resolverPorcentaje,
  type EsquemaResolucion,
} from "@/lib/conciliacion/comisiones";
import {
  TOLERANCIA_MXN,
  type FilaEstado,
  type NuevoRecibo,
  type ResultadoMatch,
  type ResumenMatch,
} from "@/lib/conciliacion/tipos";
import type { EstadoRecibo } from "@/lib/generated/prisma/client";
import { extraerPolizaVigor } from "@/lib/polizas/polizaParser";
import { primaEsAnual } from "@/lib/polizas/ramos";
import { generarRecibos, sumarMeses } from "@/lib/polizas/recibos";
import { mesesPorFormaPago } from "@/lib/polizas/validacion";

/** Montos de Prisma (Decimal), o números en las pruebas. */
type Monto = { toString(): string };

export type ReciboCruce = {
  id: string;
  numero: number;
  monto: Monto;
  fecha_vencimiento: Date;
  estado: EstadoRecibo;
  folio: string | null;
};

export type PolizaCruce = {
  id: string;
  numeroImpreso: string;
  polizaVigor: string | null;
  /** Cadena de renovaciones (la primera vigencia define el año de la póliza). */
  cadenaId: string;
  ramo: string;
  vigencia_inicio: Date;
  vigencia_fin: Date;
  prima_total: Monto;
  prima_neta: Monto | null;
  forma_pago: keyof typeof mesesPorFormaPago;
  comision_personalizada_pct: Monto | null;
  cliente: { nombre: string };
  asegurados: { parentesco: string; orden: number; edad: number | null; fecha_nacimiento: string | null; antiguedad: string | null }[];
  /** Ordenados por fecha de vencimiento. */
  recibos: ReciboCruce[];
};

const soloAlfanumerico = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, "");
// MetLife GMM: la carátula (y el CRM) dice «M0367279» y el estado de cuenta solo «367279».
const PREFIJO_M0 = /^M0(?=\d+$)/;
/** Llave para comparar números de póliza del archivo contra los del CRM (sin el «M0» de MetLife). */
export const llavePoliza = (s: string) => soloAlfanumerico(s).replace(PREFIJO_M0, "");
/** Cómo puede estar guardada en el CRM una póliza del archivo, para buscarla en la base. */
export function variantesPoliza(s: string): string[] {
  const llave = llavePoliza(s);
  if (!llave) return [];
  return /^\d+$/.test(llave) ? [llave, `M0${llave}`] : [llave];
}
const isoFecha = (d: Date) => d.toISOString().slice(0, 10);
/**
 * La vigencia de la póliza incluye la fecha (YYYY-MM-DD); sin fecha, cualquiera la cubre. El fin
 * es exclusivo: ese mismo día empieza la renovación (13/07/2025–13/07/2026 y luego 13/07/2026–…).
 */
const cubreFecha = (p: { vigencia_inicio: Date; vigencia_fin: Date }, fecha: string | undefined) =>
  !fecha || (isoFecha(p.vigencia_inicio) <= fecha && fecha < isoFecha(p.vigencia_fin));

/**
 * Cruza los renglones contra las pólizas de la aseguradora (ver cruzarEstadoDeCuenta).
 * - `polizas`: las candidatas, de la más antigua a la más reciente (la última de una cadena es la vigente).
 * - `primerasVigencias`: primera vigencia registrada de cada cadena (por póliza vigor), consultada
 *   en toda la base de datos; se completa con las de `polizas`.
 */
export function cruzarFilas({
  filas,
  usaPolizaVigor,
  polizas,
  esquemas,
  primerasVigencias,
}: {
  filas: readonly FilaEstado[];
  usaPolizaVigor: boolean;
  polizas: readonly PolizaCruce[];
  esquemas: readonly EsquemaResolucion[];
  primerasVigencias: ReadonlyMap<string, Date>;
}): { resultados: ResultadoMatch[]; resumen: ResumenMatch } {
  // Primera vigencia de cada cadena de renovaciones para distinguir año 1 de renovación.
  const primeraVigencia = new Map(primerasVigencias);
  for (const p of polizas) {
    const clave = p.cadenaId;
    const actual = primeraVigencia.get(clave);
    if (!actual || p.vigencia_inicio < actual) primeraVigencia.set(clave, p.vigencia_inicio);
  }

  // Recibos (existentes o por crear) que ya tomó un renglón anterior del archivo.
  const usados = new Set<string>();
  const foliosReservados = new Set<string>();
  const numerosReservados = new Map<string, Set<number>>();

  /** Recibo por crear en `poliza`, con monto y fecha del calendario de la póliza si faltan. */
  function nuevoRecibo(poliza: PolizaCruce, fila: FilaEstado, numero: number): NuevoRecibo {
    const inicio = isoFecha(poliza.vigencia_inicio);
    const meses = mesesPorFormaPago[poliza.forma_pago];
    const calendario = generarRecibos({
      vigenciaInicio: inicio,
      vigenciaFin: isoFecha(poliza.vigencia_fin),
      primaTotal: Number(poliza.prima_total),
      mesesPorPeriodo: meses,
      primaAnual: primaEsAnual(poliza.ramo),
    });
    const delCalendario = calendario[numero - 1];
    return {
      polizaId: poliza.id,
      numero,
      // Fuera del calendario (más recibos de los esperados) se usa el monto de un recibo normal.
      monto: delCalendario?.monto ?? calendario[calendario.length - 1].monto,
      fecha: fila.fecha ?? delCalendario?.fechaVencimiento ?? sumarMeses(inicio, (numero - 1) * meses),
      folio: fila.folio ?? null,
    };
  }

  const resultados: ResultadoMatch[] = filas.map((fila) => {
    const base = {
      fila: fila.fila,
      polizaArchivo: fila.poliza,
      comisionPagada: fila.comisionPagada,
      folio: fila.folio ?? null,
      poliza: null,
      recibo: null,
      nuevoRecibo: null,
      base: null,
      comisionEsperada: null,
      diferencia: null,
      porcentaje: null,
    };

    const vigor = usaPolizaVigor ? llavePoliza(extraerPolizaVigor(fila.poliza)) : null;
    const impreso = llavePoliza(fila.poliza);
    const coincidentes = polizas.filter(
      (p) =>
        (vigor && p.polizaVigor && llavePoliza(p.polizaVigor) === vigor) || llavePoliza(p.numeroImpreso) === impreso
    );
    if (coincidentes.length === 0) {
      return { ...base, estatus: "no_encontrado", detalle: "La póliza no está registrada con esta aseguradora." };
    }

    const principal = coincidentes[coincidentes.length - 1];
    const polizaInfo = (p: PolizaCruce) => ({ id: p.id, numeroImpreso: p.numeroImpreso, cliente: p.cliente.nombre });

    // Un monto negativo (devolución o cancelación) se revisa a mano y no ocupa un recibo:
    // así no le quita el recibo a un pago real que venga después en el archivo.
    if (fila.comisionPagada < 0) {
      return {
        ...base,
        poliza: polizaInfo(principal),
        estatus: "revisar",
        detalle: "Monto negativo: posible devolución o cancelación.",
      };
    }

    const recibosCadena = coincidentes.flatMap((p) =>
      p.recibos.map((r) => ({ ...r, poliza: p, total: p.recibos.length }))
    );

    // 1. Por folio: identifica el recibo sin ambigüedad.
    let recibo = fila.folio ? recibosCadena.find((r) => r.folio === fila.folio) : undefined;
    if (recibo && recibo.estado === "CONCILIADO") {
      return {
        ...base,
        poliza: polizaInfo(recibo.poliza),
        estatus: "ya_conciliado",
        detalle: `El recibo ${recibo.numero} (folio ${fila.folio}) ya estaba conciliado.`,
      };
    }
    if (recibo && usados.has(recibo.id)) {
      return { ...base, poliza: polizaInfo(recibo.poliza), estatus: "revisar", detalle: `Folio ${fila.folio} repetido en el archivo.` };
    }

    // 2. Por número de recibo, o el más antiguo pendiente de la cadena. Un recibo PAGADO (se
    // aplicó con diferencia) solo se vuelve a tomar si el renglón dice cuál es: sin número, el
    // renglón podría ser el pago de otro recibo y no debe correr los recibos al reprocesar. Uno
    // pagado a mano espera su conciliación como si siguiera pendiente.
    recibo ??= recibosCadena
      .filter((r) => r.estado !== "CONCILIADO" && !usados.has(r.id))
      .filter((r) => r.estado === "PENDIENTE" || r.estado === "PAGADO_MANUAL" || fila.recibo !== undefined)
      // Un recibo con otro folio es otro recibo, aunque coincida el número.
      .filter((r) => !fila.folio || r.folio === null)
      .filter((r) => fila.recibo === undefined || r.numero === fila.recibo)
      // Con fecha en el archivo, primero los recibos de la vigencia que la cubre (en una cadena
      // con renovaciones, el recibo 1 existe en cada vigencia).
      .sort(
        (a, b) =>
          Number(!cubreFecha(a.poliza, fila.fecha)) - Number(!cubreFecha(b.poliza, fila.fecha)) ||
          a.fecha_vencimiento.getTime() - b.fecha_vencimiento.getTime()
      )[0];

    if (!recibo) return sinRecibo(fila, coincidentes, principal);
    usados.add(recibo.id);

    const monto = Number(recibo.monto);
    const conRecibo = {
      ...base,
      poliza: polizaInfo(recibo.poliza),
      recibo: { id: recibo.id, numero: recibo.numero, total: recibo.total, monto },
    };

    const { anio, por: anioPor, antiguedad } = anioParaComision({
      asegurados: recibo.poliza.asegurados,
      vigenciaInicio: recibo.poliza.vigencia_inicio,
      primeraVigencia:
        primeraVigencia.get(recibo.poliza.cadenaId) ?? recibo.poliza.vigencia_inicio,
      fechaRecibo: recibo.fecha_vencimiento,
    });
    const resuelto = resolverPorcentaje(
      {
        personalizado:
          recibo.poliza.comision_personalizada_pct !== null ? Number(recibo.poliza.comision_personalizada_pct) : null,
        ramo: recibo.poliza.ramo,
      },
      anio,
      edadDelTitular(recibo.poliza.asegurados, recibo.fecha_vencimiento),
      esquemas
    );
    // Aseguradora sin tabla de comisiones: el estado de cuenta es la fuente de la verdad de lo
    // cobrado, así que el recibo se concilia con lo pagado aunque no se pueda validar el porcentaje.
    if (!resuelto && esquemas.length === 0) {
      return {
        ...conRecibo,
        estatus: "conciliado",
        detalle: "Conciliado con lo que reporta el estado de cuenta; sin tabla de comisiones, no se validó el porcentaje.",
      };
    }
    if (!resuelto) {
      return {
        ...conRecibo,
        estatus: "revisar",
        detalle:
          `Sin esquema de comisión para este ramo (año ${anio} de la póliza` +
          `${antiguedad ? `, por antigüedad desde ${antiguedad}` : ""}).`,
      };
    }
    const porcentaje = resuelto.origen === "esquema" ? { ...resuelto, anioPor, antiguedad } : resuelto;

    const baseComision = primaNetaDelRecibo(recibo.poliza, recibo.numero);
    if (!baseComision) {
      return {
        ...conRecibo,
        porcentaje,
        estatus: "revisar",
        detalle: "La póliza no tiene prima neta capturada: agrégala en su detalle para calcular la comisión.",
      };
    }
    const esperada = comisionEsperada(baseComision.primaNeta, porcentaje.valor);
    const diferencia = Math.round((fila.comisionPagada - esperada) * 100) / 100;
    const coincide = Math.abs(diferencia) <= TOLERANCIA_MXN;
    return {
      ...conRecibo,
      porcentaje,
      base: baseComision,
      comisionEsperada: esperada,
      diferencia,
      estatus: coincide ? "conciliado" : "diferencia",
      detalle: coincide
        ? null
        : `${diferencia > 0 ? "Pagaron de más" : "Pagaron de menos"}; al aplicar queda como Pagado para aclararlo.`,
    };

    /** La póliza existe pero no hay un recibo pendiente para este renglón. */
    function sinRecibo(f: FilaEstado, cadena: PolizaCruce[], vigente: PolizaCruce): ResultadoMatch {
      if (!f.folio && f.recibo === undefined) {
        return {
          ...base,
          poliza: polizaInfo(vigente),
          estatus: "revisar",
          detalle:
            "La póliza no tiene recibos pendientes. Mapea la columna de folio o de recibo para crearlo " +
            "automáticamente sin riesgo de duplicarlo.",
        };
      }

      // Póliza de la cadena donde va el recibo: la que cubre la fecha del archivo, o la vigente.
      const destino = f.fecha
        ? cadena.find((p) => cubreFecha(p, f.fecha))
        : vigente;
      if (!destino) {
        return {
          ...base,
          poliza: polizaInfo(vigente),
          estatus: "revisar",
          detalle: `La fecha ${f.fecha} no cae en ninguna vigencia registrada de la póliza (¿renovación sin capturar?).`,
        };
      }

      const reservados = numerosReservados.get(destino.id) ?? new Set<number>();
      if (f.recibo !== undefined) {
        const existente = destino.recibos.find((r) => r.numero === f.recibo);
        if (existente?.estado === "CONCILIADO") {
          return {
            ...base,
            poliza: polizaInfo(destino),
            estatus: "ya_conciliado",
            detalle: `El recibo ${f.recibo} ya estaba conciliado.`,
          };
        }
        if (existente && !usados.has(existente.id)) {
          return {
            ...base,
            poliza: polizaInfo(destino),
            estatus: "revisar",
            detalle: `El recibo ${f.recibo} ya existe con otro folio (${existente.folio}); revisa cuál es el correcto.`,
          };
        }
        if (existente || reservados.has(f.recibo)) {
          return { ...base, poliza: polizaInfo(destino), estatus: "revisar", detalle: `Recibo ${f.recibo} repetido en el archivo.` };
        }
      }
      if (f.folio && foliosReservados.has(`${destino.id}|${f.folio}`)) {
        return { ...base, poliza: polizaInfo(destino), estatus: "revisar", detalle: `Folio ${f.folio} repetido en el archivo.` };
      }

      const numero =
        f.recibo ?? Math.max(0, ...destino.recibos.map((r) => r.numero), ...reservados) + 1;
      reservados.add(numero);
      numerosReservados.set(destino.id, reservados);
      if (f.folio) foliosReservados.add(`${destino.id}|${f.folio}`);

      const nuevo = nuevoRecibo(destino, f, numero);
      return {
        ...base,
        poliza: polizaInfo(destino),
        nuevoRecibo: nuevo,
        estatus: "auto_creado",
        detalle:
          `Recibo ${numero}${nuevo.folio ? ` (folio ${nuevo.folio})` : ""} no existía: se crea conciliado` +
          `${f.fecha ? "" : " con la fecha del calendario de la póliza"}; monto estimado de la prima.`,
      };
    }
  });

  const resumen: ResumenMatch = {
    conciliado: 0,
    auto_creado: 0,
    diferencia: 0,
    no_encontrado: 0,
    revisar: 0,
    ya_conciliado: 0,
    esperada: 0,
    pagada: 0,
    pagadaAutoCreada: 0,
    pagadaSinCruce: 0,
    pagadaSinValidar: 0,
  };
  for (const r of resultados) {
    resumen[r.estatus]++;
    // Solo se comparan los renglones con comisión esperada; el resto se reporta aparte. Lo ya
    // conciliado se registró en una conciliación anterior y no vuelve a sumar.
    if (r.estatus === "ya_conciliado") continue;
    if (r.comisionEsperada !== null) {
      resumen.esperada += r.comisionEsperada;
      resumen.pagada += r.comisionPagada;
    } else if (r.estatus === "auto_creado") {
      resumen.pagadaAutoCreada += r.comisionPagada;
    } else if (r.estatus === "conciliado") {
      resumen.pagadaSinValidar += r.comisionPagada;
    } else {
      resumen.pagadaSinCruce += r.comisionPagada;
    }
  }
  const centavos = (n: number) => Math.round(n * 100) / 100;
  resumen.esperada = centavos(resumen.esperada);
  resumen.pagada = centavos(resumen.pagada);
  resumen.pagadaAutoCreada = centavos(resumen.pagadaAutoCreada);
  resumen.pagadaSinCruce = centavos(resumen.pagadaSinCruce);
  resumen.pagadaSinValidar = centavos(resumen.pagadaSinValidar);

  return { resultados, resumen };
}
