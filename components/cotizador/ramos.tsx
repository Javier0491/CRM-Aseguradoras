import Link from "next/link";

import { ETIQUETA_RAMO, RAMOS_CON_FORMULARIO, type RamoCotizador } from "@/lib/cotizador/aseguradoras";
import { cn } from "@/lib/utils";

/** El ramo de la URL (?ramo=gmm); Autos si no viene, no existe o está oculto. */
export function ramoDeParametro(valor: string | string[] | undefined): RamoCotizador {
  const r = (Array.isArray(valor) ? valor[0] : valor)?.toUpperCase();
  return RAMOS_CON_FORMULARIO.find((x) => x === r) ?? "AUTOS";
}

/** Pestañas para elegir qué se cotiza: Autos o Gastos médicos. */
export function SelectorRamo({ actual }: { actual: RamoCotizador }) {
  return (
    <nav aria-label="Ramo" className="-mx-1 flex gap-1 overflow-x-auto px-1 pb-1">
      {RAMOS_CON_FORMULARIO.map((r) => (
        <Link
          key={r}
          href={r === "AUTOS" ? "/cotizador" : `/cotizador?ramo=${r.toLowerCase()}`}
          aria-current={r === actual ? "page" : undefined}
          className={cn(
            "flex shrink-0 items-center rounded-full border px-3 py-1.5 text-sm transition-colors",
            r === actual ? "border-primary bg-primary text-primary-foreground" : "hover:bg-muted"
          )}
        >
          {ETIQUETA_RAMO[r]}
        </Link>
      ))}
    </nav>
  );
}
