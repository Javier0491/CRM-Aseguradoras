import type { Metadata } from "next";
import { Calculator } from "lucide-react";

import { ConexionesAseguradoras } from "@/components/cotizador/conexiones-aseguradoras";
import { FormularioCotizacion, type CorreccionAuto } from "@/components/cotizador/formulario-cotizacion";
import { FormularioGMM, type CorreccionGMM } from "@/components/cotizador/formulario-gmm";
import { ListaCotizaciones } from "@/components/cotizador/lista-cotizaciones";
import { PanelRobot } from "@/components/cotizador/panel-robot";
import { RamoPendiente, ramoDeParametro, SelectorRamo } from "@/components/cotizador/ramos";
import { EncabezadoModulo } from "@/components/layout/encabezado-modulo";
import { esAdmin, requireUsuarioCrm } from "@/lib/auth/dal";
import { aseguradorasDelRamo, RAMOS_CON_FORMULARIO } from "@/lib/cotizador/aseguradoras";
import { getClavesPortal, getConfigCanales, getEstadoRobot, getSolicitudes, type SolicitudVista } from "@/lib/cotizador/queries";
import { hoyISO } from "@/lib/format";

export const metadata: Metadata = {
  title: "Multicotizador",
};

/** La solicitud que se abre para corregir (?corregir={id}) y las aseguradoras de su comparativo. */
function correccionDe(solicitudes: SolicitudVista[], id: string | string[] | undefined) {
  const s = typeof id === "string" ? solicitudes.find((x) => x.id === id) : undefined;
  if (!s) return null;
  const aseguradoras = solicitudes.filter((x) => x.id === s.id || (s.grupoId && x.grupoId === s.grupoId)).map((x) => x.aseguradora);
  return { s, aseguradoras };
}

export default async function MulticotizadorPage({ searchParams }: PageProps<"/cotizador">) {
  const user = await requireUsuarioCrm();
  const params = await searchParams;
  const ramo = ramoDeParametro(params.ramo);
  const admin = esAdmin(user);
  const config = await getConfigCanales(user.agenciaId);
  const aseguradoras = aseguradorasDelRamo(ramo, config);
  const conFormulario = RAMOS_CON_FORMULARIO.includes(ramo);
  const [solicitudes, estado] = conFormulario
    ? await Promise.all([getSolicitudes(user, ramo), getEstadoRobot(user.agenciaId)])
    : [[], null];
  // «Claves» de cada portal en Conexiones: solo el administrador las ve (nunca los valores).
  const robot = estado ?? (admin ? await getEstadoRobot(user.agenciaId) : null);
  const claves = admin ? await getClavesPortal(user.agenciaId, robot?.llavePublica?.huella ?? null) : {};
  const corregir = correccionDe(solicitudes, params.corregir);
  const correccionAuto: CorreccionAuto | null =
    corregir?.s.ramo === "AUTOS" ? { id: corregir.s.id, datos: corregir.s.datos, aseguradoras: corregir.aseguradoras } : null;
  const correccionGMM: CorreccionGMM | null =
    corregir?.s.ramo === "GMM" ? { id: corregir.s.id, datos: corregir.s.datos, aseguradoras: corregir.aseguradoras } : null;

  return (
    <>
      <EncabezadoModulo
        icono={Calculator}
        titulo="Multicotizador"
        descripcion="Captura los datos una vez y cotiza en todas las aseguradoras conectadas: por robot (el portal con la sesión de la oficina) o por API."
      />
      <SelectorRamo actual={ramo} />
      {conFormulario && estado ? (
        <>
          <PanelRobot estado={estado} esSuperadmin={user.superadmin} />
          <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
            {ramo === "GMM" ? (
              <FormularioGMM key={correccionGMM?.id ?? "nueva"} hoy={hoyISO()} aseguradoras={aseguradoras} correccion={correccionGMM} />
            ) : (
              <FormularioCotizacion key={correccionAuto?.id ?? "nueva"} hoy={hoyISO()} aseguradoras={aseguradoras} correccion={correccionAuto} />
            )}
            <ListaCotizaciones solicitudes={solicitudes} portales={estado.portales} />
          </div>
        </>
      ) : (
        <RamoPendiente ramo={ramo} />
      )}
      <ConexionesAseguradoras
        ramo={ramo}
        aseguradoras={aseguradoras}
        esAdmin={admin}
        sesiones={estado?.portales ?? {}}
        llavePublica={admin ? (robot?.llavePublica ?? null) : null}
        camposClave={admin ? (robot?.camposClave ?? {}) : {}}
        claves={claves}
      />
    </>
  );
}
