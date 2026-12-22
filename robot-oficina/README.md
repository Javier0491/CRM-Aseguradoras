# Robot cotizador de oficina (ZenSecure)

Programa que cotiza en los portales de las aseguradoras **desde una computadora de la oficina de cada
broker**, con pasos fijos (Playwright) y sin Claude. Las claves de los portales nunca salen de esa
computadora.

## Cómo funciona

1. Abre su propio Chrome (perfil en `%LOCALAPPDATA%\ZenSecure\robot`, fuera de OneDrive).
2. Una persona entra una vez a cada portal en esa ventana.
3. El robot cuida las sesiones:
   - **Nivel 1:** guarda las cookies de sesión cifradas (DPAPI de Windows), así reiniciar no las cierra.
   - **Nivel 2:** recarga cada portal antes de que lo cierre por inactividad (Qualitas: cada 10 min).
   - **Nivel 3:** si una sesión se cae, entra solo con las claves guardadas en esta computadora (todos
     los portales menos El Potosí, que pide «No soy un robot»; `lib/entrada.mjs`). Nunca resuelve
     captchas ni pide o escribe códigos de verificación: si el portal los pide, avisa con un globo de
     Windows y en Conexiones. Si pidió código deja de intentar hasta que alguien entre a mano; si dijo
     que la clave está mal, hasta que se vuelva a guardar (para no bloquear la cuenta).
     El Potosí, con claves guardadas: el robot deja usuario y contraseña escritos en su pestaña
     (`prellenarFormulario`) y avisa «falta un clic»; una persona marca la casilla y da ENTRAR, ahí o por
     escritorio remoto. El robot nunca toca el captcha ni el botón.
   - Cada 2 minutos le dice al CRM qué portales tienen sesión (`/api/cotizador/robot/estado`): se ve
     en Multicotizador → Conexiones, y el CRM le contesta cuáles aseguradoras tiene la agencia en
     «Robot» para que vigile solo esas.
4. Pide al CRM las cotizaciones de los portales con sesión, las cotiza y devuelve el precio.
   **Solo cotiza: nunca emite, paga ni envía nada.**

## Instalar en la oficina (Windows 10/11 de 64 bits y Google Chrome)

1. Un administrador, en ZenSecure → Multicotizador: «Descargar robot» (ZenSecure-Robot.zip, ~37 MB,
   trae su propio Node) y «Generar llave».
2. En la computadora de la oficina: clic derecho en el .zip → «Extraer todo…» a una carpeta fija.
3. Doble clic en «Iniciar robot». Si Windows dice «Windows protegió su PC» (el archivo no está
   firmado): «Más información» → «Ejecutar de todas formas».
4. La primera vez pide la llave: se pega y queda en `%USERPROFILE%\.zensecure\robot-cotizador.txt`.
   Si después la revocan, la vuelve a pedir al arrancar.
5. Entrar a cada portal en el Chrome que abre y dejar las dos ventanas abiertas.
6. Opcional, nivel 3: «Guardar claves de un portal» (en El Potosí solo deja los datos escritos).
7. Para entrar a distancia cuando un portal pide captcha o código: un escritorio remoto en esa
   computadora (Chrome Remote Desktop o AnyDesk).

El paquete trae un LEEME.txt con estos pasos para la oficina.

## Armar y publicar el paquete (quien programa)

1. Si cambió el robot: subir `VERSION` en `lib/config.mjs` y `VERSION_ROBOT` en
   `lib/cotizador/reglas.ts` del CRM (una prueba revisa que sean iguales).
2. `node empaquetar.mjs` (en Windows de 64 bits; copia el node.exe con que se corre).
3. Desde la carpeta del CRM: `npx tsx --conditions=react-server --env-file=.env scripts/subir-robot.ts`.
   Cada versión tiene su propio archivo; nunca se sobrescribe uno ya subido.
4. Publicar el CRM: el botón descarga la versión de `VERSION_ROBOT`.

## Correrlo desde el código (quien programa)

`npm install` y `npm start` en esta carpeta (Node 20 o más nuevo); claves con
`npm run claves -- guardar QUALITAS`. Ctrl+C lo apaga guardando las sesiones.

## Claves capturadas en ZenSecure (1.2.0)

El robot crea una llave RSA-3072 la primera vez (`lib/sobre.mjs`, guardada con DPAPI en
`llave-claves.dat`) y manda la parte pública en cada reporte, junto con lo que pide la entrada de cada
portal. El administrador captura usuario y contraseña en Conexiones → «Claves»: el navegador las cierra
(AES-256-GCM, llave envuelta con RSA-OAEP-256) y el CRM guarda solo el sobre en `claves_portal`. El
robot las recibe en `/estado`, las abre y las guarda como las suyas (`lib/claves-crm.mjs`); si el
administrador las borra, el robot también. Respaldo de la llave: `npm run claves -- respaldo` y
`restaurar <archivo>` (frase + scrypt). Sin la llave nadie, ni ZenSecure, puede leer las claves.

## Portales

| Portal | Sesión (niveles 1-3) | Cotiza |
|---|---|---|
| Qualitas | ✅ | ✅ Autos residentes (auto, pick up, carga): paquete, deducibles, sumas, RC adicionales, extras, bonificación máxima, forma de pago y PDF. ~55 s por cotización. Motos, fronterizos y legalizados: todavía a mano. |
| Zurich | ✅ (entra solo al portal nuevo y desde ahí reabre el de agentes) | ✅ Autos: precio de pantalla con las 4 formas de pago y el descuento que aplica solo; sin folio ni PDF (pide beneficiario para guardar). |
| El Potosí | ✅ niveles 1-2; el 3 a medias: su entrada pide «No soy un robot», el robot deja usuario y contraseña escritos y una persona da el clic | ✅ Autos: municipio por autocompletado (estado según el C.P.). |
| HDI | ✅ (entra solo a SmartOffice, como agente o promotor; el cotizador se reabre desde ahí) | ✅ Autos residentes (auto, pick up, camión hasta 3.5 t, moto): paquete, deducibles, sumas, conductor, RC ocupantes, extras, descuento máximo del paquete y las 4 formas de pago con primer pago y subsecuentes. Precio de pantalla, sin folio ni PDF. ~40 s. |
| Afirme | ✅ (entra solo a Cercanía; el cotizador se abre desde ahí en cada cotización) | ✅ Autos nacionales y fronterizos (auto, pick up, camión): paquete en modalidad «reparación y/o pago de daños», extras, accidentes al conductor (si viene la fecha de nacimiento), descuento máximo y las 4 formas de pago. Coberturas y deducibles de fábrica (paquete básico). Precio de pantalla, sin folio ni PDF. ~55 s. |
| GNP | ✅ (entra solo al Portal de Intermediarios con correo y contraseña; el cotizador se abre por el menú Cotiza → Autos en cada cotización) | ✅ Autos residentes, fronterizos y legalizados (auto, pick up, moto): paquete Amplia / Limitada / RC con valor comercial, convenido o factura, y sus 4 formas de pago con desglose (neta, derechos, IVA). Folio de GNP y precio de los otros 6 paquetes en avisos. Coberturas de fábrica (no deja agregar extras) y descuentos automáticos de GNP (no hay descuento del agente). Pide fecha de nacimiento del conductor. Sin guardar ni PDF. ~80–100 s.<br>✅ **Gastos médicos** (Cotizador GMM Tarifa Actual, Personaliza Fija nacional): titular y hasta 6 familiares, tabulador por nivel (Alto A, Medio B, Básico C, Económico D), suma, deducible y coaseguro más cercanos, acceso hospitalario, opcionales pedidos (quita los de fábrica) y respaldo por fallecimiento. Las 4 formas de pago con desglose y prima por persona. Internacional (en dólares) no se cotiza. Sin guardar ni PDF. ~30–45 s. |
| MetLife | ✅ **Con la app de escritorio «Cotizador Línea Individual» instalada cotiza ahí, sin sesión, y baja su PDF (metlife-app.mjs + metlife-app.ps1); si falla marca error.** Sin la app usa el portal, que parece traer tarifa vieja (entra solo a Servicios en Línea; el cotizador se abre por Herramientas → «Cotizador Linea» en cada cotización) | ✅ **Gastos médicos** MédicaLife Familiar (Internacional, Ejecutivo, Más, Básico, Práctico): titular, cónyuge e hijos, suma asegurada en unidades (la de pesos más cercana; 1,000 unidades si no se pide), deducible y coaseguro más cercanos (no acepta 0 % ni «sin límite» en pólizas nuevas), zona por estado y municipio, adicionales y las 4 formas de pago. Prima por asegurado y desglose (neta, recargo, derecho, IVA). Precio de pantalla, sin folio ni PDF; nunca «Terminar» ni «Venta Cerrada». ~15–20 s. |
| Plan Seguro | ✅ (entra solo a la Oficina Virtual; el cotizador se abre en cada cotización desde Emisión Digital → «Cotizador», porque su llave vive solo en esa pestaña) | ✅ **Gastos médicos** Individual y Familiar (Óptimo, Avanzado, Intermedio, Esencial, Esencial para Gente Joven; Esencial Mayores 64 si es el que hay): nombre, sexo, fecha de nacimiento y estado (y municipio donde lo pide), suma asegurada y deducible en UMAM (los más cercanos en pesos), coaseguro, coberturas con costo solo si se piden (apaga «Atención Dental +», que viene prendida) y las 4 formas de pago. Folio COD…, prima por persona y desglose (neta, recargo, derecho, IVA, primer pago y subsecuentes); la cotización queda en «Cotizaciones guardadas». Nunca «Llenar Solicitud», «Compartir» ni «Descargar». ~10–15 s. |

Las «notas» escritas a mano en la solicitud no las interpreta el robot: las devuelve como aviso para que
alguien las revise.

Mientras un portal no cotice aquí, el skill `cotizador-robot` de Claude lo sigue cubriendo: este robot
solo pide al CRM las aseguradoras que sabe cotizar.

Para agregar un portal: `portales/<nombre>.mjs` con la forma descrita en `portales/index.mjs`.
