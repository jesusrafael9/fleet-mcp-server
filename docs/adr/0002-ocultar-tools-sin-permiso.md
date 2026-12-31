# ADR 0002 — Ocultar los tools sin permiso en lugar de devolver "denegado"

- **Estado:** propuesto — pendiente de revisión de Jesus Cardozo
- **Fecha:** 2026-12-31
- **Hito:** H3

## Contexto

El servidor tiene tres _scopes_ (`fleet:read`, `fleet:write`, `alerts:ack`) y cada capacidad exige exactamente uno. Un cliente puede tener cualquier combinación: por stdio vienen de `FLEET_SCOPES` (por defecto, solo lectura) y por HTTP, del token.

Hay que decidir qué ve un cliente de lo que **no** puede usar. Las dos opciones clásicas:

- **Listar todo y denegar al llamar**: el catálogo es igual para todos y la llamada sin permiso devuelve un error.
- **Ocultar**: cada cliente solo ve lo que puede usar.

En una API para personas la diferencia es de ergonomía. Aquí el consumidor es un modelo, y el catálogo de _tools_ es parte de su contexto: lo lee entero en cada conversación y decide a partir de él.

## Decisión

1. **El catálogo se filtra por _scopes_.** `tools/list` solo devuelve los _tools_ que el cliente puede usar. Los _resources_ y los _prompts_ exponen o conducen a datos de la flota, así que solo existen para quien tiene `fleet:read`.
2. **Dos cerrojos.** Ocultar no basta: `tools/call` vuelve a comprobar el _scope_ antes de validar argumentos o tocar el dominio. Adivinar el nombre de un _tool_ oculto no sirve de nada.
3. **Un _tool_ oculto y uno inexistente responden igual** (`tool_not_available`, sin repetir el nombre). El cliente no puede sondear qué le falta.
4. **En la auditoría sí se distinguen**: la llamada a un _tool_ que existe pero no está permitido queda como `denied`; la de un nombre desconocido, como `error` y con el nombre sustituido por `unknown` (es texto del cliente y no se guarda). El operador ve los intentos; el cliente, no.
5. **Un permiso nunca implica otro.** `fleet:write` no incluye `fleet:read`. Un nombre de _scope_ desconocido en la configuración es un error de arranque, no se ignora: una errata no puede ampliar ni quitar permisos en silencio.
6. **El servidor se construye por cliente**, con su identidad y sus _scopes_ fijos durante toda su vida. Las instrucciones sobre la confirmación en dos pasos solo se envían a quien puede cambiar algo.

Para poder cumplir el punto 2 y auditar también las llamadas que no llegan a ningún _handler_, `tools/list` y `tools/call` se sirven con _handlers_ propios sobre el `Server` de bajo nivel que expone `McpServer` (su uso previsto para "custom request handlers"). `McpServer` sigue sirviendo _resources_, _prompts_ y _completions_.

## Alternativas consideradas

- **Listar todo y devolver "denegado".** Más fácil de depurar ("existe, pero no tienes permiso"). Para un modelo es peor: ve herramientas que no puede usar, intenta usarlas, gasta turnos en errores, y además el catálogo le enseña toda la superficie de escritura a cualquier cliente de solo lectura, incluido uno manipulado por una _prompt injection_.
- **Ocultar sin volver a comprobar en la llamada.** Un solo cerrojo: bastaría conocer el nombre (están en el README) para saltárselo.
- **Respuesta distinta para "no existe" y "no permitido".** Útil para depurar, pero permite enumerar el catálogo completo llamando por nombre. La distinción se deja en la auditoría, que es donde le sirve al operador.
- **Usar el mecanismo `enable()`/`disable()` de `McpServer`.** Oculta del listado, pero la llamada a un _tool_ deshabilitado la rechaza el SDK antes de cualquier código propio: no hay dónde auditarla ni forma de igualar la respuesta a la de un _tool_ inexistente.
- **_Scopes_ jerárquicos** (`write` ⊃ `read`). Menos configuración, pero hace implícito lo que debe ser explícito, y un agente que solo reconoce alertas no necesita leer rutas.

## Consecuencias

**A favor**

- Mínimo privilegio también en lo que el modelo _sabe_: un cliente de solo lectura no tiene ningún _tool_ con efecto en su contexto. Es la primera barrera ante la nota hostil de los datos; la confirmación en dos pasos (ADR 0001) es la segunda.
- Menos ruido y menos _tokens_ de contexto: el modelo solo razona sobre lo que puede usar.
- El criterio de H3 es un test directo: un cliente sin `fleet:write` no ve `assign_route`, llamarlo no propone ni cambia nada, y el intento queda como `denied`.

**En contra / a vigilar**

- **Depurar permisos es menos evidente**: "no veo el _tool_" y "el _tool_ no existe" se parecen desde el cliente. Mitigación: el arranque escribe los _scopes_ en `stderr` y la auditoría registra cada `denied`.
- Los _scopes_ son fijos durante la conexión; nunca se emite `tools/list_changed`. Por HTTP no es un problema: el transporte es sin estado, cada petición se autentica y construye su propio servidor, así que revocar un token surte efecto en la siguiente petición.
- Los _handlers_ propios de `tools/list` y `tools/call` son código que hay que revisar al actualizar el SDK (formato del listado, conversión de Zod a JSON Schema). Hay tests que fijan el catálogo publicado.
- El README documenta los nueve _tools_: ocultar no es secreto, es reducir superficie por cliente.
