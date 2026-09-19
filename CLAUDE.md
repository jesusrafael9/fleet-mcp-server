# CLAUDE.md — fleet-mcp-server

## Contexto

Proyecto de portafolio público de Jesus Cardozo. Servidor MCP en TypeScript sobre un dominio simulado de logística de flotas. La especificación completa está en `SPEC.md`: **es la fuente de verdad**. Si algo no está en `SPEC.md`, pregunta antes de añadirlo.

## Idioma

- Conversa conmigo en **español**.
- Código, comentarios, nombres, commits y `README.md` en **inglés** (el README lleva un resumen en español al final).
- `SPEC.md` y los ADR pueden estar en español.

## Stack

Node.js LTS · TypeScript `strict` · `@modelcontextprotocol/sdk` · Zod · better-sqlite3 · Vitest · ESLint + Prettier · Docker · GitHub Actions.

**Antes de implementar**, comprueba en la documentación oficial la versión estable actual del SDK de MCP y su API (registro de tools, transportes stdio y Streamable HTTP). No te fíes de memoria: ha cambiado entre versiones. Verifica también la sintaxis actual de `claude mcp add`.

## Comandos (créalos así en `package.json`)

`npm run dev:stdio` · `npm run dev:http` · `npm run seed` · `npm test` · `npm run lint` · `npm run build` · `npm run audit:tail`

## Forma de trabajo

1. **Un hito de `SPEC.md` por sesión**, en orden (H1 → H5). No adelantes trabajo de hitos futuros.
2. **Plan antes de código**: dime los pasos y espera mi OK.
3. **Tests primero** en simulador, permisos y tokens de confirmación.
4. Commits pequeños con mensajes tipo *conventional commits* (`feat:`, `test:`, `docs:`…). No hagas push sin que yo lo pida.
5. Al cerrar un hito: ejecuta lint + tests, enséñame cómo probarlo a mano y actualiza `README.md` para que solo describa lo que ya funciona.
6. **Pregunta antes de añadir dependencias** que no estén en el stack.

## Reglas de arquitectura

- `src/domain` y `src/simulator` no importan nada de `src/mcp`.
- Un archivo por tool: schema Zod de entrada y salida + handler fino (validar → permisos → dominio → auditar).
- Nada de `any`. Errores de dominio tipados; nunca filtrar trazas internas al cliente MCP.
- Reloj y semilla siempre inyectados; ningún test depende de la hora real.

## Seguridad (no negociable)

- Ningún secreto en el repo. `.env.example` sin valores. `.gitignore` desde el primer commit.
- Los tools no acceden a shell, archivos ni red.
- Todo texto libre que venga de datos se devuelve etiquetado como contenido no confiable.
- Nada de datos, nombres o código de empresas reales: todo es sintético.

## ADRs

Cuando tomemos una decisión de las listadas en `SPEC.md` §10, crea el borrador en `docs/adr/NNNN-titulo.md` (contexto, decisión, alternativas, consecuencias) y **pídeme que lo revise**: los ADR los firmo yo.
