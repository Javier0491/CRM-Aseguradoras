// Arma ZenSecure-Robot.zip, lo que descarga la oficina desde Multicotizador: el robot con su propio
// Node adentro (no hay que instalar nada más que Google Chrome) y un «Iniciar robot» de doble clic.
//
//   node empaquetar.mjs            → deja el .zip en la carpeta temporal y dice dónde
//
// Se corre en una computadora con Windows de 64 bits: copia el node.exe con que se ejecuta este
// script. Luego se sube al CRM con scripts/subir-robot.ts (ver ahí cómo).

import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { VERSION } from "./lib/config.mjs";

const AQUI = dirname(fileURLToPath(import.meta.url));
const SALIDA = process.argv[2] ?? join(tmpdir(), "zensecure-robot");
const CARPETA = join(SALIDA, "ZenSecure-Robot");
const ZIP = join(SALIDA, "ZenSecure-Robot.zip");

if (process.platform !== "win32" || process.arch !== "x64") {
  console.error("Hay que empaquetar en Windows de 64 bits: el paquete lleva el node.exe de esta computadora.");
  process.exit(1);
}
if (!existsSync(join(AQUI, "node_modules", "playwright-core"))) {
  console.error("Falta playwright-core: corre `npm install` en robot-oficina primero.");
  process.exit(1);
}

// Las ventanas de Windows (.bat) necesitan saltos de línea CRLF y solo letras sin acento.
const bat = (lineas) => lineas.join("\r\n") + "\r\n";

rmSync(SALIDA, { recursive: true, force: true });
mkdirSync(join(CARPETA, "app", "node_modules"), { recursive: true });
mkdirSync(join(CARPETA, "node"), { recursive: true });

// 1. El robot.
for (const f of ["robot.mjs", "claves.mjs", "package.json", "lib", "portales"]) {
  cpSync(join(AQUI, f), join(CARPETA, "app", f), { recursive: true });
}
cpSync(join(AQUI, "node_modules", "playwright-core"), join(CARPETA, "app", "node_modules", "playwright-core"), { recursive: true });

// 2. Node (licencia MIT: su aviso va junto).
cpSync(process.execPath, join(CARPETA, "node", "node.exe"));
const licencia = await fetch(`https://raw.githubusercontent.com/nodejs/node/v${process.versions.node}/LICENSE`);
if (!licencia.ok) throw new Error(`No se pudo bajar la licencia de Node (${licencia.status}).`);
writeFileSync(join(CARPETA, "node", "LICENSE.txt"), await licencia.text());

// 3. Lo que ve la persona de la oficina.
writeFileSync(
  join(CARPETA, "Iniciar robot.bat"),
  bat([
    "@echo off",
    "chcp 65001 >nul",
    "title Robot cotizador ZenSecure",
    'cd /d "%~dp0app"',
    '"%~dp0node\\node.exe" robot.mjs',
    "echo.",
    "echo El robot se detuvo. Presiona una tecla para cerrar esta ventana.",
    "pause >nul",
  ])
);
writeFileSync(
  join(CARPETA, "Guardar claves de un portal.bat"),
  bat([
    "@echo off",
    "chcp 65001 >nul",
    "title Claves de los portales - Robot ZenSecure",
    'cd /d "%~dp0app"',
    '"%~dp0node\\node.exe" claves.mjs lista',
    "echo.",
    'set "PORTAL="',
    "set /p PORTAL=Escribe el portal (por ejemplo QUALITAS) y presiona Enter, o solo Enter para salir: ",
    'if "%PORTAL%"=="" goto fin',
    '"%~dp0node\\node.exe" claves.mjs guardar %PORTAL%',
    ":fin",
    "echo.",
    "pause",
  ])
);
writeFileSync(
  join(CARPETA, "Respaldar llave del robot.bat"),
  bat([
    "@echo off",
    "chcp 65001 >nul",
    "title Respaldo de la llave - Robot ZenSecure",
    'cd /d "%~dp0app"',
    '"%~dp0node\\node.exe" claves.mjs respaldo',
    "echo.",
    "pause",
  ])
);
writeFileSync(
  join(CARPETA, "LEEME.txt"),
  `\uFEFFROBOT COTIZADOR DE ZENSECURE ${VERSION}
==================================

Cotiza en los portales de las aseguradoras desde esta computadora, con las sesiones de la oficina,
y devuelve los precios a ZenSecure. Solo cotiza: nunca emite, paga ni envía nada.

Necesitas: Windows 10 u 11 de 64 bits y Google Chrome instalado. Nada más.

PRIMERA VEZ
1. Clic derecho en ZenSecure-Robot.zip → «Extraer todo…» y guarda la carpeta en un lugar fijo
   (por ejemplo, Documentos). No lo abras desde dentro del .zip.
2. Doble clic en «Iniciar robot».
   Si Windows dice «Windows protegió su PC»: clic en «Más información» → «Ejecutar de todas formas».
3. Te pide la llave del robot. La genera un administrador en ZenSecure → Multicotizador →
   «Generar llave». Cópiala, haz clic derecho en la ventana negra para pegarla y presiona Enter.
   Se guarda: no la vuelve a pedir.
4. Se abre un Chrome del robot. Entra ahí a cada portal (Qualitas, GNP, MetLife…) con tu usuario,
   una sola vez. El robot mantiene las sesiones vivas.
5. Deja abiertas la ventana negra y ese Chrome. En ZenSecure → Multicotizador → Conexiones ves
   qué portales tienen sesión.

DÍA A DÍA
- Para apagarlo: cierra el Chrome del robot, o en la ventana negra presiona Ctrl+C.
- Para prenderlo: doble clic en «Iniciar robot». Las sesiones se guardan al apagar.
- Si un portal cierra la sesión, en Conexiones sale «sin sesión»: vuelve a entrar en el Chrome del robot.

QUE EL ROBOT ENTRE SOLO
Lo normal: el administrador de la promotoría entra a ZenSecure → Multicotizador → Conexiones y en cada
aseguradora en «Robot» da clic en «Claves». Se cierran con candado en su navegador; solo este robot las
puede abrir, y las recibe en unos 2 minutos. Otra forma: doble clic en «Guardar claves de un portal» aquí.

RESPALDO DE LA LLAVE (hazlo una vez)
Doble clic en «Respaldar llave del robot» y elige una frase. Guarda el archivo en una USB y la frase en
otro lado. Si esta computadora se descompone, con ese respaldo el robot nuevo abre las mismas claves
(npm run claves -- restaurar <archivo>); sin él, el administrador tiene que volver a capturarlas.

El Potosí pide «No soy un robot»: ahí el robot deja usuario y contraseña escritos en su pestaña y avisa
«falta un clic»; solo marca la casilla y da ENTRAR. El robot no resuelve captchas ni escribe códigos de
verificación: si un portal los pide, avisa y hay que entrar a mano.

ENTRAR A DISTANCIA
Instala un escritorio remoto en esta computadora (Chrome Remote Desktop, gratis, o AnyDesk). Así, cuando
un portal pida el clic o un código, entras desde tu celular a la ventana del robot sin venir a la oficina.

ACTUALIZAR
Descarga el .zip nuevo desde Multicotizador y reemplaza esta carpeta. La llave, las sesiones y las
claves no se pierden: viven en la carpeta del usuario de Windows, no aquí.
`
);

// 4. El .zip (tar de Windows sabe hacer zip).
execFileSync(join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tar.exe"), ["-a", "-c", "-f", ZIP, "-C", SALIDA, "ZenSecure-Robot"], {
  stdio: "inherit",
});
console.log(`Listo: ${ZIP} (${(statSync(ZIP).size / 1024 / 1024).toFixed(1)} MB, robot ${VERSION}, Node ${process.versions.node}).`);
