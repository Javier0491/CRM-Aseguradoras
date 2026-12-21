"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Loader2, Plus, RotateCcw, Send, Trash2, TriangleAlert, X } from "lucide-react";
import { toast } from "sonner";

import { Campo, Opciones } from "@/components/cotizador/formulario-cotizacion";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { crearSolicitudCotizacion, recotizarSolicitudes } from "@/lib/cotizador/actions";
import type { AseguradoraDelRamo } from "@/lib/cotizador/aseguradoras";
import {
  ADICIONALES_GMM,
  ASEGURADORAS_GMM,
  COASEGUROS,
  ESTADOS_MX,
  ETIQUETA_NIVEL,
  ETIQUETA_PARENTESCO,
  GMM_PREDETERMINADO,
  MAX_ASEGURADOS,
  NIVELES_PLAN,
  type AdicionalGMM,
  type DatosCotizacionGMM,
  type EstadoMx,
  type NivelPlan,
  type Parentesco,
} from "@/lib/cotizador/gmm";
import { edadEn, ETIQUETA_FORMA_PAGO, FORMAS_PAGO, type FormaPago } from "@/lib/cotizador/reglas";
import { formatNumero } from "@/lib/format";
import { cn } from "@/lib/utils";

const RECOMENDADA = "portal";
const millones = (...m: number[]) => m.map((x) => x * 1_000_000);
const miles = (...m: number[]) => m.map((x) => x * 1_000);
// Sumas y deducibles comunes; el robot toma la opción más cercana de cada portal y avisa si no es igual.
const SUMAS = millones(1, 2, 3, 5, 7, 10, 20, 30, 50, 80);
const DEDUCIBLES = miles(10, 12.5, 20, 25, 30, 40, 50, 75, 100);

type AseguradoForm = { parentesco: Parentesco; nombre: string; fechaNacimiento: string; sexo: "H" | "M" | "" };
const titularVacio: AseguradoForm = { parentesco: "TITULAR", nombre: "", fechaNacimiento: "", sexo: "" };

const opcionMonto = (valores: number[], etiquetaPortal: string) => [
  { valor: RECOMENDADA, etiqueta: etiquetaPortal },
  ...valores.map((m) => ({ valor: String(m), etiqueta: `$${formatNumero(m)}` })),
];

/** Formulario de Gastos Médicos Mayores: asegurados, domicilio, plan y coberturas. */
/** Una cotización de GMM ya pedida que se abre en el formulario para corregirla y volver a cotizarla. */
export type CorreccionGMM = { id: string; datos: DatosCotizacionGMM; aseguradoras: string[] };

const monto = (n: number | null) => (n === null ? RECOMENDADA : String(n));

/**
 * Formulario de Gastos Médicos Mayores: asegurados, domicilio, plan y coberturas. Con `correccion` abre
 * los datos de una ya pedida y, al enviar, la vuelve a cotizar en su mismo comparativo.
 */
export function FormularioGMM({
  hoy,
  aseguradoras: opciones,
  correccion = null,
}: {
  hoy: string;
  aseguradoras: AseguradoraDelRamo[];
  correccion?: CorreccionGMM | null;
}) {
  const router = useRouter();
  const d = correccion?.datos;
  const [marcadas, setAseguradoras] = React.useState<string[]>(() =>
    correccion ? correccion.aseguradoras : opciones.filter((a) => a.canal === "ROBOT").map((a) => a.clave)
  );
  const aseguradoras = marcadas.filter((k) => opciones.some((a) => a.clave === k && a.canal === "ROBOT"));
  const [asegurados, setAsegurados] = React.useState<AseguradoForm[]>(() =>
    d ? d.asegurados.map((a) => ({ parentesco: a.parentesco, nombre: a.nombre ?? "", fechaNacimiento: a.fechaNacimiento, sexo: a.sexo ?? "" })) : [titularVacio]
  );
  const [codigoPostal, setCodigoPostal] = React.useState(d?.codigoPostal ?? "");
  const [estado, setEstado] = React.useState<EstadoMx | "">(d?.estado ?? "");
  const [municipio, setMunicipio] = React.useState(d?.municipio ?? "");
  const [plan, setPlan] = React.useState<NivelPlan>(d?.plan ?? GMM_PREDETERMINADO.plan);
  const [sumaAsegurada, setSuma] = React.useState<string>(d ? monto(d.sumaAsegurada) : RECOMENDADA);
  const [deducible, setDeducible] = React.useState<string>(d ? monto(d.deducible) : RECOMENDADA);
  const [coaseguro, setCoaseguro] = React.useState<string>(d ? monto(d.coaseguro) : String(GMM_PREDETERMINADO.coaseguro));
  const [adicionales, setAdicionales] = React.useState<AdicionalGMM[]>(d?.adicionales ?? []);
  const [formaPago, setFormaPago] = React.useState<FormaPago>(d?.formaPago ?? GMM_PREDETERMINADO.formaPago);
  const [notas, setNotas] = React.useState(d?.notas ?? "");
  const [error, setError] = React.useState<string | null>(null);
  const [enviando, startEnvio] = React.useTransition();

  const hayConyuge = asegurados.some((a) => a.parentesco === "CONYUGE");
  // Aseguradoras marcadas que no cotizan sin el nombre de cada persona (Plan Seguro).
  const pidenNombre = aseguradoras
    .filter((k): k is keyof typeof ASEGURADORAS_GMM => Object.hasOwn(ASEGURADORAS_GMM, k))
    .filter((k) => ASEGURADORAS_GMM[k].pideNombres)
    .map((k) => ASEGURADORAS_GMM[k].nombre);
  const etiquetaNombre = pidenNombre.length > 0 ? `nombre (lo pide ${pidenNombre.join(" y ")})` : "nombre (opcional)";
  const cambiar = (i: number, campo: keyof AseguradoForm, valor: string) =>
    setAsegurados((x) => x.map((a, j) => (j === i ? { ...a, [campo]: valor } : a)));
  const agregar = (parentesco: Parentesco) =>
    setAsegurados((x) => (x.length >= MAX_ASEGURADOS ? x : [...x, { parentesco, nombre: "", fechaNacimiento: "", sexo: "" }]));

  function enviar(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    startEnvio(async () => {
      const r = await (correccion ? recotizarSolicitudes : crearSolicitudCotizacion)({
        ...(correccion ? { corregir: correccion.id } : {}),
        ramo: "GMM",
        aseguradoras,
        asegurados: asegurados.map((a) => ({ ...a, sexo: a.sexo || null })),
        codigoPostal,
        estado,
        municipio,
        plan,
        sumaAsegurada: sumaAsegurada === RECOMENDADA ? null : Number(sumaAsegurada),
        deducible: deducible === RECOMENDADA ? null : Number(deducible),
        coaseguro: coaseguro === RECOMENDADA ? null : Number(coaseguro),
        adicionales,
        formaPago,
        notas,
      });
      if (!r.ok) {
        setError(r.error);
        return;
      }
      const nombres = opciones.filter((a) => aseguradoras.includes(a.clave)).map((a) => a.nombre);
      toast.success(
        correccion ? "Se vuelve a cotizar con los datos corregidos" : nombres.length > 1 ? `Enviada a ${nombres.length} aseguradoras` : "Cotización enviada al robot",
        { description: `Gastos médicos en ${nombres.join(", ")}.` }
      );
      if (correccion) {
        router.replace("/cotizador?ramo=gmm", { scroll: false });
        return;
      }
      setAsegurados([titularVacio]);
      setAdicionales([]);
      setNotas("");
    });
  }

  return (
    <Card id="formulario" className={cn("scroll-mt-4", correccion && "border-primary/50")}>
      <CardHeader>
        <CardTitle className="text-base">{correccion ? "Corregir y volver a cotizar" : "Nueva cotización de gastos médicos"}</CardTitle>
        <CardDescription>
          {correccion
            ? "Estos son los datos con que se pidió. Cambia lo que haga falta y se vuelve a cotizar en el mismo comparativo: las aseguradoras marcadas se cotizan de nuevo y las demás se quedan como están."
            : "Captura a cada asegurado con su fecha de nacimiento y sexo (de ahí sale la edad que piden las aseguradoras), el domicilio del titular y el plan."}
        </CardDescription>
        {correccion && (
          <Button asChild variant="outline" size="sm" className="w-fit">
            <Link href="/cotizador?ramo=gmm" scroll={false}>
              <X /> No corregir, hacer una nueva
            </Link>
          </Button>
        )}
      </CardHeader>
      <CardContent>
        <form onSubmit={enviar} className="space-y-6" noValidate>
          <fieldset className="space-y-3">
            <legend className="text-sm font-medium">Asegurados</legend>
            {asegurados.map((a, i) => {
              const edad = a.fechaNacimiento ? edadEn(a.fechaNacimiento, hoy) : null;
              return (
                <div key={i} className="grid items-end gap-3 rounded-lg border p-3 sm:grid-cols-[minmax(0,2fr)_minmax(0,1.3fr)_minmax(0,1fr)_auto]">
                  <Campo id={`gmm-nombre-${i}`} etiqueta={`${ETIQUETA_PARENTESCO[a.parentesco]} · ${etiquetaNombre}`}>
                    <Input id={`gmm-nombre-${i}`} value={a.nombre} onChange={(e) => cambiar(i, "nombre", e.target.value)} />
                  </Campo>
                  <Campo id={`gmm-fn-${i}`} etiqueta={edad !== null && edad >= 0 ? `Nacimiento (${edad} años)` : "Fecha de nacimiento"}>
                    <Input id={`gmm-fn-${i}`} type="date" max={hoy} value={a.fechaNacimiento} onChange={(e) => cambiar(i, "fechaNacimiento", e.target.value)} />
                  </Campo>
                  <Campo id={`gmm-sexo-${i}`} etiqueta="Sexo">
                    <Opciones
                      id={`gmm-sexo-${i}`}
                      valor={a.sexo || "-"}
                      onChange={(s) => cambiar(i, "sexo", s === "-" ? "" : s)}
                      opciones={[
                        ...(a.sexo ? [] : [{ valor: "-", etiqueta: "Elige" }]),
                        { valor: "H", etiqueta: "Hombre" },
                        { valor: "M", etiqueta: "Mujer" },
                      ]}
                    />
                  </Campo>
                  {i === 0 ? (
                    <span className="hidden w-9 sm:block" />
                  ) : (
                    <Button type="button" variant="ghost" size="icon" title="Quitar" onClick={() => setAsegurados((x) => x.filter((_, j) => j !== i))}>
                      <Trash2 />
                    </Button>
                  )}
                </div>
              );
            })}
            <div className="flex flex-wrap gap-2">
              {!hayConyuge && (
                <Button type="button" variant="outline" size="sm" onClick={() => agregar("CONYUGE")} disabled={asegurados.length >= MAX_ASEGURADOS}>
                  <Plus /> Cónyuge
                </Button>
              )}
              <Button type="button" variant="outline" size="sm" onClick={() => agregar("HIJO")} disabled={asegurados.length >= MAX_ASEGURADOS}>
                <Plus /> Hijo(a)
              </Button>
            </div>
          </fieldset>

          <fieldset className="space-y-3">
            <legend className="text-sm font-medium">Domicilio del titular</legend>
            <div className="grid gap-3 sm:grid-cols-3">
              <Campo id="gmm-cp" etiqueta="Código postal">
                <Input id="gmm-cp" inputMode="numeric" maxLength={5} value={codigoPostal} onChange={(e) => setCodigoPostal(e.target.value.replace(/\D/g, ""))} />
              </Campo>
              <Campo id="gmm-estado" etiqueta="Estado">
                <Opciones
                  id="gmm-estado"
                  valor={estado || "-"}
                  onChange={(s) => setEstado(s === "-" ? "" : (s as EstadoMx))}
                  opciones={[...(estado ? [] : [{ valor: "-", etiqueta: "Elige" }]), ...ESTADOS_MX.map((x) => ({ valor: x, etiqueta: x }))]}
                />
              </Campo>
              <Campo id="gmm-municipio" etiqueta="Municipio">
                <Input id="gmm-municipio" value={municipio} onChange={(e) => setMunicipio(e.target.value)} placeholder="Ej. ZAPOPAN" />
              </Campo>
            </div>
          </fieldset>

          <fieldset className="space-y-3">
            <legend className="text-sm font-medium">Plan y coberturas</legend>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              <Campo id="gmm-plan" etiqueta="Nivel del plan" ayuda="Cada aseguradora le pone su nombre; el robot elige el equivalente.">
                <Opciones id="gmm-plan" valor={plan} onChange={setPlan} opciones={NIVELES_PLAN.map((n) => ({ valor: n, etiqueta: ETIQUETA_NIVEL[n] }))} />
              </Campo>
              <Campo id="gmm-suma" etiqueta="Suma asegurada">
                <Opciones id="gmm-suma" valor={sumaAsegurada} onChange={setSuma} opciones={opcionMonto(SUMAS, "La que recomiende la aseguradora")} />
              </Campo>
              <Campo id="gmm-deducible" etiqueta="Deducible">
                <Opciones id="gmm-deducible" valor={deducible} onChange={setDeducible} opciones={opcionMonto(DEDUCIBLES, "El que recomiende la aseguradora")} />
              </Campo>
              <Campo id="gmm-coaseguro" etiqueta="Coaseguro">
                <Opciones
                  id="gmm-coaseguro"
                  valor={coaseguro}
                  onChange={setCoaseguro}
                  opciones={[{ valor: RECOMENDADA, etiqueta: "El de la aseguradora" }, ...COASEGUROS.map((c) => ({ valor: String(c), etiqueta: `${c}%` }))]}
                />
              </Campo>
              <Campo id="gmm-pago" etiqueta="Forma de pago">
                <Opciones id="gmm-pago" valor={formaPago} onChange={setFormaPago} opciones={FORMAS_PAGO.map((f) => ({ valor: f, etiqueta: ETIQUETA_FORMA_PAGO[f] }))} />
              </Campo>
            </div>
            <div className="grid gap-x-4 gap-y-2 sm:grid-cols-2">
              {(Object.keys(ADICIONALES_GMM) as AdicionalGMM[]).map((x) => (
                <label key={x} className="flex items-start gap-2 text-sm">
                  <input
                    type="checkbox"
                    className="mt-0.5 size-4 shrink-0 accent-primary"
                    checked={adicionales.includes(x)}
                    onChange={(e) => setAdicionales((y) => (e.target.checked ? [...y, x] : y.filter((z) => z !== x)))}
                  />
                  {ADICIONALES_GMM[x]}
                </label>
              ))}
            </div>
            <Campo id="gmm-notas" etiqueta="¿Qué más se necesita?">
              <Textarea
                id="gmm-notas"
                rows={2}
                maxLength={500}
                value={notas}
                onChange={(e) => setNotas(e.target.value)}
                placeholder="Ej. comparar también con deducible de $20,000; el titular tiene diabetes controlada"
              />
            </Campo>
          </fieldset>

          <fieldset className="space-y-3">
            <legend className="text-sm font-medium">
              Aseguradoras <span className="font-normal text-muted-foreground">(se cotiza en todas las que marques y se comparan juntas)</span>
            </legend>
            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {opciones.map((a) => {
                const disponible = a.canal === "ROBOT";
                const marcada = aseguradoras.includes(a.clave);
                return (
                  <label
                    key={a.clave}
                    className={cn(
                      "flex items-center gap-2 rounded-md border px-3 py-2 text-sm",
                      marcada && "border-primary/40 bg-primary/5",
                      !disponible && "cursor-not-allowed opacity-60"
                    )}
                  >
                    <input
                      type="checkbox"
                      className="size-4 shrink-0 accent-primary"
                      disabled={!disponible}
                      checked={marcada}
                      onChange={(e) => setAseguradoras((x) => (e.target.checked ? [...x, a.clave] : x.filter((y) => y !== a.clave)))}
                    />
                    <span className="min-w-0 flex-1 truncate">{a.nombre}</span>
                    <span className="shrink-0 text-[11px] text-muted-foreground">
                      {a.apagada ? "Apagada" : a.canal === "API" ? "API (pronto)" : a.canal === "ROBOT" ? "Robot" : "Próximamente"}
                    </span>
                  </label>
                );
              })}
            </div>
          </fieldset>

          {error && (
            <Alert variant="destructive">
              <TriangleAlert />
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          )}

          <div className="flex justify-end">
            <Button type="submit" disabled={enviando || aseguradoras.length === 0}>
              {enviando ? <Loader2 className="animate-spin" /> : correccion ? <RotateCcw /> : <Send />}
              {correccion
                ? `Volver a cotizar${aseguradoras.length > 1 ? ` en ${aseguradoras.length} aseguradoras` : ""}`
                : aseguradoras.length > 1
                  ? `Cotizar en ${aseguradoras.length} aseguradoras`
                  : "Enviar a cotizar"}
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}
