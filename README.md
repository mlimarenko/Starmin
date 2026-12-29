<p align="center">
  <img src="./web/public/favicon.svg" alt="Starmin" width="72">
</p>

<h1 align="center">Starmin</h1>
<p align="center">Mail administration and personal webmail for the <a href="https://stalw.art">Stalwart</a> mail server.</p>

<p align="center">
  <a href="https://github.com/mlimarenko/Starmin/stargazers"><img src="https://img.shields.io/github/stars/mlimarenko/Starmin?style=flat-square&amp;logo=github&amp;color=e3a008" alt="GitHub stars"></a>
  <a href="https://github.com/mlimarenko/Starmin/releases"><img src="https://img.shields.io/github/v/release/mlimarenko/Starmin?style=flat-square&amp;logo=github&amp;color=16855b" alt="Latest release"></a>
  <a href="https://hub.docker.com/r/pipingspace/starmin"><img src="https://img.shields.io/docker/pulls/pipingspace/starmin?style=flat-square&amp;logo=docker&amp;logoColor=white&amp;color=2496ed" alt="Docker pulls for pipingspace/starmin"></a>
  <a href="./LICENSE"><img src="https://img.shields.io/badge/license-AGPL--3.0--only-7654c4?style=flat-square" alt="License: AGPL-3.0-only"></a>
</p>

<p align="center">
  <a href="./docs/webmail.md"><img src="https://img.shields.io/badge/Stalwart-1.2.3%20JMAP-087f8c?style=flat-square" alt="Stalwart 1.2.3 JMAP"></a>
  <a href="./backend/Cargo.toml"><img src="https://img.shields.io/badge/Rust-1.101.0%20%C2%B7%20Axum%200.8.9-b84f2b?style=flat-square&amp;logo=rust" alt="Rust 1.101.0 and Axum 0.8.9"></a>
  <a href="./web/package.json"><img src="https://img.shields.io/badge/React-19.3.1%20%C2%B7%20TypeScript%206.0.3-3178c6?style=flat-square&amp;logo=react" alt="React 19.3.1 and TypeScript 6.0.3"></a>
  <a href="./compose.yaml"><img src="https://img.shields.io/badge/PostgreSQL-18-4169e1?style=flat-square&amp;logo=postgresql" alt="PostgreSQL 18"></a>
  <a href="./compose.yaml"><img src="https://img.shields.io/badge/Nginx-1.30.9-009639?style=flat-square&amp;logo=nginx" alt="Nginx 1.30.9"></a>
  <a href="./docs/api-tokens.md"><img src="https://img.shields.io/badge/API-REST%20%2B%20MCP-7050ac?style=flat-square&amp;logo=modelcontextprotocol" alt="REST and MCP API"></a>
</p>

<p align="center">
  <b>English</b> · <a href="./docs/ru/README.md">Русский</a>
</p>

Mailbox owners use [webmail](./docs/webmail.md) to read messages, manage contacts
and plan their calendars. Operators manage accounts and delivery in a separate
[admin panel](./docs/operations.md). Both apps connect to your existing Stalwart
server, where the directory and messages stay.

CI diagnostics run separately from publication. Request tests and coverage with
a web or API pipeline on the protected default branch using `checks=tests`.
SonarQube and Trivy run on their respective weekly schedules; the image scan uses
an image built in the same pipeline with a snapshot version.

![Starmin demo: personal webmail followed by the administration panel](./docs/starmin.gif)

## What it does

- Manage mailboxes, addresses, mailing lists, delivery rules and the delivery
  queue through the Stalwart API.
- Read a mailbox for support with audited, read-only access that preserves unread
  flags.
- Inspect spam policy, server settings, background tasks and reports.
- Issue scoped, expiring API and MCP tokens instead of sharing the service
  account.
- Give mailbox owners personal webmail with native OAuth sign-in, folders,
  search, attachments, contacts and calendars.

## Quick start

You need Linux, Docker Engine with Compose v2 or later, and a Stalwart server
reachable over HTTPS. Give Starmin a dedicated Stalwart service account with
the admin role and the `impersonate` permission.

Run this in a terminal from the directory where you want to create `starmin/`:

```sh
curl -fsSL https://raw.githubusercontent.com/mlimarenko/Starmin/v1.1.0/install.sh | bash
```

Enter the Stalwart URL, service login and password, then choose a local admin
password. The installer starts Starmin, PostgreSQL and the bundled Nginx. Sign
in as `admin` at <http://localhost:8080/admin/>. Back up `.env`, `secrets/` and
the database together. Run `cd starmin` before using `docker compose` commands.

## Addresses and sign-in

| Surface | Listener | Public URL | External path |
| --- | --- | --- | --- |
| Administration | `0.0.0.0:8080` | `http://localhost:8080/admin/` | `/admin` |
| Personal webmail | `0.0.0.0:8081` | `http://localhost:8080/` | `/` |

Compose publishes only the bundled Nginx on `127.0.0.1:8080`. Both Starmin
listeners serve their application from `/`; the base paths are external mounts
that Nginx removes before forwarding. Webmail sign-in stays disabled until you
[configure Stalwart OAuth](./docs/deployment.md#install) and an HTTPS origin.
You can [change either path](./docs/deployment.md#where-to-open-starmin) without
rebuilding, or serve both apps at `/` on different host names.

## Documentation

| Document | Covers |
| --- | --- |
| [Deployment](./docs/deployment.md) | install, listeners, paths, reverse proxy, upgrade |
| [Architecture](./docs/architecture.md) | process layout, listeners, repository |
| [Configuration](./docs/configuration.md) | settings, secrets and error reporting |
| [Operations](./docs/operations.md) | capabilities, roles, mail cleanup, server settings |
| [Personal webmail](./docs/webmail.md) | native OAuth, feature matrix and boundaries |
| [Authentication](./docs/authentication.md) | listeners, identities, sessions and permissions |
| [API tokens and clients](./docs/api-tokens.md) | REST, MCP, scoped credentials |
| [Sieve script format](./docs/sieve-format.md) | how delivery rules are stored in a mailbox |
| [Table query contract](./docs/table-query.md) | list, filter, sort and facet parameters |
| [Документация на русском](./docs/ru/README.md) | установка, запуск и эксплуатация |

## Development

Starmin is Rust (backend) and React (web), with PostgreSQL for its own state and
a reachable Stalwart instance.

```sh
make check
```

This runs the backend format, lint and test checks, then the web typecheck, lint,
tests and both SPA builds. Set `STARMIN_TEST_REQUIRE_DB=1` with a `DATABASE_URL`
to include the database-backed route tests.

[Contributing](./CONTRIBUTING.md) records the repository rules; report security
issues as described in [Security](./SECURITY.md).

## License

[GNU Affero General Public License v3.0 only](./LICENSE) (`AGPL-3.0-only`).
