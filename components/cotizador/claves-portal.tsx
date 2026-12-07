"use client";

import * as React from "react";
import { KeyRound, Loader2, ShieldCheck, Trash2 } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { borrarClavesPortal, guardarClavesPortal } from "@/lib/cotizador/actions";
import type { ClavesGuardadas } from "@/lib/cotizador/queries";
import type { CampoClave, LlavePublicaRobot } from "@/lib/cotizador/reglas";
import { cerrarClaves } from "@/lib/cotizador/sobre-claves";
import { formatFecha } from "@/lib/format";
import { cn } from "@/lib/utils";

/**
 * Conexiones → «Claves» de un portal (solo ADMIN). El administrador escribe el usuario y la contraseña del
 * portal; este navegador los cierra con la llave pública del robot y solo entonces se envían. ZenSecure
 * guarda el sobre cerrado y nadie los vuelve a ver: solo se reemplazan o se borran.
 */
export function ClavesPortal({
  aseguradora,
  nombre,
  campos,
  llavePublica,
  guardadas,
}: {
  aseguradora: string;
  nombre: string;
  /** Lo que pide la entrada del portal (lo dice el robot); vacío si no sabe entrar solo. */
  campos: CampoClave[];
  llavePublica: LlavePublicaRobot | null;
  guardadas: ClavesGuardadas | null;
}) {
  const [abierto, setAbierto] = React.useState(false);
  const [valores, setValores] = React.useState<Record<string, string>>({});
  const [autorizo, setAutorizo] = React.useState(false);
  const [ocupado, setOcupado] = React.useState<"guardar" | "borrar" | null>(null);

  const disponible = Boolean(llavePublica) && campos.length > 0;
  const motivo = !llavePublica
    ? "Prende el robot (versión 1.2.0 o más nueva) para poder guardar claves"
    : campos.length === 0
      ? "El robot todavía no sabe entrar solo a este portal"
      : undefined;

  function abrir(v: boolean) {
    setAbierto(v);
    if (!v) {
      setValores({});
      setAutorizo(false);
    }
  }

  async function guardar(e: React.FormEvent) {
    e.preventDefault();
    if (!llavePublica) return;
    const faltan = campos.filter((c) => !c.opcional && !c.opciones && !valores[c.clave]?.trim());
    if (faltan.length) return toast.error(`Falta: ${faltan.map((c) => c.etiqueta).join(", ")}.`);
    if (!autorizo) return toast.error("Marca la casilla de autorización para guardar.");
    const datos: Record<string, string> = {};
    for (const c of campos) {
      const v = c.opciones ? (valores[c.clave] ?? c.opciones[0]) : (valores[c.clave] ?? "").trim();
      if (v) datos[c.clave] = c.secreta ? (valores[c.clave] ?? "") : v;
    }
    setOcupado("guardar");
    try {
      const sobre = await cerrarClaves(datos, llavePublica, aseguradora);
      const r = await guardarClavesPortal(aseguradora, sobre, true);
      if (!r.ok) return void toast.error(r.error);
      toast.success(`Claves de ${nombre} guardadas. El robot las recibe en unos 2 minutos.`);
      abrir(false);
    } catch (err) {
      toast.error(err instanceof Error && /navegador/.test(err.message) ? err.message : "No se pudieron guardar. Intenta de nuevo.");
    } finally {
      setOcupado(null);
    }
  }

  async function borrar() {
    setOcupado("borrar");
    try {
      const r = await borrarClavesPortal(aseguradora);
      if (!r.ok) return void toast.error(r.error);
      toast.success(`Se borraron las claves de ${nombre}. El robot también las borra en unos 2 minutos.`);
      abrir(false);
    } catch {
      toast.error("Sin conexión. Intenta de nuevo.");
    } finally {
      setOcupado(null);
    }
  }

  return (
    <>
      <button
        type="button"
        onClick={() => abrir(true)}
        disabled={!disponible}
        title={motivo ?? (guardadas ? (guardadas.vigentes ? "Claves guardadas" : "Hay que volver a capturarlas") : "Guardar claves para que el robot entre solo")}
        className={cn(
          "flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] transition-colors",
          guardadas?.vigentes && "border-success/40 text-success",
          guardadas && !guardadas.vigentes && "border-warning/50 text-warning",
          !guardadas && "text-muted-foreground",
          disponible ? "hover:bg-muted" : "opacity-40"
        )}
      >
        <KeyRound className="size-3" />
        {guardadas ? (guardadas.vigentes ? "Claves ✓" : "Recapturar") : "Claves"}
      </button>

      <Dialog open={abierto} onOpenChange={abrir}>
        <DialogContent className="sm:max-w-md">
          <form onSubmit={guardar} className="grid gap-4">
            <DialogHeader>
              <DialogTitle>Claves de {nombre} para el robot</DialogTitle>
              <DialogDescription>
                El robot las usa para volver a entrar solo cuando el portal cierra la sesión. Se cierran con candado en
                este navegador antes de enviarse: ZenSecure no las puede leer y nadie las vuelve a ver.
              </DialogDescription>
            </DialogHeader>

            {guardadas && (
              <p
                className={cn(
                  "rounded-md border px-3 py-2 text-xs",
                  guardadas.vigentes ? "text-muted-foreground" : "border-warning/50 bg-warning/10 text-warning"
                )}
              >
                {guardadas.vigentes
                  ? `Ya hay claves guardadas (${formatFecha(guardadas.guardadaAt)}${guardadas.guardadaPor ? `, ${guardadas.guardadaPor}` : ""}). Para cambiarlas, escribe las nuevas.`
                  : "El robot cambió de llave (¿se reinstaló?) y ya no puede abrir las claves guardadas: vuelve a capturarlas."}
              </p>
            )}

            {campos.map((c) => (
              <div key={c.clave} className="grid gap-1.5">
                <Label htmlFor={`clave-${aseguradora}-${c.clave}`}>{c.etiqueta}</Label>
                {c.opciones ? (
                  <Select value={valores[c.clave] ?? c.opciones[0]} onValueChange={(v) => setValores((x) => ({ ...x, [c.clave]: v }))}>
                    <SelectTrigger id={`clave-${aseguradora}-${c.clave}`} className="w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {c.opciones.map((o) => (
                        <SelectItem key={o} value={o}>
                          {o}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                ) : (
                  <Input
                    id={`clave-${aseguradora}-${c.clave}`}
                    type={c.secreta ? "password" : "text"}
                    autoComplete={c.secreta ? "new-password" : "off"}
                    spellCheck={false}
                    value={valores[c.clave] ?? ""}
                    onChange={(e) => setValores((x) => ({ ...x, [c.clave]: e.target.value }))}
                  />
                )}
              </div>
            ))}

            <label className="flex items-start gap-2 text-xs text-muted-foreground">
              <input
                type="checkbox"
                className="mt-0.5 size-4 shrink-0 accent-[var(--primary)]"
                checked={autorizo}
                onChange={(e) => setAutorizo(e.target.checked)}
              />
              <span>
                Autorizo que el robot de ZenSecure use estas claves <strong>solo para cotizar</strong> en {nombre}: nunca
                para emitir, pagar ni cambiar nada en el portal.
              </span>
            </label>

            <DialogFooter className="gap-2 sm:justify-between">
              {guardadas ? (
                <Button type="button" variant="ghost" size="sm" onClick={borrar} disabled={ocupado !== null}>
                  {ocupado === "borrar" ? <Loader2 className="size-4 animate-spin" /> : <Trash2 className="size-4" />}
                  Borrar claves
                </Button>
              ) : (
                <span />
              )}
              <Button type="submit" size="sm" disabled={ocupado !== null}>
                {ocupado === "guardar" ? <Loader2 className="size-4 animate-spin" /> : <ShieldCheck className="size-4" />}
                Guardar con candado
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
