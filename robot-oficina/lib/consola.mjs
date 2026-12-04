// Preguntas en la ventana negra del robot (la llave, las claves de los portales).

import { createInterface } from "node:readline";

/** Pregunta y devuelve lo que se escribió. Con `secreta`, lo escrito se ve como asteriscos. */
export function preguntar(texto, { secreta = false } = {}) {
  return new Promise((resolve) => {
    const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    if (secreta) {
      rl._writeToOutput = (s) => {
        if (s.includes(texto)) rl.output.write(s);
        else if (s === "\r\n" || s === "\n") rl.output.write(s);
        else rl.output.write("*".repeat(s.length));
      };
    }
    rl.question(texto, (r) => {
      rl.close();
      if (secreta) process.stdout.write("\n");
      resolve(r);
    });
  });
}
