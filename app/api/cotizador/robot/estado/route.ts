import { agenciaDelRobot, CLAVES_ROBOT, guardarReporteRobot } from "@/lib/cotizador/robot";
import { validarReporteRobot } from "@/lib/cotizador/reglas";

// El robot de la oficina reporta aquí, cada 2 minutos, qué portales tienen la sesión abierta:
// POST /api/cotizador/robot/estado con `{ version, portales: [{ aseguradora, estado, desde,
// mensaje, entraSola }], llavePublica?, camposClave? }`. Se muestra en Multicotizador → Conexiones.
// Responde las aseguradoras que la agencia tiene en «Robot», para que el robot vigile solo esas, y las
// claves de los portales que capturó el administrador, cerradas con la llave pública del robot (el CRM
// no las puede abrir). Misma llave que /api/cotizador/robot.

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
  const v = validarReporteRobot(cuerpo, CLAVES_ROBOT);
  if (!v.ok) return respuesta({ ok: false, error: v.error }, 422);

  try {
    const { aseguradorasRobot, claves } = await guardarReporteRobot(agenciaId, v.valor);
    return respuesta({ ok: true, aseguradorasRobot, ...(claves ? { claves } : {}) });
  } catch (e) {
    console.error("[cotizador/robot/estado]", e instanceof Error ? e.message : e);
    return respuesta({ ok: false, error: "No se pudo guardar el estado." }, 500);
  }
}
