# ADR 0003 — Simulador determinista con semilla y reloj inyectable

- **Estado:** borrador — pendiente de revisión y firma de Jesus Cardozo
- **Fecha:** 2026-09-20
- **Hito:** H1

## Contexto

El servidor necesita un dominio de flotas creíble (camiones, rutas, temperaturas, alertas) sin usar ningún dato real. Ese dominio alimenta tres cosas con necesidades distintas:

- **Tests**: tienen que ser reproducibles. Un test que depende de `Math.random()` o de la hora del sistema falla de forma intermitente y deja de ser una prueba.
- **Demo**: quien clone el repo debe ver exactamente lo mismo que aparece en `docs/demo.md` y en el README, hoy o dentro de un año.
- **Seguridad**: el caso de _prompt injection_ (una nota de alerta con texto que parece una instrucción) tiene que existir siempre en los datos para poder probar la defensa de extremo a extremo.

Además, el dominio tiene tiempo: los camiones avanzan por su ruta y las excursiones de temperatura empiezan y terminan. "Ahora" forma parte de la entrada de casi todas las consultas.

## Decisión

1. **Todo el mundo simulado es una función pura de `(semilla, época)`.** `generateFleet({ seed, epoch })` devuelve la flota completa de una ventana de 7 días. No lee el reloj ni ninguna otra fuente externa.
2. **PRNG propio con semilla** (mulberry32, ~15 líneas, sin dependencia). Cada parte de la simulación usa un flujo independiente derivado por etiqueta (`fork('temps:T-04')`), de modo que añadir un sorteo en las rutas no desplaza los datos de temperatura.
3. **El reloj se inyecta siempre.** El dominio no conoce ningún reloj: sus consultas reciben `now: Date` como parámetro. La capa MCP recibe un `Clock`. Hay tres implementaciones: `FixedClock` (tests), `SystemClock` (el único punto del código que lee la hora real) y `SimulatedClock`.
4. **En ejecución, el tiempo es simulado**: empieza dentro de la ventana generada (tercer día, 10:00 UTC) y avanza al ritmo del reloj real. Así la demo siempre tiene camiones en ruta e histórico que consultar, sea cual sea la fecha real.
5. **Nadie ve el futuro.** Los datos de toda la ventana están materializados, pero las consultas recortan por `now`: no se devuelven lecturas posteriores, y una excursión en curso informa solo de la duración, el pico y la severidad observados hasta ese instante.
6. **Invariantes garantizados por construcción, no por suerte de la semilla**: cada camión refrigerado tiene al menos una excursión leve y una crítica; cada día quedan rutas sin asignar; exactamente una alerta lleva la nota hostil.

## Alternativas consideradas

- **Datos fijos en JSON (fixtures).** Simple y reproducible, pero estático: no hay GPS que avance ni excursiones "en curso", y cambiar el tamaño de la flota obliga a editar a mano. No demuestra nada sobre el manejo del tiempo.
- **Aleatoriedad real + reloj del sistema.** Lo más rápido de escribir. Tests intermitentes, demo distinta en cada ejecución y bugs imposibles de reproducir.
- **Librería de datos falsos (p. ej. faker) con semilla.** Reproducible, pero añade una dependencia para algo que son 15 líneas, y su salida puede cambiar entre versiones de la librería, rompiendo el determinismo que se busca.
- **Generar "en directo" en cada consulta en vez de materializar.** Evita almacenar lecturas, pero hace muy difícil que las escrituras de H4 (asignar ruta, reconocer alerta) convivan con el estado generado. Ver ADR 0004.
- **Mockear el tiempo global en los tests (`vi.useFakeTimers`)** en lugar de inyectarlo. Funciona, pero el código de producción seguiría dependiendo de un global oculto; inyectar lo hace explícito y además permite el reloj simulado en ejecución real.

## Consecuencias

**A favor**

- El criterio de aceptación de H1 es un test trivial: dos ejecuciones con la misma semilla dan el mismo SHA-256. Hay además un test que cambia la hora del sistema y comprueba que el resultado no varía.
- Los tests pueden situarse en instantes exactos ("diez minutos después de empezar la excursión") sin esperas ni mocks globales.
- Cualquier bug visto en la demo se reproduce con `FLEET_SEED`.

**En contra / a vigilar**

- Los datos generados son parte del contrato: cambiar el generador cambia la demo y puede romper tests que asumían algo de la semilla 42. Mitigación: los tests eligen sus datos dinámicamente (p. ej. "la primera ruta asignada") en lugar de codificar ids.
- El reloj simulado sale de la ventana a los ~4,5 días de tener el proceso encendido; a partir de ahí no hay rutas ni lecturas nuevas. Aceptable para una demo; un sistema real no tendría ventana.
- mulberry32 no es criptográfico. No importa: solo genera datos sintéticos, nunca tokens ni secretos (los tokens de confirmación de H4 usarán `node:crypto`).
