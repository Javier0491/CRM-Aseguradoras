import "server-only";

import { alcanceDe, clientesDe, polizasDe, recibosDe, type Alcance } from "@/lib/auth/alcance";
import { veComisiones, type UsuarioSesion } from "@/lib/auth/dal";
import { normalizarBusqueda, ordenarPorRelevancia } from "@/lib/busqueda/relevancia";
import { db } from "@/lib/db";
import { hoyISO } from "@/lib/format";
import { parentescoLabels } from "@/lib/polizas/asegurados";
import { enSeguimiento } from "@/lib/polizas/seguimiento";
import { contarPorRenovar } from "@/lib/renovaciones/queries";
import { getMisActividadesPendientes, getMisPendientesHoy } from "@/lib/tareas/queries";

export type ResultadoBusqueda = {
  tipo: "cliente" | "poliza" | "asegurado" | "recibo";
  id: string;
  titulo: string;
  detalle: string;
  href: string;
};

const POR_TIPO = 5;
/** Candidatos que se piden por consulta antes de ordenarlos por parecido. */
const CANDIDATOS = 25;

/**
 * Búsqueda global del encabezado, dentro de lo que ve la sesión: clientes (nombre, RFC, teléfono
 * o correo), pólizas (número, póliza vigor o contratante), integrantes de la póliza (titular,
 * cónyuge, hijos…) y recibos (folio de la aseguradora).
 *
 * Desde la primera letra: con una sola letra trae lo que empieza con ella (el nombre o alguna de
 * sus palabras); con dos o más, también lo que la contiene. Cada grupo sale ordenado por parecido
 * (lib/busqueda/relevancia.ts): con "pe", "Pedro" antes que "Juan Pérez" antes que "López".
 */
export async function buscarGlobal(alcance: Alcance, q: string): Promise<ResultadoBusqueda[]> {
  const texto = q.trim().slice(0, 60);
  if (texto.length < 1) return [];
  const conContiene = texto.length >= 2;
  const modo = "insensitive" as const;
  const empieza = { startsWith: texto, mode: modo };
  // Una palabra que no es la primera empieza igual ("Juan Pérez" con "pe").
  const palabra = { contains: ` ${texto}`, mode: modo };
  const contiene = { contains: texto, mode: modo };
  /** La consulta de "empieza con" siempre; la de "contiene" solo desde dos letras. */
  const ambas = <T,>(prefijo: () => Promise<T[]>, todo: () => Promise<T[]>) =>
    Promise.all([prefijo(), conContiene ? todo() : Promise.resolve([] as T[])]).then(([a, b]) => [...a, ...b]);

  const selCliente = { id: true, nombre: true, rfc: true, telefono: true, email: true, _count: { select: { polizas: true } } } as const;
  const selPoliza = {
    id: true,
    numeroImpreso: true,
    polizaVigor: true,
    canceladaAt: true,
    cliente: { select: { nombre: true } },
    aseguradora: { select: { nombre: true } },
  } as const;

  const [clientes, polizas, asegurados, recibos] = await Promise.all([
    ambas(
      () =>
        db.cliente.findMany({
          where: {
            AND: [
              clientesDe(alcance),
              { OR: [{ nombre: empieza }, { nombre: palabra }, { rfc: empieza }, { telefono: empieza }, { email: empieza }] },
            ],
          },
          orderBy: { nombre: "asc" },
          take: CANDIDATOS,
          select: selCliente,
        }),
      () =>
        db.cliente.findMany({
          where: {
            AND: [clientesDe(alcance), { OR: [{ nombre: contiene }, { rfc: contiene }, { telefono: contiene }, { email: contiene }] }],
          },
          orderBy: { nombre: "asc" },
          take: CANDIDATOS,
          select: selCliente,
        })
    ),
    ambas(
      () =>
        db.poliza.findMany({
          where: {
            ...polizasDe(alcance),
            OR: [
              { numeroImpreso: empieza },
              { polizaVigor: empieza },
              { cliente: { nombre: empieza } },
              { cliente: { nombre: palabra } },
            ],
          },
          orderBy: { vigencia_fin: "desc" },
          take: CANDIDATOS,
          select: selPoliza,
        }),
      () =>
        db.poliza.findMany({
          where: {
            ...polizasDe(alcance),
            OR: [{ numeroImpreso: contiene }, { polizaVigor: contiene }, { cliente: { nombre: contiene } }],
          },
          orderBy: { vigencia_fin: "desc" },
          take: CANDIDATOS,
          select: selPoliza,
        })
    ),
    ambas(
      () =>
        db.asegurado.findMany({
          where: { poliza: polizasDe(alcance), OR: [{ nombre: empieza }, { nombre: palabra }] },
          orderBy: { poliza: { vigencia_fin: "desc" } },
          take: CANDIDATOS,
          select: { id: true, nombre: true, parentesco: true, poliza: { select: selPoliza } },
        }),
      () =>
        db.asegurado.findMany({
          where: { poliza: polizasDe(alcance), nombre: contiene },
          orderBy: { poliza: { vigencia_fin: "desc" } },
          take: CANDIDATOS,
          select: { id: true, nombre: true, parentesco: true, poliza: { select: selPoliza } },
        })
    ),
    ambas(
      () =>
        db.recibo.findMany({
          where: { AND: [recibosDe(alcance), { folio: empieza }] },
          take: CANDIDATOS,
          select: selRecibo,
        }),
      () =>
        db.recibo.findMany({
          where: { AND: [recibosDe(alcance), { folio: contiene }] },
          take: CANDIDATOS,
          select: selRecibo,
        })
    ),
  ]);

  const mejoresClientes = ordenarPorRelevancia(clientes, (c) => [c.nombre, c.rfc, c.telefono, c.email], texto, POR_TIPO);
  const mejoresPolizas = ordenarPorRelevancia(
    polizas,
    (p) => [p.numeroImpreso, p.polizaVigor, p.cliente.nombre],
    texto,
    POR_TIPO
  );
  // El titular que además es el contratante ya sale como cliente (y su póliza, en Pólizas).
  const integrantes = asegurados.filter(
    (a) => normalizarBusqueda(a.nombre) !== normalizarBusqueda(a.poliza.cliente.nombre)
  );
  const mejoresAsegurados = ordenarPorRelevancia(integrantes, (a) => [a.nombre], texto, POR_TIPO);
  const mejoresRecibos = ordenarPorRelevancia(recibos, (r) => [r.folio], texto, POR_TIPO);

  return [
    ...mejoresClientes.map((c) => ({
      tipo: "cliente" as const,
      id: c.id,
      titulo: c.nombre,
      detalle: `${c.rfc} · ${c._count.polizas} ${c._count.polizas === 1 ? "póliza" : "pólizas"}`,
      href: `/clientes/${c.id}`,
    })),
    ...mejoresPolizas.map((p) => ({
      tipo: "poliza" as const,
      id: p.id,
      titulo: p.numeroImpreso,
      detalle: `${p.cliente.nombre} · ${p.aseguradora.nombre}${p.canceladaAt ? " · cancelada" : ""}`,
      href: `/polizas/${p.id}`,
    })),
    ...mejoresAsegurados.map((a) => ({
      tipo: "asegurado" as const,
      id: a.id,
      titulo: a.nombre,
      detalle: `${etiquetaParentesco(a.parentesco)} en la póliza ${a.poliza.numeroImpreso} · contratante ${a.poliza.cliente.nombre} · ${a.poliza.aseguradora.nombre}${a.poliza.canceladaAt ? " · cancelada" : ""}`,
      href: `/polizas/${a.poliza.id}`,
    })),
    ...mejoresRecibos.map((r) => ({
      tipo: "recibo" as const,
      id: r.id,
      titulo: `Folio ${r.folio}`,
      detalle: `Recibo ${r.numero} de la póliza ${r.poliza.numeroImpreso} · ${r.poliza.cliente.nombre} · ${r.estado.toLowerCase()}`,
      href: `/polizas/${r.poliza.id}`,
    })),
  ];
}

const selRecibo = {
  id: true,
  numero: true,
  folio: true,
  estado: true,
  poliza: { select: { id: true, numeroImpreso: true, cliente: { select: { nombre: true } } } },
} as const;

/** "Titular", "Cónyuge", "Hijo"… como lo muestra la póliza. */
function etiquetaParentesco(valor: string): string {
  return (parentescoLabels as Record<string, string>)[valor] ?? valor;
}

export type Aviso = { clave: string; titulo: string; detalle: string; cantidad: number; href: string; tono: "warning" | "destructive" | "info" };

/**
 * Recibos pendientes cuyo plazo de gracia ya terminó: vencimiento + días de gracia de su
 * aseguradora anterior a hoy. Las aseguradoras se agrupan por sus días de gracia.
 */
export async function contarRecibosEnRiesgo(alcance: Alcance, hoy: Date) {
  const aseguradoras = await db.aseguradora.findMany({
    where: { agenciaId: alcance.agenciaId },
    select: { id: true, diasGracia: true },
  });
  const porGracia = new Map<number, string[]>();
  for (const a of aseguradoras) porGracia.set(a.diasGracia, [...(porGracia.get(a.diasGracia) ?? []), a.id]);
  if (porGracia.size === 0) return 0;
  return db.recibo.count({
    where: {
      AND: [
        recibosDe(alcance),
        enSeguimiento(hoy),
        {
          OR: [...porGracia].map(([dias, ids]) => ({
            poliza: { aseguradora_id: { in: ids } },
            fecha_vencimiento: { lt: new Date(hoy.getTime() - dias * 86_400_000) },
          })),
        },
      ],
    },
  });
}

/**
 * Avisos de la campana: mis tareas vencidas o de hoy, renovaciones por atender, recibos vencidos
 * (en gracia o en riesgo) y (solo SUPERADMIN) diferencias de comisión por aclarar. Solo los que
 * tienen algo pendiente.
 */
export async function getAvisos(user: UsuarioSesion): Promise<Aviso[]> {
  const alcance = alcanceDe(user);
  const hoy = new Date(`${hoyISO()}T00:00:00Z`);
  const [actividades, tareas, porRenovar, vencidos, riesgo, aclarar] = await Promise.all([
    getMisActividadesPendientes(user, 0),
    getMisPendientesHoy(user, 0),
    contarPorRenovar(alcance),
    db.recibo.count({ where: { AND: [recibosDe(alcance), enSeguimiento(hoy), { fecha_vencimiento: { lt: hoy } }] } }),
    contarRecibosEnRiesgo(alcance, hoy),
    veComisiones(user) ? db.recibo.count({ where: { agenciaId: user.agenciaId, estado: "PAGADO" } }) : Promise.resolve(0),
  ]);
  const avisos: Aviso[] = [
    {
      clave: "actividades",
      titulo: "Actividades de póliza sin finalizar",
      detalle: "Cambios de agente y demás pendientes que anotaste al capturar o renovar.",
      cantidad: actividades.total,
      href: "/tareas",
      tono: "destructive",
    },
    {
      clave: "tareas",
      titulo: "Tareas vencidas o para hoy",
      detalle: "Tus pendientes con fecha de hoy o anterior.",
      cantidad: tareas.total,
      href: "/tareas",
      tono: "warning",
    },
    {
      clave: "por-renovar",
      titulo: "Renovaciones por atender",
      detalle: "Pólizas que vencen en los próximos 30 días sin renovación capturada.",
      cantidad: porRenovar.total,
      href: "/renovaciones",
      tono: "warning",
    },
    {
      clave: "recibos-riesgo",
      titulo: "Recibos en riesgo de cancelación",
      detalle: "Vencidos y fuera de los días de gracia de su aseguradora.",
      cantidad: riesgo,
      href: "/polizas?tab=recibos&recibos=vencidos",
      tono: "destructive",
    },
    {
      clave: "recibos-gracia",
      titulo: "Recibos en periodo de gracia",
      detalle: "Vencidos, pero su aseguradora aún permite pagarlos.",
      cantidad: vencidos - riesgo,
      href: "/polizas?tab=recibos&recibos=vencidos",
      tono: "warning",
    },
    {
      clave: "aclaraciones",
      titulo: "Comisiones por aclarar",
      detalle: "Recibos cobrados con diferencia de comisión.",
      cantidad: aclarar,
      href: "/conciliacion/aclaraciones",
      tono: "info",
    },
  ];
  return avisos.filter((a) => a.cantidad > 0);
}
