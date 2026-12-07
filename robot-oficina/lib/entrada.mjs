// NIVEL 3 común: entrar a un portal con usuario y contraseña, como lo haría una persona.
//
// Reglas que no se rompen:
//  - El robot NO resuelve captchas: si el portal pide uno, se detiene y avisa.
//  - El robot NO pide ni escribe códigos de verificación (correo/SMS/token), ni da clic en «Enviar código»:
//    si el portal pide uno, se detiene y avisa. La guardia deja de intentar hasta que alguien entre a mano,
//    para no mandarle códigos al cliente cada media hora.
//  - Si el portal dice que la clave está mal, la guardia deja de intentar hasta que se vuelva a guardar, para
//    no bloquear la cuenta.
//
// Cada portal describe su pantalla de entrada (ver `entrarConFormulario`) y devuelve
// { ok: true } o { ok: false, motivo: "CLAVE" | "CAPTCHA" | "CODIGO" | "OTRO", mensaje }.

import { esperar } from "./pagina.mjs";

const RE_CLAVE =
  /contrase|password|usuario|credencial|incorrect|inv[aá]lid|no coincide|no existe|bloquead|suspendid|intentos/i;
const RE_CODIGO =
  /c[oó]digo de (verificaci|seguridad|acceso|confirmaci|autenticaci)|(ingresa|escribe|introduce) (el|tu) c[oó]digo|te (enviamos|hemos enviado) un c[oó]digo|token de (acceso|seguridad)|doble factor|verificaci[oó]n en dos pasos|one[- ]time/i;
const RE_CAMBIAR = /(cambia|actualiza|renueva) (tu|su) contrase|contrase[nñ]a (ha )?(expirad|caducad|vencid)/i;

const RE_ERROR =
  /incorrect|inv[aá]lid|no coincide|no existe|no registrad|bloquead|suspendid|err[oó]ne|intentos|denegad|no autorizad|\berror\b/i;

const visible = (loc) =>
  loc
    .first()
    .isVisible()
    .catch(() => false);

async function escribir(loc, valor) {
  const input = loc.first();
  await input.click({ timeout: 10_000 });
  await input.fill("");
  await input.pressSequentially(String(valor), { delay: 50 + Math.random() * 60 });
  await esperar(250 + Math.random() * 350);
}

/** Cierra ventanas que tapan la pantalla (avisos de cookies, promociones, notificaciones). */
async function cerrarEstorbos(page, estorbos = []) {
  for (const e of estorbos) {
    const loc = e(page);
    if (await visible(loc)) {
      await loc
        .first()
        .click({ timeout: 5000 })
        .catch(() => {});
      await esperar(800);
    }
  }
}

export const renglones = (texto) =>
  String(texto ?? "")
    .split("\n")
    .map((t) => t.trim().replace(/\s+/g, " "))
    .filter((t) => t && t.length < 200);

/** Texto visible de la página y avisos emergentes (anulados por anularAlertas) desde la última lectura. */
async function leerPantalla(page) {
  const r = await page
    .evaluate(() => ({ alertas: (window.__alertas ?? []).splice(0), texto: document.body?.innerText ?? "" }))
    .catch(() => ({ alertas: [], texto: "" }));
  return { alertas: r.alertas.map(String), renglones: renglones(r.texto) };
}

/**
 * Lo que el portal dijo después de dar clic: un aviso emergente o un renglón NUEVO en pantalla que suene a
 * error (lo que ya estaba antes, como «¿Olvidaste tu contraseña?», no cuenta). Prefiere el que habla de la clave.
 */
export function errorNuevo({ alertas, renglones: ahora }, antes) {
  const vistos = new Set(antes);
  const nuevos = ahora.filter((t) => !vistos.has(t) && RE_ERROR.test(t));
  const dicho = alertas.length ? alertas.join(" ") : (nuevos.find((t) => RE_CLAVE.test(t)) ?? nuevos[0] ?? "");
  return dicho.trim().replace(/[.\s]+$/, "").slice(0, 140);
}

async function textoPagina(page) {
  return page
    .locator("body")
    .innerText({ timeout: 3000 })
    .catch(() => "");
}

async function pideCodigo(page) {
  const campo = page
    .locator(
      "input[autocomplete=one-time-code], input[name*=otp i], input[id*=otp i], input[name*=codigo i], input[id*=codigo i], input[name*=token i], input[placeholder*=código i], input[placeholder*=codigo i]"
    )
    .filter({ visible: true });
  if (await visible(campo)) return true;
  return RE_CODIGO.test(await textoPagina(page));
}

const hayCaptchaReto = (page) =>
  visible(
    page
      .locator('iframe[src*="recaptcha"][src*="bframe"], iframe[src*="hcaptcha"][src*="challenge"], iframe[src*="turnstile"]')
      .filter({ visible: true })
  );

const contrasenaVisible = (page) => visible(page.locator("input[type=password]").filter({ visible: true }));

/** ¿Faltan datos obligatorios en las claves guardadas? Devuelve el mensaje o null. */
export function faltanClaves(portal, claves) {
  const faltan = (portal.camposClave ?? []).filter((c) => !c.opcional && !String(claves?.[c.clave] ?? "").trim());
  return faltan.length ? `Faltan datos en las claves de ${portal.nombre}: ${faltan.map((c) => c.etiqueta).join(", ")}.` : null;
}

/**
 * Entra a un portal con su formulario de usuario y contraseña.
 *
 * op = {
 *   urlEntrada                       dirección de la pantalla de entrada
 *   usuario(page), contrasena(page)  localizadores de los campos
 *   boton(page)                      localizador del botón (si no está, se presiona Enter)
 *   estorbos?: [(page) => loc]       cosas que tapan la entrada y se cierran (cookies, promociones)
 *   antesDeEscribir?(page, claves)   p. ej. elegir «Soy Promotor»
 *   estorbosDespues?: [(page) => loc]  avisos que salen ya dentro y se cierran (p. ej. «Omitir por ahora»)
 *   despues?(page)                   lo que hay que hacer ya dentro para llegar a la página de guardia
 * }
 */
export async function entrarConFormulario(page, portal, claves, op) {
  const falta = faltanClaves(portal, claves);
  if (falta) return { ok: false, motivo: "CLAVE", mensaje: falta };
  try {
    return await intentarEntrar(page, portal, claves, op);
  } catch (e) {
    const detalle = e instanceof Error ? e.message.split("\n")[0].slice(0, 120) : String(e);
    return { ok: false, motivo: "OTRO", mensaje: `La pantalla de entrada de ${portal.nombre} no respondió como siempre (${detalle}).` };
  }
}

async function intentarEntrar(page, portal, claves, op) {
  // Si la sesión sigue viva no hay nada que hacer.
  await page.goto(portal.urlGuardia, { waitUntil: "domcontentloaded", timeout: 60_000 }).catch(() => {});
  await esperar(portal.esperaCarga ?? 4000);
  if (await portal.estaDentro(page)) return { ok: true };

  if (!(await visible(op.usuario(page)))) {
    await page.goto(op.urlEntrada, { waitUntil: "domcontentloaded", timeout: 60_000 }).catch(() => {});
  }
  let hayFormulario = false;
  for (let i = 0; i < 20 && !hayFormulario; i++) {
    await cerrarEstorbos(page, op.estorbos);
    hayFormulario = (await visible(op.usuario(page))) && (await visible(op.contrasena(page)));
    if (!hayFormulario) await esperar(1000);
  }
  if (!hayFormulario) return { ok: false, motivo: "OTRO", mensaje: `No apareció la pantalla de entrada de ${portal.nombre}.` };

  if (op.antesDeEscribir) await op.antesDeEscribir(page, claves);
  await escribir(op.usuario(page), claves.usuario);
  await escribir(op.contrasena(page), claves.contrasena);
  await esperar(400);
  // Lo que ya estaba en pantalla antes de dar clic no cuenta como error.
  const antes = (await leerPantalla(page)).renglones;
  const boton = op.boton(page);
  if (await visible(boton)) {
    await boton
      .first()
      .click({ timeout: 10_000 })
      .catch(() => op.contrasena(page).first().press("Enter"));
  } else {
    await op.contrasena(page).first().press("Enter");
  }

  // Esperar a que entre, a que diga que no, o a que pida captcha o código.
  let sinFormulario = 0;
  for (let s = 0; s < 45; s++) {
    await esperar(1000);
    if (await hayCaptchaReto(page)) {
      return { ok: false, motivo: "CAPTCHA", mensaje: `${portal.nombre} pidió resolver un captcha: hay que entrar a mano.` };
    }

    if (await contrasenaVisible(page)) {
      sinFormulario = 0;
      if (s < 2) continue;
      if (RE_CAMBIAR.test(await textoPagina(page))) {
        return { ok: false, motivo: "CLAVE", mensaje: `${portal.nombre} pide cambiar la contraseña: hay que hacerlo a mano y volver a guardarla.` };
      }
      const error = errorNuevo(await leerPantalla(page), antes);
      if (error) {
        return {
          ok: false,
          motivo: RE_CLAVE.test(error) ? "CLAVE" : "OTRO",
          mensaje: `${portal.nombre} dijo: «${error}».`,
        };
      }
      continue;
    }

    // Ya no está la contraseña en pantalla: o entró, o le pide algo más.
    await cerrarEstorbos(page, op.estorbosDespues);
    if (await pideCodigo(page)) {
      return {
        ok: false,
        motivo: "CODIGO",
        mensaje: `${portal.nombre} pidió un código de verificación: hay que entrar a mano.`,
      };
    }
    if (RE_CAMBIAR.test(await textoPagina(page))) {
      return { ok: false, motivo: "CLAVE", mensaje: `${portal.nombre} pide cambiar la contraseña: hay que hacerlo a mano y volver a guardarla.` };
    }
    if (++sinFormulario < 3) continue;

    if (op.despues) await op.despues(page);
    else {
      await page.goto(portal.urlGuardia, { waitUntil: "domcontentloaded", timeout: 60_000 }).catch(() => {});
      await esperar(portal.esperaCarga ?? 4000);
      await cerrarEstorbos(page, op.estorbosDespues);
    }
    if (await portal.estaDentro(page)) return { ok: true };
    if (await pideCodigo(page)) {
      return { ok: false, motivo: "CODIGO", mensaje: `${portal.nombre} pidió un código de verificación: hay que entrar a mano.` };
    }
    if (await contrasenaVisible(page)) {
      return { ok: false, motivo: "OTRO", mensaje: `${portal.nombre} volvió a la pantalla de entrada sin decir por qué.` };
    }
    return { ok: false, motivo: "OTRO", mensaje: `Entró a ${portal.nombre} pero no llegó a la pantalla de siempre.` };
  }
  return { ok: false, motivo: "OTRO", mensaje: `${portal.nombre} no terminó de entrar en 45 segundos.` };
}

/**
 * Para portales con captcha visible (El Potosí): deja usuario y contraseña escritos en su pantalla de entrada,
 * para que una persona —ahí o por escritorio remoto— solo marque «No soy un robot» y dé «Entrar». Nunca toca
 * el captcha ni el botón, y no borra lo que alguien ya haya escrito. Con `navegar`, abre la pantalla de
 * entrada si la pestaña está en otra página. Devuelve true si la pantalla quedó lista.
 *
 * op = { urlEntrada, usuario(page), contrasena(page), estorbos? }  (lo mismo que entrarConFormulario)
 */
export async function prellenarFormulario(page, claves, op, { navegar = false } = {}) {
  if (!(await visible(op.usuario(page)))) {
    if (!navegar) return false;
    await page.goto(op.urlEntrada, { waitUntil: "domcontentloaded", timeout: 60_000 }).catch(() => {});
    await esperar(4000);
    await cerrarEstorbos(page, op.estorbos);
    if (!(await visible(op.usuario(page)))) return false;
  }
  const usuario = op.usuario(page).first();
  const contrasena = op.contrasena(page).first();
  const escrito = (await usuario.inputValue().catch(() => "")) || (await contrasena.inputValue().catch(() => ""));
  if (!escrito) {
    await usuario.fill(String(claves.usuario ?? ""));
    await contrasena.fill(String(claves.contrasena ?? ""));
    await page.bringToFront().catch(() => {});
  }
  return true;
}

/** Campos de usuario y contraseña con la etiqueta que usa cada portal. */
export const camposUsuario = (etiquetaUsuario = "Usuario") => [
  { clave: "usuario", etiqueta: etiquetaUsuario },
  { clave: "contrasena", etiqueta: "Contraseña", secreta: true },
];
