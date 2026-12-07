// Guardar, borrar y listar las claves de los portales (nivel 3: volver a entrar solo).
//
//   npm run claves -- lista
//   npm run claves -- guardar QUALITAS
//   npm run claves -- borrar QUALITAS
//   npm run claves -- respaldo [archivo]     respalda la llave del robot con una frase
//   npm run claves -- restaurar <archivo>    la recupera (p. ej. en una computadora nueva)
//
// Lo escribe una persona de la oficina en esta misma ventana. La contraseña no se ve al escribirla y
// queda cifrada para este usuario de Windows en esta computadora. Lo normal es que el administrador
// las capture en ZenSecure (Multicotizador → Conexiones) y el robot las reciba solo.

import { prepararCarpetas } from "./lib/config.mjs";
import { hayCifrado } from "./lib/cifrado.mjs";
import { preguntar } from "./lib/consola.mjs";
import { borrarClaves, guardarClaves, portalesConClaves } from "./lib/claves.mjs";
import { PORTALES, porClave } from "./portales/index.mjs";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { clavesDelCrm } from "./lib/claves-crm.mjs";
import { llaveDelRobot, respaldarLlave, restaurarLlave } from "./lib/sobre.mjs";

async function respaldo(archivo) {
  const destino = resolve(archivo || join(homedir(), "ZenSecure-respaldo-llave-robot.txt"));
  console.log("\nRespaldo de la llave del robot (la que abre las claves que se capturan en ZenSecure).");
  console.log("Elige una frase de al menos 10 caracteres y guárdala en un lugar seguro: sin ella el respaldo no sirve.\n");
  const frase = await preguntar("Frase: ", { secreta: true });
  if ((await preguntar("Repite la frase: ", { secreta: true })) !== frase) {
    console.log("Las frases no coinciden: no se guardó nada.");
    process.exit(1);
  }
  writeFileSync(destino, respaldarLlave(frase));
  console.log(`\nListo: ${destino}`);
  console.log("Cópialo a una USB o a otro lugar fuera de esta computadora y bórralo de aquí.");
}

async function restaurar(archivo) {
  if (!archivo || !existsSync(archivo)) {
    console.log("Indica el archivo del respaldo: npm run claves -- restaurar <archivo>");
    process.exit(1);
  }
  console.log("\nEsto reemplaza la llave de este robot por la del respaldo.\n");
  const frase = await preguntar("Frase del respaldo: ", { secreta: true });
  try {
    const huella = restaurarLlave(readFileSync(archivo, "utf8"), frase);
    console.log(`\nListo: llave restaurada (huella ${huella.slice(0, 8)}…). Vuelve a abrir el robot para usarla.`);
  } catch (e) {
    console.log(`\nNo se pudo: ${e instanceof Error ? e.message : e}`);
    process.exit(1);
  }
}

async function main() {
  prepararCarpetas();
  const [accion, claveArg] = process.argv.slice(2);
  const clave = String(claveArg ?? "").toUpperCase();
  const nombres = PORTALES.map((p) => p.clave).join(", ");

  if (!hayCifrado) {
    console.log("Guardar claves solo se puede en Windows (se cifran con la protección de datos de Windows).");
    process.exit(1);
  }

  if (accion === "lista") {
    const con = portalesConClaves();
    for (const p of PORTALES) {
      const estado = !con.includes(p.clave) ? "— sin claves" : clavesDelCrm(p.clave) ? "✔ claves de ZenSecure" : "✔ claves guardadas aquí";
      console.log(`${p.nombre.padEnd(14)} ${estado}`);
    }
    console.log("\nLo más fácil: que el administrador las capture en ZenSecure → Multicotizador → Conexiones.");
    return;
  }
  if (accion === "respaldo") return respaldo(claveArg);
  if (accion === "restaurar") return restaurar(claveArg);
  if (accion === "huella") return console.log(`Huella de la llave del robot: ${llaveDelRobot().publica.huella}`);

  const portal = porClave(clave);
  if (!portal || !["guardar", "borrar"].includes(accion)) {
    console.log(`Uso:\n  npm run claves -- lista\n  npm run claves -- guardar <PORTAL>\n  npm run claves -- borrar <PORTAL>\n  npm run claves -- respaldo [archivo]\n  npm run claves -- restaurar <archivo>\nPortales: ${nombres}`);
    process.exit(1);
  }

  if (accion === "borrar") {
    borrarClaves(portal.clave);
    console.log(`Se borraron las claves de ${portal.nombre}.`);
    return;
  }

  if (!(portal.entrar || portal.prellenar) || !portal.camposClave?.length) {
    console.log(portal.sinEntrar ?? `${portal.nombre} no permite que el robot entre solo; hay que entrar a mano.`);
    process.exit(1);
  }
  console.log(`\nClaves de ${portal.nombre}. Quedan cifradas en esta computadora y nunca se envían a ZenSecure.\n`);
  const valores = {};
  for (const campo of portal.camposClave) {
    const opciones = campo.opciones ? ` (${campo.opciones.join(" o ")}${campo.opcional ? `; Enter = ${campo.opciones[0]}` : ""})` : "";
    for (;;) {
      const v = (await preguntar(`${campo.etiqueta}${opciones}: `, { secreta: campo.secreta })).trim();
      if (!v && campo.opcional) break;
      if (!v) {
        console.log("Cancelado: no se guardó nada.");
        process.exit(1);
      }
      const elegida = campo.opciones ? campo.opciones.find((o) => o.toLowerCase().startsWith(v.toLowerCase())) : v;
      if (!elegida) {
        console.log(`Escribe ${campo.opciones.join(" o ")}.`);
        continue;
      }
      valores[campo.clave] = elegida;
      break;
    }
  }
  guardarClaves(portal.clave, valores);
  if (portal.entrar) {
    console.log(`\nListo. Si ${portal.nombre} cierra la sesión, el robot intentará entrar solo.`);
    console.log("Si el robot ya estaba prendido, lo usará en su siguiente intento (a lo más 30 minutos).");
  } else {
    console.log(`\nListo. ${portal.sinEntrar ?? ""}`);
    console.log(`Cuando ${portal.nombre} cierre la sesión, el robot dejará usuario y contraseña escritos en su ventana:`);
    console.log("solo falta marcar «No soy un robot» y dar ENTRAR (ahí o por escritorio remoto).");
  }
}

main();
