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
   - **Nivel 3:** si una sesión se cae, entra solo con las claves guardadas en esta computadora. Si el
     portal pide captcha o código, avisa con un globo de Windows.
   - Cada 2 minutos le dice al CRM qué portales tienen sesión (`/api/cotizador/robot/estado`): se ve
     en Multicotizador → Conexiones, y el CRM le contesta cuáles aseguradoras tiene la agencia en
     «Robot» para que vigile solo esas.
4. Pide al CRM las cotizaciones de los portales con sesión, las cotiza y devuelve el precio.
   **Solo cotiza: nunca emite, paga ni envía nada.**

## Instalar (computadora con Windows y Google Chrome)

1. Instalar Node.js 20 o más nuevo.
2. En esta carpeta: `npm install`.
3. Guardar la llave del robot (ZenSecure → Multicotizador → «Generar llave») en
   `%USERPROFILE%\.zensecure\robot-cotizador.txt`.
4. Opcional, para el nivel 3: `npm run claves -- guardar QUALITAS` (pide clave de agente, cuenta y
   contraseña; la contraseña no se ve al escribirla).
5. `npm start` y dejar la ventana abierta. Ctrl+C la apaga guardando las sesiones.

## Portales

| Portal | Sesión (niveles 1-3) | Cotiza |
|---|---|---|
| Qualitas | ✅ | ✅ Autos residentes (auto, pick up, carga): paquete, deducibles, sumas, RC adicionales, extras, bonificación máxima, forma de pago y PDF. ~55 s por cotización. Motos, fronterizos y legalizados: todavía a mano. |
| Zurich | ✅ (se reabre desde el portal nuevo) | ✅ Autos: precio de pantalla con las 4 formas de pago y el descuento que aplica solo; sin folio ni PDF (pide beneficiario para guardar). |
| Mapfre | ✅ | ✅ Autos: descuento máximo buscado; exige nombre del conductor. |
| El Potosí | ✅ | ✅ Autos: municipio por autocompletado (estado según el C.P.). |
| HDI | ✅ (se entra a mano a SmartOffice; el cotizador se reabre desde ahí) | ✅ Autos residentes (auto, pick up, camión hasta 3.5 t, moto): paquete, deducibles, sumas, conductor, RC ocupantes, extras, descuento máximo del paquete y las 4 formas de pago con primer pago y subsecuentes. Precio de pantalla, sin folio ni PDF. ~40 s. |
| Afirme | ✅ (se entra a mano a Cercanía; el cotizador se abre desde ahí en cada cotización) | ✅ Autos nacionales y fronterizos (auto, pick up, camión): paquete en modalidad «reparación y/o pago de daños», extras, accidentes al conductor (si viene la fecha de nacimiento), descuento máximo y las 4 formas de pago. Coberturas y deducibles de fábrica (paquete básico). Precio de pantalla, sin folio ni PDF. ~55 s. |
| GNP | ✅ (se entra a mano al Portal de Intermediarios; el cotizador se abre por el menú Cotiza → Autos en cada cotización) | ✅ Autos residentes, fronterizos y legalizados (auto, pick up, moto): paquete Amplia / Limitada / RC con valor comercial, convenido o factura, y sus 4 formas de pago con desglose (neta, derechos, IVA). Folio de GNP y precio de los otros 6 paquetes en avisos. Coberturas de fábrica (no deja agregar extras) y descuentos automáticos de GNP (no hay descuento del agente). Pide fecha de nacimiento del conductor. Sin guardar ni PDF. ~80–100 s.<br>✅ **Gastos médicos** (Cotizador GMM Tarifa Actual, Personaliza Fija nacional): titular y hasta 6 familiares, tabulador por nivel (Alto A, Medio B, Básico C, Económico D), suma, deducible y coaseguro más cercanos, acceso hospitalario, opcionales pedidos (quita los de fábrica) y respaldo por fallecimiento. Las 4 formas de pago con desglose y prima por persona. Internacional (en dólares) no se cotiza. Sin guardar ni PDF. ~30–45 s. |
| MetLife | ✅ (se entra a mano a Servicios en Línea; el cotizador se abre por Herramientas → «Cotizador Linea» en cada cotización) | ✅ **Gastos médicos** MédicaLife Familiar (Internacional, Ejecutivo, Más, Básico, Práctico): titular, cónyuge e hijos, suma asegurada en unidades (la de pesos más cercana; 1,000 unidades si no se pide), deducible y coaseguro más cercanos (no acepta 0 % ni «sin límite» en pólizas nuevas), zona por estado y municipio, adicionales y las 4 formas de pago. Prima por asegurado y desglose (neta, recargo, derecho, IVA). Precio de pantalla, sin folio ni PDF; nunca «Terminar» ni «Venta Cerrada». ~15–20 s. |
| Plan Seguro | ✅ (se entra a mano a la Oficina Virtual; el cotizador se abre en cada cotización desde Emisión Digital → «Cotizador», porque su llave vive solo en esa pestaña) | ✅ **Gastos médicos** Individual y Familiar (Óptimo, Avanzado, Intermedio, Esencial, Esencial para Gente Joven; Esencial Mayores 64 si es el que hay): nombre, sexo, fecha de nacimiento y estado (y municipio donde lo pide), suma asegurada y deducible en UMAM (los más cercanos en pesos), coaseguro, coberturas con costo solo si se piden (apaga «Atención Dental +», que viene prendida) y las 4 formas de pago. Folio COD…, prima por persona y desglose (neta, recargo, derecho, IVA, primer pago y subsecuentes); la cotización queda en «Cotizaciones guardadas». Nunca «Llenar Solicitud», «Compartir» ni «Descargar». ~10–15 s. |

Las «notas» escritas a mano en la solicitud no las interpreta el robot: las devuelve como aviso para que
alguien las revise.

Mientras un portal no cotice aquí, el skill `cotizador-robot` de Claude lo sigue cubriendo: este robot
solo pide al CRM las aseguradoras que sabe cotizar.

Para agregar un portal: `portales/<nombre>.mjs` con la forma descrita en `portales/index.mjs`.
