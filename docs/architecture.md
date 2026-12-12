# Architecture

Starmin is one Rust process that serves two React applications and two API
surfaces. Both applications reach Stalwart over its native JMAP API.

```text
Admin panel ──> :8080 (AdminState) ─┬─> Stalwart management API and JMAP
                                    ├─> Stalwart Prometheus endpoint
                                    └─> PostgreSQL
Webmail ──────> :8081 (UserState) ──┬─> Stalwart JMAP with the user's token
                                    └─> PostgreSQL
```

Stalwart is the only source of truth: Starmin keeps no copy of the directory. The
service account needs the admin role; mailbox access uses Stalwart impersonation
(`<mailbox>%<service account>`).

The second listener, `:8081`, serves the personal SPA with its own router and
`UserState`, using only that user's native OAuth bearer token and fixed personal
JMAP accounts; no service password or administrator client is reachable through
user state. Both sockets bind before either accepts requests, and HTTP separation
inside one process is not process-level compromise isolation. See
[authentication](authentication.md) for the boundary between the two surfaces.

## Repository layout

| Directory | Contents |
| --- | --- |
| `backend/` | Rust server: API, authentication, audit log; serves the built UI |
| `web/` | Separate React entry points for the panel (`src/main.tsx`) and webmail (`src/user/main.tsx`), shared components and translations |
| `compose.yaml`, `install.sh` | Installation with PostgreSQL and an existing Stalwart server |
| `deploy/` | Isolated Stalwart integration tests and browser fixtures |
| `docs/` | Deployment, configuration, operations and API contracts |

The backend serves the API and the built UI. The web build produces separate
admin and user bundles; the container image copies both under `/app/web`.

## Settings and secrets

Settings are read from `backend/config/default.toml` and overridden by
`STARMIN__<SECTION>__<KEY>` environment variables. Passwords, OAuth client
secrets and encryption keys are always file paths; no secret is stored in the
configuration file or the image. See [configuration](configuration.md).
