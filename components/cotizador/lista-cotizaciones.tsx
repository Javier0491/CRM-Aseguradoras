"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Ban,
  Bot,
  ChevronDown,
  Clock,
  FileCheck2,
  FileSpreadsheet,
  Layers,
  Loader2,
  PencilLine,
  RotateCcw,
  Scale,
  TriangleAlert,
  Trophy,
} from "lucide-react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cancelarSolicitudCotizacion, elegirVersionCotizacion, reintentarSolicitudCotizacion } from "@/lib/cotizador/actions";
import type { SolicitudVista } from "@/lib/cotizador/queries";
import { nombreAseguradora } from "@/lib/cotizador/aseguradoras";
import { agruparSolicitudes } from "@/lib/cotizador/comparativo";
import { enlaceCorregir, opcionesDeVersion } from "@/lib/cotizador/corregir";
import { ahorroContraActual } from "@/lib/cotizador/igualar";
import { ADICIONALES_GMM, ETIQUETA_NIVEL, resumenAsegurados } from "@/lib/cotizador/gmm";
import {
  ETIQUETA_FORMA_PAGO,
  ETIQUETA_PAQUETE,
  ETIQUETA_PROCEDENCIA,
  ETIQUETA_TIPO_VEHICULO,
  ETIQUETA_VALOR,
  EXTRAS,
  type FormaPago,
  type PolizaActual,
  type PortalRobot,
} from "@/lib/cotizador/reglas";
import { formatMoneda, formatNumero } from "@/lib/format";
import type { EstadoCotizacion } from "@/lib/generated/prisma/enums";
import { cn } from "@/lib/utils";

const ESTADO: Record<EstadoCotizacion, { etiqueta: string; clase: string }> = {
  PENDIENTE: { etiqueta: "En espera", clase: "border-border bg-muted text-muted-foreground" },
  COTIZANDO: { etiqueta: "Cotizando", clase: "border-primary/30 bg-primary/10 text-primary" },
  LISTA: { etiqueta: "Lista", clase: "border-success/30 bg-success/10 text-success" },
  ERROR: { etiqueta: "No se pudo", clase: "border-destructive/30 bg-destructive/10 text-destructive" },
  CANCELADA: { etiqueta: "Cancelada", clase: "border-border bg-muted text-muted-foreground" },
};

/** Cada cuánto se revisa si el robot avanzó mientras hay cotizaciones en curso. */
const REFRESCO_MS = 10_000;

const hora = new Intl.DateTimeFormat("es-MX", { dateStyle: "medium", timeStyle: "short", timeZone: "America/Mexico_City" });

/** Qué se cotizó: el auto, o el plan y los asegurados en GMM. */
function titulo(s: SolicitudVista): string {
  if (s.ramo === "GMM") return `GMM ${ETIQUETA_NIVEL[s.datos.plan] ?? s.datos.plan} · ${resumenAsegurados(s.datos.asegurados)}`;
  const v = s.datos.vehiculo;
  return `${v.marca} ${v.modelo} ${v.version} ${v.anio}`;
}

/** Para quién: el nombre del conductor o del titular, o su código postal. */
function quien(s: SolicitudVista): string {
  if (s.ramo === "GMM") return s.datos.asegurados[0]?.nombre ?? `C.P. ${s.datos.codigoPostal}`;
  return s.datos.conductor.nombre ?? `C.P. ${s.datos.conductor.codigoPostal}`;
}

/** Lo que se pidió en GMM (mientras no hay resultado). */
function PedidoGMM({ s }: { s: Extract<SolicitudVista, { ramo: "GMM" }> }) {
  const d = s.datos;
  return (
    <p className="text-xs text-muted-foreground">
      {ETIQUETA_NIVEL[d.plan] ?? d.plan}
      {d.sumaAsegurada !== null && ` · suma asegurada ${formatMoneda(d.sumaAsegurada)}`}
      {d.deducible !== null && ` · deducible ${formatMoneda(d.deducible)}`}
      {d.coaseguro !== null && ` · coaseguro ${d.coaseguro}%`} · {ETIQUETA_FORMA_PAGO[d.formaPago]} · {d.municipio}, {d.estado}
      {d.adicionales.map((x) => ` · ${ADICIONALES_GMM[x] ?? x}`)}
    </p>
  );
}

/** Lo que se pidió en autos (mientras no hay resultado). */
function PedidoAuto({ k, formaPago }: { k: Extract<SolicitudVista, { ramo: "AUTOS" }>["datos"]["coberturas"]; formaPago: FormaPago }) {
  return (
    <p className="text-xs text-muted-foreground">
      {ETIQUETA_PAQUETE[k.paquete]} · DM {k.deducibleDM}% · RT {k.deducibleRT}%
      {k.responsabilidadCivil !== null && ` · RC $${formatNumero(k.responsabilidadCivil)}`}
      {k.bonificacionMaxima && " · bonificación máxima"} · {ETIQUETA_FORMA_PAGO[formaPago]}
      {k.rcDanosOcupantes !== null && ` · RC ocupantes $${formatNumero(k.rcDanosOcupantes)}`}
      {k.rcComplementariaPersonas !== null && ` · RC complementaria $${formatNumero(k.rcComplementariaPersonas)}`}
      {(k.extras ?? []).map((x) => ` · ${EXTRAS[x] ?? x}`)}
    </p>
  );
}

/** Las versiones que ofreció el portal cuando el robot no supo cuál era: se elige una y vuelve a la fila. */
function ElegirVersion({ s, opciones }: { s: SolicitudVista; opciones: string[] }) {
  const [enviando, startEnvio] = React.useTransition();
  const [elegida, setElegida] = React.useState<string | null>(null);
  const elegir = (version: string) => {
    setElegida(version);
    startEnvio(async () => {
      try {
        const r = await elegirVersionCotizacion(s.id, version);
        if (r.ok) toast.success(`De vuelta en la fila con esa versión de ${nombreAseguradora(s.aseguradora)}`);
        else toast.error(r.error);
      } catch {
        toast.error("Sin conexión. Intenta de nuevo.");
      }
    });
  };
  return (
    <div className="space-y-2 rounded-md border border-primary/30 bg-primary/5 p-3">
      <p className="text-xs font-medium">
        {nombreAseguradora(s.aseguradora)} tiene varias versiones parecidas. Elige la del auto (como viene en la tarjeta de
        circulación o la factura) y se vuelve a cotizar:
      </p>
      <div className="flex flex-col gap-1.5">
        {opciones.map((o) => (
          <Button
            key={o}
            variant="outline"
            size="sm"
            className="h-auto justify-start whitespace-normal py-1.5 text-left text-xs"
            disabled={enviando}
            onClick={() => elegir(o)}
          >
            {enviando && elegida === o ? <Loader2 className="animate-spin" /> : <RotateCcw />}
            {o}
          </Button>
        ))}
      </div>
      <p className="text-[11px] text-muted-foreground">
        ¿No está la correcta? Usa «Corregir» para cambiar la versión u otro dato y volver a cotizar.
      </p>
    </div>
  );
}

function Detalle({ s }: { s: SolicitudVista }) {
  const r = s.resultado;
  const versiones = s.ramo === "AUTOS" && s.estado === "ERROR" ? opcionesDeVersion(s.error) : null;
  return (
    <div className="space-y-4 border-t px-4 py-4 text-sm">
      {r ? (
        <>
          <div className="flex flex-wrap gap-x-6 gap-y-1 text-xs text-muted-foreground">
            {r.numeroCotizacion && <span>Cotización {nombreAseguradora(s.aseguradora)}: <b className="text-foreground">{r.numeroCotizacion}</b></span>}
            {r.sumaAseguradaVehiculo !== null && s.ramo === "AUTOS" && <span>Suma asegurada del auto: {formatMoneda(r.sumaAseguradaVehiculo)}</span>}
            {r.bonificacion !== null && <span>Bonificación técnica: {r.bonificacion}%</span>}
          </div>
          {r.coberturas.length > 0 && (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[480px] text-xs">
                <thead className="text-left text-muted-foreground">
                  <tr>
                    <th className="py-1 pr-3 font-normal">{s.ramo === "GMM" ? "Asegurado o cobertura" : "Cobertura"}</th>
                    <th className="py-1 pr-3 font-normal">Suma asegurada</th>
                    <th className="py-1 pr-3 font-normal">Deducible</th>
                    <th className="py-1 text-right font-normal">Prima</th>
                  </tr>
                </thead>
                <tbody>
                  {r.coberturas.map((c) => (
                    <tr key={c.cobertura} className="border-t">
                      <td className="py-1.5 pr-3">{c.cobertura}</td>
                      <td className="py-1.5 pr-3">{c.sumaAsegurada ?? "—"}</td>
                      <td className="py-1.5 pr-3">{c.deducible ?? "—"}</td>
                      <td className="py-1.5 text-right tabular-nums">{c.prima === null ? "—" : formatMoneda(c.prima)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <dl className="grid gap-x-6 gap-y-1 text-xs sm:grid-cols-2">
            {r.primaNeta !== null && (
              <div className="flex justify-between gap-3"><dt className="text-muted-foreground">Prima neta</dt><dd className="tabular-nums">{formatMoneda(r.primaNeta)}</dd></div>
            )}
            {r.derechoPoliza !== null && (
              <div className="flex justify-between gap-3"><dt className="text-muted-foreground">Derecho de póliza</dt><dd className="tabular-nums">{formatMoneda(r.derechoPoliza)}</dd></div>
            )}
            {r.iva !== null && (
              <div className="flex justify-between gap-3"><dt className="text-muted-foreground">IVA</dt><dd className="tabular-nums">{formatMoneda(r.iva)}</dd></div>
            )}
            {r.otrasFormasPago.map((o) => (
              <div key={o.formaPago} className="flex justify-between gap-3">
                <dt className="text-muted-foreground">{ETIQUETA_FORMA_PAGO[o.formaPago]}</dt>
                <dd className="tabular-nums">{formatMoneda(o.primaTotal)}</dd>
              </div>
            ))}
          </dl>
          {r.avisos.length > 0 && (
            <ul className="space-y-1 rounded-md border border-warning/30 bg-warning/10 p-3 text-xs text-warning">
              {r.avisos.map((a) => (
                <li key={a} className="flex gap-2"><TriangleAlert className="mt-0.5 size-3.5 shrink-0" />{a}</li>
              ))}
            </ul>
          )}
        </>
      ) : s.ramo === "GMM" ? (
        <PedidoGMM s={s} />
      ) : (
        <PedidoAuto k={s.datos.coberturas} formaPago={s.datos.formaPago} />
      )}
      {s.ramo === "AUTOS" && s.datos.vehiculo.tipo && (
        <p className="text-xs text-muted-foreground">
          {ETIQUETA_TIPO_VEHICULO[s.datos.vehiculo.tipo]} · {ETIQUETA_PROCEDENCIA[s.datos.vehiculo.procedencia]} ·{" "}
          {ETIQUETA_VALOR[s.datos.vehiculo.valor]} · {s.datos.tipoPersona === "MORAL" ? "Persona moral" : "Persona física"} · vigencia
          desde {s.datos.vigenciaInicio}
        </p>
      )}
      {(s.tienePdf || r || (!s.grupoId && s.estado !== "COTIZANDO")) && (
        <div className="flex flex-wrap gap-2">
          {!s.grupoId && s.estado !== "COTIZANDO" && (
            <Button asChild variant="outline" size="sm">
              <Link href={enlaceCorregir(s.ramo, s.id)}>
                <PencilLine /> Corregir y volver a cotizar
              </Link>
            </Button>
          )}
          {r && !s.grupoId && (
            <Button asChild variant="outline" size="sm">
              <a href={`/cotizador/${s.id}/comparativo`} download>
                <FileSpreadsheet /> Cotización PDF para el cliente
              </a>
            </Button>
          )}
          {s.tienePdf && (
            <Button asChild variant="outline" size="sm">
              <a href={`/cotizador/${s.id}/pdf?tipo=oficial`} download>
                <FileCheck2 /> PDF oficial de {nombreAseguradora(s.aseguradora)}
              </a>
            </Button>
          )}
        </div>
      )}
      {s.datos.notas && <p className="text-xs"><span className="text-muted-foreground">Extras pedidos: </span>{s.datos.notas}</p>}
      {versiones ? <ElegirVersion s={s} opciones={versiones} /> : s.error && <p className="text-xs text-destructive">{s.error}</p>}
      <p className="text-[11px] text-muted-foreground">
        Precio de la aseguradora al momento de cotizar; puede cambiar al emitir.
        {s.pedidaPor && ` Pedida por ${s.pedidaPor}.`}
      </p>
    </div>
  );
}

/**
 * Descarga del comparativo en PDF de un envío: todas las aseguradoras lado a lado y la recomendada
 * resaltada. El asesor elige cuál recomendar; si no, va la de menor precio.
 */
function BotonComparativo({ solicitudes }: { solicitudes: SolicitudVista[] }) {
  const listas = solicitudes.filter((s) => s.resultado);
  const ruta = `/cotizador/${listas[0].id}/comparativo`;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" size="sm" className="shrink-0">
          <FileSpreadsheet /> Comparativo PDF <ChevronDown />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-72">
        <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">¿Cuál marcamos como recomendada?</DropdownMenuLabel>
        <DropdownMenuItem asChild>
          <a href={ruta} download>
            <Trophy /> La de menor precio
          </a>
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        {listas.map((s) => (
          <DropdownMenuItem key={s.id} asChild>
            <a href={`${ruta}?recomendada=${s.id}`} download className="justify-between">
              <span>{nombreAseguradora(s.aseguradora)}</span>
              <span className="tabular-nums text-muted-foreground">{formatMoneda(s.resultado!.primaTotal)}</span>
            </a>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** La póliza o cotización que el cliente ya tiene, si se subió al pedir la cotización de auto. */
function polizaActualDe(s: SolicitudVista): PolizaActual | null {
  return s.ramo === "AUTOS" ? (s.datos.polizaActual ?? null) : null;
}

/** Renglón del comparativo con lo que el cliente paga hoy (su póliza o la cotización que le dieron). */
function FilaActual({ p }: { p: PolizaActual }) {
  const [abierta, setAbierta] = React.useState(false);
  const nombre = p.tipoDocumento === "POLIZA" ? "Su póliza actual" : "Cotización que le dieron";
  return (
    <div className="border-b border-dashed bg-muted/20">
      <div className="flex flex-wrap items-center gap-3 px-4 py-3">
        <button
          type="button"
          onClick={() => setAbierta(!abierta)}
          className="flex min-w-0 flex-1 items-center gap-3 text-left"
          aria-expanded={abierta}
        >
          <ChevronDown className={cn("size-4 shrink-0 text-muted-foreground transition-transform", abierta && "rotate-180")} />
          <div className="min-w-0">
            <p className="flex items-center gap-2 truncate font-medium">
              <Scale className="size-3.5 shrink-0 text-muted-foreground" />
              {nombre}
              {p.aseguradora && ` · ${p.aseguradora}`}
            </p>
            <p className="truncate text-xs text-muted-foreground">
              {[p.numero && `No. ${p.numero}`, p.paquete, p.finVigencia && `vence el ${p.finVigencia}`].filter(Boolean).join(" · ") ||
                "Referencia para comparar"}
            </p>
          </div>
        </button>
        <span className="text-right">
          <span className="block font-semibold tabular-nums text-muted-foreground">
            {p.primaTotal !== null ? formatMoneda(p.primaTotal) : "Sin precio"}
          </span>
          <span className="block text-[11px] text-muted-foreground">
            {p.formaPago ? ETIQUETA_FORMA_PAGO[p.formaPago] : "Hoy paga"}
          </span>
        </span>
      </div>
      {abierta && p.coberturas.length > 0 && (
        <div className="overflow-x-auto border-t px-4 py-3">
          <table className="w-full min-w-[480px] text-xs">
            <thead className="text-left text-muted-foreground">
              <tr>
                <th className="py-1 pr-3 font-normal">Cobertura (como viene en su documento)</th>
                <th className="py-1 pr-3 font-normal">Suma asegurada</th>
                <th className="py-1 pr-3 font-normal">Deducible</th>
                <th className="py-1 text-right font-normal">Prima</th>
              </tr>
            </thead>
            <tbody>
              {p.coberturas.map((c, i) => (
                <tr key={`${c.cobertura}-${i}`} className="border-t">
                  <td className="py-1.5 pr-3">{c.cobertura}</td>
                  <td className="py-1.5 pr-3">{c.sumaAsegurada ?? "—"}</td>
                  <td className="py-1.5 pr-3">{c.deducible ?? "—"}</td>
                  <td className="py-1.5 text-right tabular-nums">{c.prima === null ? "—" : formatMoneda(c.prima)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="mt-2 text-[11px] text-muted-foreground">
            Nuestras cotizaciones llevan cada cobertura en lo más alto entre esta póliza y nuestro paquete básico.
          </p>
        </div>
      )}
    </div>
  );
}

/** «Ahorra $1,200 (8.5 %)» o «$300 más» contra lo que paga hoy. */
function Ahorro({ actual, s }: { actual: PolizaActual | null; s: SolicitudVista }) {
  const a = ahorroContraActual(actual, s.resultado);
  if (!a) return null;
  return a.monto >= 0 ? (
    <span className="block text-[11px] font-medium text-success">
      Ahorra {formatMoneda(a.monto)} ({a.porcentaje.toLocaleString("es-MX")}%)
    </span>
  ) : (
    <span className="block text-[11px] font-medium text-warning">{formatMoneda(-a.monto)} más que hoy</span>
  );
}

/**
 * Por qué una cotización en espera no avanza: el robot solo toma las de los portales donde tiene sesión.
 * Si el de esta aseguradora está fuera, se dice qué falta (p. ej. marcar «No soy un robot»).
 */
function motivoEspera(s: SolicitudVista, portales: Record<string, PortalRobot>): string | null {
  if (s.estado !== "PENDIENTE") return null;
  const p = portales[s.aseguradora];
  if (!p || p.estado !== "FUERA") return null;
  return `No avanza: el robot no tiene sesión en ${nombreAseguradora(s.aseguradora)}. ${p.mensaje ?? "Hay que entrar al portal en la ventana del robot."}`;
}

export function ListaCotizaciones({
  solicitudes,
  portales = {},
}: {
  solicitudes: SolicitudVista[];
  /** Cómo ve el robot cada portal, para explicar las cotizaciones que se quedan en espera. */
  portales?: Record<string, PortalRobot>;
}) {
  const router = useRouter();
  const [abierta, setAbierta] = React.useState<string | null>(null);
  const [ocupada, setOcupada] = React.useState<string | null>(null);
  const enCurso = solicitudes.some((s) => s.estado === "PENDIENTE" || s.estado === "COTIZANDO");
  const grupos = React.useMemo(() => agruparSolicitudes(solicitudes), [solicitudes]);

  // Mientras el robot trabaja, la lista se actualiza sola.
  React.useEffect(() => {
    if (!enCurso) return;
    const t = setInterval(() => router.refresh(), REFRESCO_MS);
    return () => clearInterval(t);
  }, [enCurso, router]);

  async function accion(id: string, fn: (id: string) => Promise<{ ok: boolean; error?: string }>, listo: string) {
    setOcupada(id);
    try {
      const r = await fn(id);
      if (r.ok) toast.success(listo);
      else toast.error(r.error ?? "No se pudo.");
    } catch {
      toast.error("Sin conexión. Intenta de nuevo.");
    } finally {
      setOcupada(null);
    }
  }

  /** Renglón de una solicitud. En un comparativo el título es la aseguradora (el auto va arriba). */
  const fila = (s: SolicitudVista, enGrupo: boolean, mejor: boolean, actual: PolizaActual | null = null) => {
    const faltaVersion = s.ramo === "AUTOS" && s.estado === "ERROR" && opcionesDeVersion(s.error) !== null;
    const est = faltaVersion ? { etiqueta: "Elige la versión", clase: "border-warning/30 bg-warning/10 text-warning" } : ESTADO[s.estado];
    const abiertaEsta = abierta === s.id;
    return (
      <div key={s.id} className={cn(!enGrupo && "rounded-lg border", enGrupo && "border-t first:border-t-0")}>
        <div className="flex flex-wrap items-center gap-3 px-4 py-3">
          <button
            type="button"
            onClick={() => setAbierta(abiertaEsta ? null : s.id)}
            className="flex min-w-0 flex-1 items-center gap-3 text-left"
            aria-expanded={abiertaEsta}
          >
            <ChevronDown className={cn("size-4 shrink-0 text-muted-foreground transition-transform", abiertaEsta && "rotate-180")} />
            <div className="min-w-0">
              <p className="flex items-center gap-2 truncate font-medium">
                {enGrupo ? nombreAseguradora(s.aseguradora) : titulo(s)}
                {mejor && (
                  <Badge variant="outline" className="gap-1 border-success/30 bg-success/10 text-success">
                    <Trophy className="size-3" /> Más barata
                  </Badge>
                )}
              </p>
              {!enGrupo && (
                <p className="truncate text-xs text-muted-foreground">
                  {nombreAseguradora(s.aseguradora)} · {quien(s)} ·{" "}
                  {hora.format(new Date(s.createdAt))}
                </p>
              )}
              {motivoEspera(s, portales) && <p className="text-xs text-warning">{motivoEspera(s, portales)}</p>}
            </div>
          </button>
          <div className="flex items-center gap-2">
            {s.resultado && (
              <span className="text-right">
                <span className="block font-semibold tabular-nums">{formatMoneda(s.resultado.primaTotal)}</span>
                <span className="block text-[11px] text-muted-foreground">{ETIQUETA_FORMA_PAGO[s.resultado.formaPago]}</span>
                <Ahorro actual={actual} s={s} />
              </span>
            )}
            {s.resultado && !enGrupo && (
              // Sola (sin comparativo arriba): el mismo PDF con la marca, con una sola opción.
              <Button asChild variant="ghost" size="icon-sm" title="Cotización PDF para el cliente">
                <a href={`/cotizador/${s.id}/comparativo`} download aria-label={`Descargar la cotización de ${nombreAseguradora(s.aseguradora)} en PDF`}>
                  <FileSpreadsheet />
                </a>
              </Button>
            )}
            {s.tienePdf && (
              <Button asChild variant="ghost" size="icon-sm" title={`PDF oficial de ${nombreAseguradora(s.aseguradora)}`}>
                <a href={`/cotizador/${s.id}/pdf?tipo=oficial`} download aria-label={`Descargar el PDF oficial de ${nombreAseguradora(s.aseguradora)}`}>
                  <FileCheck2 />
                </a>
              </Button>
            )}
            <Badge variant="outline" className={cn("gap-1", est.clase)}>
              {s.estado === "COTIZANDO" && <Loader2 className="size-3 animate-spin" />}
              {s.estado === "PENDIENTE" && <Clock className="size-3" />}
              {est.etiqueta}
            </Badge>
            {(s.estado === "PENDIENTE" || s.estado === "COTIZANDO") && (
              <Button
                variant="ghost"
                size="icon-sm"
                title="Cancelar"
                disabled={ocupada === s.id}
                onClick={() => accion(s.id, cancelarSolicitudCotizacion, "Cotización cancelada")}
              >
                <Ban />
              </Button>
            )}
            {(s.estado === "ERROR" || s.estado === "CANCELADA") && (
              <Button
                variant="ghost"
                size="icon-sm"
                title="Volver a intentar"
                disabled={ocupada === s.id}
                onClick={() => accion(s.id, reintentarSolicitudCotizacion, "De vuelta en la fila")}
              >
                <RotateCcw />
              </Button>
            )}
          </div>
        </div>
        {abiertaEsta && <Detalle s={s} />}
      </div>
    );
  };

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between gap-3">
        <CardTitle className="text-base">Cotizaciones</CardTitle>
        {enCurso && (
          <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <Loader2 className="size-3.5 animate-spin" /> Se actualiza sola
          </span>
        )}
      </CardHeader>
      <CardContent className="space-y-2">
        {solicitudes.length === 0 ? (
          <div className="flex flex-col items-center gap-2 py-10 text-center text-sm text-muted-foreground">
            <Bot className="size-7 text-primary" />
            Todavía no hay cotizaciones de este ramo. Llena el formulario y el robot de la oficina la hará en el portal.
          </div>
        ) : (
          grupos.map((g) => {
            const primera = g.solicitudes[0];
            const actual = polizaActualDe(primera);
            if (g.solicitudes.length === 1 && !actual) return fila(primera, false, false);
            const listas = g.solicitudes.filter((s) => s.resultado).length;
            return (
              <div key={g.clave} className="rounded-lg border">
                <div className="flex flex-wrap items-start gap-3 bg-muted/40 px-4 py-3">
                  <Layers className="mt-0.5 size-4 shrink-0 text-primary" />
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-medium">{titulo(primera)}</p>
                    <p className="truncate text-xs text-muted-foreground">
                      {actual ? "Comparativo contra su póliza" : "Comparativo"} · {listas} de {g.solicitudes.length} listas ·{" "}
                      {quien(primera)} ·{" "}
                      {hora.format(new Date(primera.createdAt))}
                    </p>
                  </div>
                  <div className="flex shrink-0 flex-wrap gap-2">
                    {!g.solicitudes.every((s) => s.estado === "COTIZANDO") && (
                      <Button asChild variant="ghost" size="sm" title="Cambiar los datos y volver a cotizar">
                        <Link href={enlaceCorregir(primera.ramo, primera.id)}>
                          <PencilLine /> Corregir
                        </Link>
                      </Button>
                    )}
                    {listas >= 1 && <BotonComparativo solicitudes={g.solicitudes} />}
                  </div>
                </div>
                {actual && <FilaActual p={actual} />}
                {g.solicitudes.map((s, i) => fila(s, true, i === 0 && listas > 1 && s.resultado !== null, actual))}
              </div>
            );
          })
        )}
      </CardContent>
    </Card>
  );
}
