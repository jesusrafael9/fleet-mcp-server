# ADR 0004 — SQLite frente a memoria o Postgres para este tamaño

- **Estado:** borrador — pendiente de revisión y firma de Jesus Cardozo
- **Fecha:** 2026-09-20
- **Hito:** H1

## Contexto

El servidor necesita guardar:

- el estado de la flota que produce el simulador (12 camiones, 56 rutas, ~230 entregas, ~10.000 lecturas de temperatura, una quincena de alertas por semana simulada);
- a partir de H3, tokens de API (como hash) y un registro de auditoría;
- a partir de H4, el efecto de las escrituras (asignaciones, cambios de ventana, alertas reconocidas) y los tokens de confirmación, con garantías de idempotencia.

El volumen es minúsculo. Las restricciones que de verdad pesan son otras: que clonar y probar el proyecto sea cuestión de un minuto, que las escrituras de H4 sean atómicas, y que la auditoría sobreviva a un reinicio.

## Decisión

**SQLite mediante `better-sqlite3`**, con un único archivo (`data/fleet.db`, fuera de git).

- El dominio define la interfaz `FleetRepository`; `SqliteFleetRepository` la implementa. El dominio no sabe que existe SQL.
- Tablas `STRICT`, claves foráneas activadas, `CHECK` en booleanos y enumerados, WAL en bases de archivo.
- Todo valor llega a SQL como parámetro enlazado; nunca se concatena texto.
- `npm run seed` reemplaza el estado completo en **una transacción**: o queda el mundo nuevo entero o el anterior intacto.
- Los tests usan bases `:memory:`. La misma batería de tests de contrato se ejecuta contra SQLite y contra un repositorio en memoria de referencia, para que no puedan divergir.

## Alternativas consideradas

- **Solo memoria.** Lo más simple para H1 y H2. Se descarta porque la auditoría (H3) se perdería al reiniciar —justo cuando más falta hace— y porque la idempotencia de H4 exige que un token ya usado siga usado tras un reinicio. Además, con el transporte stdio cada cliente lanza su propio proceso: sin almacenamiento compartido, dos clientes verían flotas distintas tras la primera escritura.
- **PostgreSQL.** Es lo que usaría con varios clientes concurrentes escribiendo. Aquí obliga a levantar un servicio para probar un proyecto de portafolio, complica la CI y no aporta nada a este volumen. `SPEC.md` §5 deja fuera de alcance otra persistencia.
- **Archivo JSON.** Sin transacciones ni índices; una escritura interrumpida corrompe el estado. Inaceptable para auditoría.
- **`node:sqlite` (módulo integrado de Node).** Evitaría una dependencia nativa. Se descarta por ahora porque `better-sqlite3` está en el stack acordado, su API síncrona y sus tipos están más asentados, y publica binarios precompilados para las plataformas que usamos. Migrar sería barato: todo el SQL vive tras `FleetRepository`.

## Consecuencias

**A favor**

- Cero infraestructura: `npm install && npm run seed` y funciona; la CI no necesita servicios.
- API síncrona: los handlers quedan lineales y las transacciones de H4 (validar token → aplicar efecto → marcar token → auditar) son un bloque atómico sin carreras dentro del proceso.
- Tests de integración rápidos y aislados con `:memory:`.

**En contra / a vigilar**

- `better-sqlite3` es un módulo **nativo**. La versión 13 trae binarios precompilados (linux, macOS, Alpine; x64 y arm64), pero su script de instalación por defecto es `node-gyp rebuild`, que falla sin Python ni compilador. Está **denegado** explícitamente en `allowScripts` de `package.json` para usar siempre el binario precompilado; lo detectó un ensayo de `npm ci` en un contenedor limpio. Por el mismo motivo, en el contenedor de desarrollo `node_modules` vive en un volumen de Docker y no se comparte con el host.
- Un solo escritor a la vez. Irrelevante aquí; sería el primer límite real con muchos clientes HTTP escribiendo.
- **Para pasar a un sistema real con varios clientes**: implementar `FleetRepository` sobre PostgreSQL, mover la auditoría a un almacén de solo anexado y sustituir el simulador por los sistemas de origen. El dominio y la capa MCP no cambiarían; ese es el motivo de que la interfaz pertenezca al dominio y no al almacenamiento.
