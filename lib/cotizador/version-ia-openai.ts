import "server-only";

import OpenAI from "openai";

import {
  armarPedidoVersion,
  ESQUEMA_VERSION,
  INSTRUCCIONES_VERSION,
  interpretarEleccionVersion,
  type EleccionVersion,
  type PedidoVersion,
} from "@/lib/cotizador/version-ia";

export class IaNoConfiguradaError extends Error {}

/** Pregunta a la IA cuál versión del catálogo es el vehículo pedido. No lleva datos del cliente: solo el auto. */
export async function elegirVersionConIA(p: PedidoVersion): Promise<EleccionVersion> {
  const apiKey = process.env.OPENAI_API_KEY?.trim();
  if (!apiKey) throw new IaNoConfiguradaError("Falta la variable de entorno OPENAI_API_KEY.");
  const modelo = process.env.OPENAI_MODEL?.trim() || "gpt-4o";
  const client = new OpenAI({ apiKey, timeout: 25_000, maxRetries: 1 });

  const response = await client.responses.create({
    model: modelo,
    temperature: 0,
    max_output_tokens: 300,
    store: false,
    instructions: INSTRUCCIONES_VERSION,
    input: [{ role: "user", content: [{ type: "input_text", text: armarPedidoVersion(p) }] }],
    text: { format: { type: "json_schema", name: "version_vehiculo", strict: true, schema: ESQUEMA_VERSION as unknown as Record<string, unknown> } },
  });
  if (response.status === "incomplete") throw new Error("Respuesta incompleta de la IA.");
  return interpretarEleccionVersion(JSON.parse(response.output_text), p.opciones);
}
