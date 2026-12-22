import { agenciaDelRobot } from "@/lib/cotizador/robot";
import { validarPedidoVersion } from "@/lib/cotizador/version-ia";
import { elegirVersionConIA, IaNoConfiguradaError } from "@/lib/cotizador/version-ia-openai";

// El robot cotizador pregunta aquí qué versión del catálogo de un portal es el vehículo pedido:
// POST /api/cotizador/robot/version con `{ aseguradora, vehiculo: { marca, modelo, anio, version, transmision },
// opciones: [...] }`. Responde `{ ok, elegida, seguridad, razon }` (elegida null si ninguna es el mismo auto).
// Misma llave que /api/cotizador/robot. Solo viaja el vehículo, nunca datos del cliente.

const respuesta = (cuerpo: Record<string, unknown>, status = 200) =>
  Response.json(cuerpo, { status, headers: { "Cache-Control": "no-store" } });

export async function POST(request: Request) {
  const agenciaId = await agenciaDelRobot(request.headers.get("authorization"));
  if (!agenciaId) return respuesta({ ok: false, error: "Llave del robot inválida o revocada." }, 401);

  let cuerpo: unknown;
  try {
    cuerpo = await request.json();
  } catch {
    return respuesta({ ok: false, error: "El cuerpo debe ser JSON." }, 400);
  }
  const v = validarPedidoVersion(cuerpo);
  if (!v.ok) return respuesta({ ok: false, error: v.error }, 422);

  try {
    const eleccion = await elegirVersionConIA(v.valor);
    return respuesta({ ok: true, ...eleccion });
  } catch (e) {
    if (e instanceof IaNoConfiguradaError) return respuesta({ ok: false, error: "La IA no está configurada en el CRM." }, 503);
    console.error("[cotizador/robot/version]", e instanceof Error ? e.message : e);
    return respuesta({ ok: false, error: "La IA no respondió." }, 502);
  }
}
