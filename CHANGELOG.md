# Changelog

All notable changes to this project are documented here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses [Semantic Versioning](https://semver.org/).

## [0.1.0] - 2026-12-31

First version: the five milestones of [SPEC.md](SPEC.md).

### Added

- **Deterministic simulator** (H1): 12 trucks, 10 drivers, 8 routes a day, temperature readings every 5 minutes with excursions and alerts, all a pure function of `FLEET_SEED`; injectable clock and simulated time.
- **Six read tools** (H1) over stdio: `list_trucks`, `get_truck_status`, `get_temperature_history`, `list_temperature_alerts`, `list_routes`, `get_driver_schedule`, with strict Zod input and published output schemas.
- **Resources and prompts** (H2): `fleet://trucks/{id}`, `fleet://routes/{date}`, `fleet://alerts/open`; `daily_fleet_briefing`, `investigate_temperature_excursion`; completions for ids and dates.
- **Scopes** (H3): `fleet:read`, `fleet:write`, `alerts:ack`. A client only sees the tools its scopes allow and cannot call the rest by name. stdio takes them from `FLEET_SCOPES` and defaults to read-only.
- **Audit log** (H3): one row per call in `audit_log`, with redacted arguments, including calls rejected before any handler runs. Append-only, enforced by the database. `npm run audit:tail` prints the latest entries.
- **Tools with an effect** (H4): `assign_route`, `reschedule_delivery`, `acknowledge_alert`, with two-step confirmation (single-use token, 5-minute expiry, bound to client, tool and arguments) and idempotent replay of the stored result.
- **Streamable HTTP transport** (H5): `POST /mcp`, stateless, with bearer tokens checked against `api_tokens` (stored as hashes, with scopes and an active flag), per-token rate limit, body size limit, origin check and a health check. `npm run dev:http` runs it; `npm run token` creates, lists and revokes tokens.
- **Docker** (H5): production `Dockerfile` and `compose.yaml`; `docker compose up` serves HTTP on port 3400 and seeds the fleet on first start.
- **Demo** (H5): `npm run demo`, a scripted MCP client that walks through the scenario of the spec, and [docs/demo.md](docs/demo.md) with its captured output.
- **Untrusted text**: free text from data is returned under `untrusted_text`, sanitised and labelled, and never appears in prompts or in confirmation summaries.
- ADRs 0003 and 0004 (accepted), 0001 and 0002 (proposed).

### Changed

- The fleet tables of the database have a schema version. A database created before this version gets its fleet tables rebuilt empty on first use: run `npm run seed` again.
