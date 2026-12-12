# Deployment

Starmin runs next to an existing Stalwart server. The release archive contains
the installer (`install.sh`), the Compose project (`compose.yaml`) and the
settings example (`.env.example`).

## Install

You need Linux, Docker Engine with Compose v2 or later and a Stalwart server
reachable over HTTPS. Give the service account the admin role and the
`impersonate` permission. Starmin uses the account for management calls.

Download the release archive from
[Releases](https://github.com/mlimarenko/starmin/releases), unpack it and run the
installer from that directory:

```sh
bash install.sh
```

The installer asks for the Stalwart address, the service account login and
password, and a password for the local administrator. It creates `.env` from
`.env.example`, substituting the Stalwart URL and service login, writes the
secret files with mode `0400` under `secrets/` (database password, Stalwart
password, administrator hash and webmail session key), hashes the administrator
password with the release image, and runs
`docker compose up -d --wait --wait-timeout 120`. `STARMIN_UID` is the owner of
the secret files and the container user that reads them. The installer does not
contact Stalwart or create accounts.

The installer only creates a fresh installation. If `.env` already exists, it
leaves the settings, secrets and data untouched and exits. An existing
installation is started with `docker compose up -d`.

After installation, administration is at <http://localhost:8080/> and personal
webmail at <http://localhost:8081/mailbox/>. See
[Where to open Starmin](#where-to-open-starmin) for listeners, mount paths and
reverse proxies.

Keep both published ports bound to `127.0.0.1` and put a reverse proxy on
the same host for remote access. The image is
[`pipingspace/starmin`](https://hub.docker.com/r/pipingspace/starmin).

Personal webmail also needs a native OAuth client in Stalwart. Set
`STARMIN__SERVER__USER__PUBLIC_ORIGIN` to its HTTPS origin, uncomment the
`STARMIN__USER__AUTH__*` block in `.env`, and apply the settings with
`docker compose up -d`; see
[authentication prerequisites](webmail.md#authentication-prerequisites).

## Where to open Starmin

One Starmin process serves two React apps. Each listener serves its own pages,
assets and API. These are the defaults for the built application:

| App | Listen address | Public URL | Path setting |
| --- | --- | --- | --- |
| Administration | `0.0.0.0:8080` | `http://localhost:8080/` | `STARMIN__SERVER__ADMIN_BASE_PATH=/` |
| Personal webmail | `0.0.0.0:8081` | `http://localhost:8081/mailbox/` | `STARMIN__SERVER__USER_BASE_PATH=/mailbox` |

Set the environment variables and apply them with `docker compose up -d`; an
environment change needs a recreated container, not a restart. No frontend
rebuild is needed.
`BIND` is the address inside the server or container. `PUBLIC_ORIGIN` is what the
browser sees: scheme, host and optional port, **without** a path. Use HTTPS except
on localhost. For paths, use `/` or a prefix such as `/tools/inbox` without a
trailing slash. Starmin redirects the bare prefix to its slash form. The startup
log shows `admin_url` and `webmail_url` alongside the two listen addresses.

### One public host and port

For a deployment where both surfaces share one public origin, set these values
in `.env`:

```dotenv
STARMIN__SERVER__ADMIN__PUBLIC_ORIGIN=https://portal.example.com
STARMIN__SERVER__USER__PUBLIC_ORIGIN=https://portal.example.com
STARMIN__SERVER__ADMIN_BASE_PATH=/
STARMIN__SERVER__USER_BASE_PATH=/mailbox
```

Route the exact prefix **and** its subtree to the corresponding listener. Preserve
the path and `Host`. For example, with Caddy on the Docker host:

```caddyfile
portal.example.com {
    @webmail path /mailbox /mailbox/*
    reverse_proxy @webmail 127.0.0.1:8081
    reverse_proxy 127.0.0.1:8080
}
```

This leaves `/mailboxes` on the admin listener. To serve webmail at `/` and the
panel at `/panel`, set the paths to `/` for the user and `/panel` for the admin,
route `/panel` and `/panel/*` to 8080, and send the rest to 8081. Two non-root
paths must be disjoint. Do not shadow the root app's routes, such as `/api`,
`/assets` or `/login`. If Stalwart also serves `/login` on this host, put the
panel under a prefix or on another host and
[reserve the native routes](authentication.md#personal-users-and-listeners).

### Both apps at `/`

Use different public hosts or ports. For example, to keep the default listeners
and publish both on the same host through two HTTPS ports:

```dotenv
STARMIN__SERVER__ADMIN__PUBLIC_ORIGIN=https://portal.example.com:8443
STARMIN__SERVER__USER__PUBLIC_ORIGIN=https://portal.example.com:9443
STARMIN__SERVER__ADMIN_BASE_PATH=/
STARMIN__SERVER__USER_BASE_PATH=/
```

Forward 8443 to 8080 and 9443 to 8081. Different **internal** ports alone cannot
distinguish two identical public URLs. To change the listeners themselves, set
`STARMIN__SERVER__ADMIN__BIND` and `STARMIN__SERVER__USER__BIND` and update any
container port mappings to match.

### Sign-in and health checks

Register each app's exact public URL followed by `api/v1/auth/sso/callback` with
its identity provider. In the single-host example the callbacks are
`https://portal.example.com/api/v1/auth/sso/callback` and
`https://portal.example.com/mailbox/api/v1/auth/sso/callback`. Configure
[personal OAuth](webmail.md#authentication-prerequisites) separately. Personal
OAuth requires HTTPS even for local sign-in. Check `/api/v1/health` and
`/mailbox/api/v1/health` respectively. When moving a mount, update the proxy,
callback and external checks together.

## Configuration

Settings come from `backend/config/default.toml`; every key can be overridden as
`STARMIN__<SECTION>__<KEY>`. Secrets are file paths (`*_file`). The
[configuration reference](configuration.md) lists the keys, including optional
error reporting.

## Upgrade and rollback

Upgrade the image and its database schema together. Before an upgrade, take a
database snapshot, verify that it restores, and keep the encrypted webmail
session key that belongs to that database. A rollback needs both the previous
image and the matching database snapshot; an image-only rollback is not enough.
Stop panel writes while the old image runs against the restored database.

Keep `.env`, the secret files and the PostgreSQL volume across upgrades. The
installer only creates a fresh installation; an existing stack is managed with
Compose.
