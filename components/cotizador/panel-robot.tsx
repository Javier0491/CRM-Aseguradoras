"use client";

import * as React from "react";
import { Bot, Check, Copy, Download, KeyRound, Loader2 } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { generarLlaveRobot, revocarLlaveRobot } from "@/lib/cotizador/actions";
import type { EstadoRobot } from "@/lib/cotizador/queries";
import { MINUTOS_ROBOT_ACTIVO } from "@/lib/cotizador/reglas";
import { cn } from "@/lib/utils";

function haceCuanto(min: number) {
  if (min < 1) return "hace un momento";
  if (min < 60) return `hace ${min} min`;
  const h = Math.round(min / 60);
  return h < 48 ? `hace ${h} h` : `hace ${Math.round(h / 24)} días`;
}

/**
 * Estado del robot de la oficina. El superadmin ve el panel completo (descarga y llave); los demás roles,
 * solo una línea discreta con si está encendido, para que no les estorbe.
 */
export function PanelRobot({ estado, esSuperadmin }: { estado: EstadoRobot; esSuperadmin: boolean }) {
  const [llave, setLlave] = React.useState<string | null>(null);
  const [copiada, setCopiada] = React.useState(false);
  const [ocupado, startTransition] = React.useTransition();

  const min = estado.minutosDesdeVisto;
  const activo = min !== null && min < MINUTOS_ROBOT_ACTIVO;
  const texto = !estado.configurado
    ? "Sin configurar: el superadmin debe generar la llave del robot."
    : min === null
      ? "Llave lista, pero el robot todavía no se ha conectado."
      : activo
        ? `Encendido · revisó la fila ${haceCuanto(min)}`
        : `Parece apagado · última vez ${haceCuanto(min)}. Las cotizaciones esperan hasta que vuelva.`;

  function generar() {
    if (estado.configurado && !window.confirm("La llave actual dejará de servir y habrá que poner la nueva en la computadora del robot. ¿Continuar?")) {
      return;
    }
    startTransition(async () => {
      const r = await generarLlaveRobot();
      if (r.ok) {
        setLlave(r.llave);
        setCopiada(false);
      } else toast.error(r.error);
    });
  }

  function revocar() {
    if (!window.confirm("El robot dejará de poder cotizar hasta que generes una llave nueva. ¿Revocar?")) return;
    startTransition(async () => {
      const r = await revocarLlaveRobot();
      if (r.ok) toast.success("Llave revocada");
      else toast.error(r.error);
    });
  }

  async function copiar() {
    if (!llave) return;
    try {
      await navigator.clipboard.writeText(llave);
      setCopiada(true);
    } catch {
      toast.error("No se pudo copiar: selecciónala y cópiala a mano.");
    }
  }

  const punto = activo ? "bg-success" : estado.configurado ? "bg-warning" : "bg-muted-foreground";

  if (!esSuperadmin) {
    return (
      <p className="flex items-center gap-2 text-xs text-muted-foreground">
        <span aria-hidden className={cn("size-2 shrink-0 rounded-full", punto)} />
        <span>
          Robot cotizador: {activo ? "encendido" : estado.configurado ? "apagado; las cotizaciones esperan a que vuelva" : "sin configurar"}
        </span>
      </p>
    );
  }

  return (
    <div className="flex flex-wrap items-center gap-3 rounded-lg border px-4 py-3">
      <span className="relative flex size-9 shrink-0 items-center justify-center rounded-md border bg-background text-primary">
        <Bot className="size-4" />
        <span aria-hidden className={cn("absolute -top-0.5 -right-0.5 size-2.5 rounded-full ring-2 ring-background", punto)} />
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium">Robot cotizador</p>
        <p className="text-xs text-muted-foreground">{texto}</p>
      </div>
      {esSuperadmin && (
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" size="sm" asChild>
            <a href="/cotizador/robot/descargar" title="Para la computadora de la oficina: Windows y Google Chrome">
              <Download />
              Descargar robot
            </a>
          </Button>
          {estado.configurado && (
            <Button variant="ghost" size="sm" disabled={ocupado} onClick={revocar}>
              Revocar llave
            </Button>
          )}
          <Button variant="outline" size="sm" disabled={ocupado} onClick={generar}>
            {ocupado ? <Loader2 className="animate-spin" /> : <KeyRound />}
            {estado.configurado ? "Generar llave nueva" : "Generar llave"}
          </Button>
        </div>
      )}

      <Dialog open={llave !== null} onOpenChange={(v) => !v && setLlave(null)}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Llave del robot cotizador</DialogTitle>
            <DialogDescription>
              Cópiala ahora: no se vuelve a mostrar. En la computadora de la oficina, descarga el robot, dale doble clic
              a «Iniciar robot» y pégala cuando la pida. No la mandes por WhatsApp ni la pegues en otro lado.
            </DialogDescription>
          </DialogHeader>
          <p className="rounded-md border bg-muted/50 p-3 font-mono text-xs break-all select-all">{llave}</p>
          <DialogFooter>
            <DialogClose asChild>
              <Button variant="ghost">Cerrar</Button>
            </DialogClose>
            <Button onClick={copiar}>
              {copiada ? <Check /> : <Copy />}
              {copiada ? "Copiada" : "Copiar llave"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
