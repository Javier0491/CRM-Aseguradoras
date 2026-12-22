"use server";

import { revalidatePath } from "next/cache";
import { after } from "next/server";

import { getAlmacen } from "@/lib/archivos/almacen";
import { getAdmin, getUsuarioCrm, type UsuarioSesion } from "@/lib/auth/dal";
import { registrarBitacora } from "@/lib/bitacora/registrar";
import {
  canalDe,
  canalesDisponibles,
  claveCanal,
  leerConfigCanales,
  nombreAseguradora,
  validarEleccionCanal,
  type RamoCotizador,
} from "@/lib/cotizador/aseguradoras";
import { generarLlave, hashLlave } from "@/lib/cotizador/llave";
import { ASEGURADORAS_GMM, validarDatosGMM } from "@/lib/cotizador/gmm";
import { opcionesDeVersion } from "@/lib/cotizador/corregir";
import {
  leerReporteRobot,
  validarAseguradoras,
  validarDatosCotizacion,
  validarSobreClaves,
  type DatosCotizacionAuto,
} from "@/lib/cotizador/reglas";
import { CLAVES_ROBOT } from "@/lib/cotizador/robot";
import { db } from "@/lib/db";
import { Prisma } from "@/lib/generated/prisma/client";

type Resultado = { ok: true } | { ok: false; error: string };

/** Máximo de solicitudes en espera por agencia: evita llenar la fila por un doble clic repetido. */
const MAX_EN_ESPERA = 30;

type Envio = { ramo: RamoCotizador; solicitudes: { aseguradora: string }[] };

/**
 * Valida lo que manda el formulario: el ramo, las aseguradoras (encendidas y con robot) y los datos
 * para cada una. `entrada` lleva los datos más `aseguradoras: string[]` y `ramo` ("AUTOS" si no viene).
 */
async function validarEnvio(user: UsuarioSesion, entrada: unknown): Promise<({ ok: true } & Envio) | { ok: false; error: string }> {
  if (typeof entrada !== "object" || entrada === null) return { ok: false, error: "Datos inválidos." };
  const { aseguradoras, ramo: ramoEntrada } = entrada as { aseguradoras?: unknown; ramo?: unknown };
  const ramo = ramoEntrada === undefined || ramoEntrada === "AUTOS" ? "AUTOS" : ramoEntrada === "GMM" ? "GMM" : null;
  if (!ramo) return { ok: false, error: "Ese ramo todavía no se puede cotizar." };
  const a = ramo === "GMM" ? validarAseguradoras(aseguradoras, ASEGURADORAS_GMM) : validarAseguradoras(aseguradoras);
  if (!a.ok) return a;
  const solicitudes: { aseguradora: string }[] = [];
  for (const aseguradora of a.valor) {
    const v = ramo === "GMM" ? validarDatosGMM({ ...entrada, aseguradora }) : validarDatosCotizacion({ ...entrada, aseguradora });
    if (!v.ok) return v;
    solicitudes.push(v.valor);
  }

  // Cada aseguradora debe estar encendida en Conexiones y con un canal que ya funcione (hoy, el robot).
  const agencia = await db.agencia.findUnique({ where: { id: user.agenciaId }, select: { cotizadorCanales: true } });
  const config = leerConfigCanales(agencia?.cotizadorCanales);
  for (const aseguradora of a.valor) {
    const canal = canalDe(aseguradora, ramo, config);
    if (canal === null) return { ok: false, error: `${nombreAseguradora(aseguradora)} está apagada en Conexiones.` };
    if (canal !== "ROBOT") return { ok: false, error: `La API de ${nombreAseguradora(aseguradora)} todavía no cotiza.` };
  }
  return { ok: true, ramo, solicitudes };
}

/** ¿Caben `nuevas` solicitudes más en la fila de la agencia? */
async function hayLugar(agenciaId: string, nuevas: number): Promise<Resultado> {
  const enEspera = await db.solicitudCotizacion.count({ where: { agenciaId, estado: { in: ["PENDIENTE", "COTIZANDO"] } } });
  return enEspera + nuevas > MAX_EN_ESPERA
    ? { ok: false, error: `Ya hay ${enEspera} cotizaciones en espera. Espera a que el robot avance.` }
    : { ok: true };
}

/**
 * Multicotizador: pide la misma cotización a varias aseguradoras. Crea una solicitud PENDIENTE por
 * aseguradora, todas con el mismo grupo para compararlas; el robot (o la API, cuando exista) las
 * resuelve una por una.
 */
export async function crearSolicitudCotizacion(entrada: unknown): Promise<Resultado> {
  const user = await getUsuarioCrm();
  if (!user) return { ok: false, error: "Tu sesión venció. Vuelve a iniciar sesión." };
  const envio = await validarEnvio(user, entrada);
  if (!envio.ok) return envio;
  const { ramo, solicitudes } = envio;
  const lugar = await hayLugar(user.agenciaId, solicitudes.length);
  if (!lugar.ok) return lugar;

  const grupoId = solicitudes.length > 1 ? crypto.randomUUID() : null;
  await db.solicitudCotizacion.createMany({
    data: solicitudes.map((datos) => ({
      agenciaId: user.agenciaId,
      aseguradora: datos.aseguradora,
      ramo,
      datos: datos as unknown as Prisma.InputJsonValue,
      creadoPorId: user.id,
      grupoId,
    })),
  });
  revalidatePath("/cotizador");
  return { ok: true };
}

/** Lo que se borra de una solicitud al volver a cotizarla: el precio, el error y el PDF anteriores. */
const DE_NUEVO = {
  estado: "PENDIENTE",
  resultado: Prisma.DbNull,
  error: null,
  tomadaAt: null,
  terminadaAt: null,
  pdfClave: null,
  pdfBytes: null,
} as const;

/** Borra del almacén, después de responder, los PDF oficiales que quedaron sin solicitud. */
function borrarPdfsDespues(claves: (string | null)[]) {
  const sobran = claves.filter((c): c is string => Boolean(c));
  if (sobran.length === 0) return;
  after(() => getAlmacen().eliminar(sobran).catch((e) => console.error("[cotizador/corregir] no se borraron PDF", e instanceof Error ? e.message : e)));
}

/**
 * Corrige los datos de un envío y lo vuelve a cotizar: `entrada` es lo mismo que en
 * crearSolicitudCotizacion más `corregir`, el id de cualquier solicitud del envío. Las aseguradoras
 * marcadas se cotizan otra vez con los datos nuevos (si no estaban en el envío, se agregan); las que no
 * se marcaron se quedan como estaban.
 */
export async function recotizarSolicitudes(entrada: unknown): Promise<Resultado> {
  const user = await getUsuarioCrm();
  if (!user) return { ok: false, error: "Tu sesión venció. Vuelve a iniciar sesión." };
  const corregir = typeof entrada === "object" && entrada !== null ? (entrada as { corregir?: unknown }).corregir : undefined;
  if (typeof corregir !== "string" || !/^[a-z0-9]{10,40}$/i.test(corregir)) return { ok: false, error: "Datos inválidos." };
  const envio = await validarEnvio(user, entrada);
  if (!envio.ok) return envio;

  const visibles = { agenciaId: user.agenciaId, ...(user.soloSuCartera ? { creadoPorId: user.id } : {}) };
  const base = await db.solicitudCotizacion.findFirst({ where: { id: corregir, ...visibles }, select: { grupoId: true, ramo: true } });
  if (!base) return { ok: false, error: "Esa cotización ya no existe." };
  if (base.ramo !== envio.ramo) return { ok: false, error: "Esa cotización es de otro ramo." };
  const actuales = await db.solicitudCotizacion.findMany({
    where: base.grupoId ? { grupoId: base.grupoId, ...visibles } : { id: corregir, ...visibles },
    select: { id: true, aseguradora: true, estado: true, pdfClave: true },
  });

  const porAseguradora = new Map(actuales.map((a) => [a.aseguradora, a]));
  const ocupada = envio.solicitudes.find((d) => porAseguradora.get(d.aseguradora)?.estado === "COTIZANDO");
  if (ocupada) {
    return { ok: false, error: `El robot está cotizando ${nombreAseguradora(ocupada.aseguradora)} en este momento: espera a que termine o cancélala.` };
  }
  const yaEnFila = envio.solicitudes.filter((d) => porAseguradora.get(d.aseguradora)?.estado === "PENDIENTE").length;
  const lugar = await hayLugar(user.agenciaId, envio.solicitudes.length - yaEnFila);
  if (!lugar.ok) return lugar;

  const nuevas = envio.solicitudes.filter((d) => !porAseguradora.has(d.aseguradora));
  const grupoId = base.grupoId ?? (actuales.length + nuevas.length > 1 ? crypto.randomUUID() : null);
  const reemplazadas = envio.solicitudes.flatMap((d) => porAseguradora.get(d.aseguradora) ?? []);
  await db.$transaction([
    ...reemplazadas.map((a) =>
      db.solicitudCotizacion.update({
        where: { id: a.id },
        data: { ...DE_NUEVO, datos: envio.solicitudes.find((d) => d.aseguradora === a.aseguradora) as unknown as Prisma.InputJsonValue },
      })
    ),
    ...(grupoId && !base.grupoId ? [db.solicitudCotizacion.updateMany({ where: { id: corregir, ...visibles }, data: { grupoId } })] : []),
    ...(nuevas.length > 0
      ? [
          db.solicitudCotizacion.createMany({
            data: nuevas.map((datos) => ({
              agenciaId: user.agenciaId,
              aseguradora: datos.aseguradora,
              ramo: envio.ramo,
              datos: datos as unknown as Prisma.InputJsonValue,
              creadoPorId: user.id,
              grupoId,
            })),
          }),
        ]
      : []),
  ]);
  borrarPdfsDespues(reemplazadas.map((a) => a.pdfClave));
  revalidatePath("/cotizador");
  return { ok: true };
}

/**
 * Cuando el portal tiene varias versiones del auto y el robot no supo cuál, se elige una de las que
 * dio la aseguradora y esa solicitud vuelve a la fila (las de otras aseguradoras no cambian: cada una
 * nombra sus versiones a su manera).
 */
export async function elegirVersionCotizacion(id: unknown, version: unknown): Promise<Resultado> {
  const user = await getUsuarioCrm();
  if (!user) return { ok: false, error: "Tu sesión venció. Vuelve a iniciar sesión." };
  if (typeof id !== "string" || typeof version !== "string") return { ok: false, error: "Datos inválidos." };
  const s = await db.solicitudCotizacion.findFirst({
    where: { id, agenciaId: user.agenciaId, ramo: "AUTOS", estado: "ERROR", ...(user.soloSuCartera ? { creadoPorId: user.id } : {}) },
    select: { aseguradora: true, datos: true, error: true },
  });
  if (!s) return { ok: false, error: "Esa cotización ya no espera versión." };
  if (canalesDisponibles(s.aseguradora, "AUTOS").length === 0) return { ok: false, error: yaNoSeCotiza(s.aseguradora) };
  // Solo una de las que ofreció el portal: así el robot la encuentra tal cual.
  if (!opcionesDeVersion(s.error)?.includes(version)) return { ok: false, error: "Esa versión no está entre las que dio la aseguradora." };
  const datos = s.datos as unknown as DatosCotizacionAuto;
  const { count } = await db.solicitudCotizacion.updateMany({
    where: { id, estado: "ERROR" },
    data: { ...DE_NUEVO, datos: { ...datos, vehiculo: { ...datos.vehiculo, version } } as unknown as Prisma.InputJsonValue },
  });
  revalidatePath("/cotizador");
  return count === 1 ? { ok: true } : { ok: false, error: "Esa cotización ya no espera versión." };
}

/** Cancela una solicitud que todavía no termina. Quien solo ve su cartera, solo las suyas. */
export async function cancelarSolicitudCotizacion(id: string): Promise<Resultado> {
  const user = await getUsuarioCrm();
  if (!user) return { ok: false, error: "Tu sesión venció. Vuelve a iniciar sesión." };
  if (typeof id !== "string") return { ok: false, error: "Datos inválidos." };
  const { count } = await db.solicitudCotizacion.updateMany({
    where: {
      id,
      agenciaId: user.agenciaId,
      estado: { in: ["PENDIENTE", "COTIZANDO"] },
      ...(user.soloSuCartera ? { creadoPorId: user.id } : {}),
    },
    data: { estado: "CANCELADA", terminadaAt: new Date() },
  });
  revalidatePath("/cotizador");
  return count === 1 ? { ok: true } : { ok: false, error: "La cotización ya terminó o no existe." };
}

/** Aseguradora que salió del multicotizador (p. ej. Mapfre): volver a formarla la dejaría en espera para siempre. */
const yaNoSeCotiza = (aseguradora: string) => `${nombreAseguradora(aseguradora)} ya no se cotiza en el Multicotizador.`;

/** Vuelve a poner en la fila una solicitud que falló o se canceló. */
export async function reintentarSolicitudCotizacion(id: string): Promise<Resultado> {
  const user = await getUsuarioCrm();
  if (!user) return { ok: false, error: "Tu sesión venció. Vuelve a iniciar sesión." };
  if (typeof id !== "string") return { ok: false, error: "Datos inválidos." };
  const where = {
    id,
    agenciaId: user.agenciaId,
    estado: { in: ["ERROR", "CANCELADA"] as ("ERROR" | "CANCELADA")[] },
    ...(user.soloSuCartera ? { creadoPorId: user.id } : {}),
  };
  const s = await db.solicitudCotizacion.findFirst({ where, select: { aseguradora: true, ramo: true } });
  if (s && canalesDisponibles(s.aseguradora, s.ramo as RamoCotizador).length === 0) return { ok: false, error: yaNoSeCotiza(s.aseguradora) };
  const { count } = await db.solicitudCotizacion.updateMany({
    where,
    data: { estado: "PENDIENTE", error: null, tomadaAt: null, terminadaAt: null },
  });
  revalidatePath("/cotizador");
  return count === 1 ? { ok: true } : { ok: false, error: "Esa cotización no se puede reintentar." };
}

/**
 * Conexiones (solo ADMIN): elige si una aseguradora cotiza un ramo con el robot, con la API o si
 * queda apagada para la agencia.
 */
export async function cambiarCanalCotizador(clave: unknown, ramo: unknown, eleccion: unknown): Promise<Resultado> {
  const admin = await getAdmin();
  if (!admin) return { ok: false, error: "Solo un administrador puede cambiar las conexiones." };
  const error = validarEleccionCanal(clave, ramo, eleccion);
  if (error) return { ok: false, error };
  const k = claveCanal(clave as string, ramo as RamoCotizador);
  await db.$transaction(async (tx) => {
    const a = await tx.agencia.findUnique({ where: { id: admin.agenciaId }, select: { cotizadorCanales: true } });
    const config = { ...leerConfigCanales(a?.cotizadorCanales), [k]: eleccion };
    await tx.agencia.update({ where: { id: admin.agenciaId }, data: { cotizadorCanales: config as Prisma.InputJsonValue } });
    const texto = eleccion === "APAGADO" ? "apagó" : `puso en ${eleccion === "API" ? "API" : "robot"}`;
    await registrarBitacora(
      admin,
      {
        accion: "cotizador.conexion",
        entidad: "agencia",
        entidadId: admin.agenciaId,
        descripcion: `Multicotizador: ${texto} ${nombreAseguradora(clave as string)} (${ramo})`,
      },
      tx
    );
  });
  revalidatePath("/cotizador");
  return { ok: true };
}

/**
 * Genera una llave nueva para el robot de la agencia (solo ADMIN) y la devuelve para mostrarla una
 * sola vez. La anterior deja de servir en ese momento.
 */
export async function generarLlaveRobot(): Promise<{ ok: true; llave: string } | { ok: false; error: string }> {
  const admin = await getAdmin();
  // El robot (descarga y llave) es cosa del superadmin: a la vista no estorba a los demás roles.
  if (!admin?.superadmin) return { ok: false, error: "Solo el superadmin puede generar la llave del robot." };
  const llave = generarLlave();
  await db.$transaction(async (tx) => {
    await tx.agencia.update({
      where: { id: admin.agenciaId },
      data: { cotizadorTokenHash: hashLlave(llave), cotizadorVistoAt: null },
    });
    await registrarBitacora(
      admin,
      { accion: "cotizador.llave", entidad: "agencia", entidadId: admin.agenciaId, descripcion: "Generó una llave nueva del robot cotizador" },
      tx
    );
  });
  revalidatePath("/cotizador");
  return { ok: true, llave };
}

/** Revoca la llave del robot (solo ADMIN): la computadora de la oficina deja de poder cotizar. */
export async function revocarLlaveRobot(): Promise<Resultado> {
  const admin = await getAdmin();
  if (!admin?.superadmin) return { ok: false, error: "Solo el superadmin puede revocar la llave del robot." };
  await db.$transaction(async (tx) => {
    await tx.agencia.update({
      where: { id: admin.agenciaId },
      data: { cotizadorTokenHash: null, cotizadorVistoAt: null },
    });
    await registrarBitacora(
      admin,
      { accion: "cotizador.llave", entidad: "agencia", entidadId: admin.agenciaId, descripcion: "Revocó la llave del robot cotizador" },
      tx
    );
  });
  revalidatePath("/cotizador");
  return { ok: true };
}

/**
 * Conexiones (solo ADMIN): guarda las claves de un portal para que el robot entre solo. Llegan ya
 * CERRADAS por el navegador con la llave pública del robot (lib/cotizador/sobre-claves.ts): el servidor
 * no las puede leer, solo revisa la forma del sobre y que sea para la llave actual del robot. Exige que el
 * administrador acepte que el robot las use solo para cotizar.
 */
export async function guardarClavesPortal(aseguradora: unknown, sobre: unknown, autorizo: unknown): Promise<Resultado> {
  const admin = await getAdmin();
  if (!admin) return { ok: false, error: "Solo un administrador puede guardar las claves de los portales." };
  if (typeof aseguradora !== "string" || !CLAVES_ROBOT.includes(aseguradora)) return { ok: false, error: "Aseguradora desconocida." };
  if (autorizo !== true) return { ok: false, error: "Falta aceptar que el robot use estas claves solo para cotizar." };
  const s = validarSobreClaves(sobre);
  if (!s) return { ok: false, error: "Las claves no llegaron bien cerradas. Intenta de nuevo." };

  const agencia = await db.agencia.findUnique({ where: { id: admin.agenciaId }, select: { cotizadorPortales: true } });
  const reporte = leerReporteRobot(agencia?.cotizadorPortales);
  if (!reporte?.llavePublica) return { ok: false, error: "Prende el robot (versión 1.2.0 o más nueva) para poder guardar claves." };
  if (s.huella !== reporte.llavePublica.huella) {
    return { ok: false, error: "El robot cambió de llave mientras escribías. Recarga la página y vuelve a capturarlas." };
  }
  if (!reporte.camposClave?.[aseguradora]) return { ok: false, error: "El robot todavía no sabe entrar solo a este portal." };

  await db.$transaction(async (tx) => {
    await tx.clavePortal.upsert({
      where: { agenciaId_aseguradora: { agenciaId: admin.agenciaId, aseguradora } },
      create: { agenciaId: admin.agenciaId, aseguradora, sobre: s, huella: s.huella, guardadaPorId: admin.id },
      update: { sobre: s, huella: s.huella, guardadaPorId: admin.id },
    });
    await registrarBitacora(
      admin,
      {
        accion: "cotizador.claves",
        entidad: "agencia",
        entidadId: admin.agenciaId,
        descripcion: `Multicotizador: guardó las claves del robot para ${nombreAseguradora(aseguradora)} y aceptó que se usen solo para cotizar`,
      },
      tx
    );
  });
  revalidatePath("/cotizador");
  return { ok: true };
}

/** Conexiones (solo ADMIN): borra las claves de un portal. El robot también las borra en su siguiente reporte. */
export async function borrarClavesPortal(aseguradora: unknown): Promise<Resultado> {
  const admin = await getAdmin();
  if (!admin) return { ok: false, error: "Solo un administrador puede borrar las claves de los portales." };
  if (typeof aseguradora !== "string" || !CLAVES_ROBOT.includes(aseguradora)) return { ok: false, error: "Aseguradora desconocida." };
  await db.$transaction(async (tx) => {
    const { count } = await tx.clavePortal.deleteMany({ where: { agenciaId: admin.agenciaId, aseguradora } });
    if (count === 0) return;
    await registrarBitacora(
      admin,
      {
        accion: "cotizador.claves",
        entidad: "agencia",
        entidadId: admin.agenciaId,
        descripcion: `Multicotizador: borró las claves del robot para ${nombreAseguradora(aseguradora)}`,
      },
      tx
    );
  });
  revalidatePath("/cotizador");
  return { ok: true };
}
