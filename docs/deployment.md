# Deployment

Starmin runs next to an existing Stalwart server. The release archive contains
the installer (`install.sh`), the Compose project (`compose.yaml`) and the
settings example (`.env.example`).

## Install

You need Linux, Docker Engine with Compose v2 or later and a Stalwart server
reachable over HTTPS. Give the service account the admin role and the
`impersonate` permission. Starmin uses the account for management calls.

Run this in an interactive terminal with Bash, curl and GNU tar. The installer
downloads the tagged release into a new `starmin/` directory:

```sh
curl -fsSL https://raw.githubusercontent.com/mlimarenko/Starmin/v1.1.1/install.sh | bash
```

Run subsequent Compose commands inside `starmin/`. If you already unpacked the
[release archive](https://github.com/mlimarenko/Starmin/releases), run
`bash install.sh` there instead.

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

After installation, administration is at <http://localhost:8080/admin/> and
personal webmail at <http://localhost:8080/>. See
[Where to open Starmin](#where-to-open-starmin) for listeners, external paths and
reverse proxies.

Compose publishes one Nginx entrypoint on `127.0.0.1:8080`. Inside the Compose
network the admin process listens on `0.0.0.0:8080` and the webmail process on
`0.0.0.0:8081`; both serve their application from `/`. The base paths are only
the external mounts: the bundled Nginx removes the `/admin` prefix with a
trailing-slash `proxy_pass` and redirects bare `/admin` to `/admin/`. Compose
mounts `./deploy/nginx.conf` read-only at
`/etc/nginx/conf.d/default.conf`. Keep `127.0.0.1:8080` on loopback and put an
HTTPS reverse proxy on the same host for remote access. The image is
[`pipingspace/starmin`](https://hub.docker.com/r/pipingspace/starmin).

Personal webmail also needs a native OAuth client in Stalwart. Set
`STARMIN__SERVER__USER__PUBLIC_ORIGIN` to its HTTPS origin, register
`<origin><user_base_path>/api/v1/auth/sso/callback`, uncomment the
`STARMIN__USER__AUTH__*` block in `.env`, and apply the settings with
`docker compose up -d`; see
[authentication prerequisites](webmail.md#authentication-prerequisites).

## Release checks

The footer shows the installed version and links to a newer stable release
when one is available. Both interfaces share a server-side check of the
public Starmin release on `api.github.com` over HTTPS. The request sends no
account or mailbox data. If outbound HTTPS is blocked, the installed version
stays visible and both interfaces continue to work.

## Where to open Starmin

One Starmin process serves two React apps. Each internal listener serves its own
pages, assets and API from `/`. These are the Compose defaults:

| App | Internal listener | Public URL | External path |
| --- | --- | --- | --- |
| Administration | `0.0.0.0:8080` | `http://localhost:8080/admin/` | `STARMIN__SERVER__ADMIN_BASE_PATH=/admin` |
| Personal webmail | `0.0.0.0:8081` | `http://localhost:8080/` | `STARMIN__SERVER__USER_BASE_PATH=/` |

In the Compose `.env`, both `PUBLIC_ORIGIN` values are
`http://localhost:8080`. A base path only declares where the browser sees the
app; it does not change the listener's own routes. The request must reach the
listener with the prefix removed. Set the
environment variables and apply them with `docker compose up -d`; an
environment change needs a recreated container, not a restart. No frontend
rebuild is needed.
`BIND` is the address inside the server or container. `PUBLIC_ORIGIN` is what the
browser sees: scheme, host and optional port, **without** a path. Use HTTPS except
on localhost. For paths, use `/` or a prefix such as `/tools/inbox` without a
trailing slash; update the Nginx location to match. The entrypoint redirects the
bare prefix to its slash form. The startup log shows `admin_url` and
`webmail_url` alongside the two listen addresses.

### One public host and port

For a deployment where both surfaces share one public origin, keep the bundled
paths and point the HTTPS proxy at the published Nginx:

```dotenv
STARMIN__SERVER__ADMIN__PUBLIC_ORIGIN=https://portal.example.com
STARMIN__SERVER__USER__PUBLIC_ORIGIN=https://portal.example.com
STARMIN__SERVER__ADMIN_BASE_PATH=/admin
STARMIN__SERVER__USER_BASE_PATH=/
```

```caddyfile
portal.example.com {
    reverse_proxy 127.0.0.1:8080
}
```

The Nginx container is the only entrypoint for both apps: it routes `/admin/`
and its subtree to the admin listener after removing the prefix, and everything
else to the webmail listener. Do not add a second path router in front of it.
Preserve the original `Host`.

To move the panel to `/panel`, set `STARMIN__SERVER__ADMIN_BASE_PATH=/panel`
and change both `/admin` locations and the redirect target in `deploy/nginx.conf`.
Run `docker compose up -d --force-recreate starmin nginx` to apply both changes.
Two non-root paths must be disjoint. Do not shadow the root app's routes, such
as `/api`, `/assets` or `/login`. If Stalwart also serves `/login` on this host,
put the panel under a prefix or on another host and
[reserve the native routes](authentication.md#personal-users-and-listeners).

### Two public DNS names

Use a different public host for each app and set both external paths to `/`:

```dotenv
STARMIN__SERVER__ADMIN__PUBLIC_ORIGIN=https://admin.example.com
STARMIN__SERVER__USER__PUBLIC_ORIGIN=https://mail.example.com
STARMIN__SERVER__ADMIN_BASE_PATH=/
STARMIN__SERVER__USER_BASE_PATH=/
```

The published Nginx selects the listener by host name, so give each name its
own server block in `deploy/nginx.conf`:

```nginx
client_max_body_size 36m;

server {
    listen 80;
    server_name admin.example.com;
    location / {
        proxy_set_header Host $http_host;
        proxy_pass http://starmin:8080;
    }
}

server {
    listen 80;
    server_name mail.example.com;
    location / {
        proxy_set_header Host $http_host;
        proxy_pass http://starmin:8081;
    }
}
```

Terminate TLS on the external proxy with one server block per name and forward
both names to `127.0.0.1:8080`, preserving `Host`. For example, with Caddy on the
Docker host:

```caddyfile
admin.example.com {
    reverse_proxy 127.0.0.1:8080
}

mail.example.com {
    reverse_proxy 127.0.0.1:8080
}
```

With both external paths at `/` there is no prefix to remove and no shared path
space to divide. Do not put both identical public URLs on one origin: choose
separate host names, as here, or keep the path layout above.

### Sign-in and health checks

Register each app's exact public URL followed by its base path and
`api/v1/auth/sso/callback` with its identity provider. The Compose defaults are
`http://localhost:8080/admin/api/v1/auth/sso/callback` and
`http://localhost:8080/api/v1/auth/sso/callback`. In the single-host example the
callbacks are `https://portal.example.com/admin/api/v1/auth/sso/callback` and
`https://portal.example.com/api/v1/auth/sso/callback`; with two names they are
`https://admin.example.com/api/v1/auth/sso/callback` and
`https://mail.example.com/api/v1/auth/sso/callback`. Configure
[personal OAuth](webmail.md#authentication-prerequisites) separately. Personal
OAuth requires HTTPS even for local sign-in. Check `/admin/api/v1/health` and
`/api/v1/health` respectively. When moving a mount, update the proxy, callback
and external checks together.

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

### PostgreSQL 18 to 19

New installations use `postgres:19-trixie`. An image change does not convert
an existing database. To update Starmin first, retain `postgres:18` in
`compose.yaml` and the existing volume. Do not run `docker compose down -v`.

Before switching database versions, take an online backup and verify it on a
separate volume. Follow the [PostgreSQL major upgrade procedure](https://www.postgresql.org/docs/19/upgrading.html)
using `pg_upgrade` or a logical transfer. Keep the original volume and
matching `.env` and `secrets/` until you have verified the migrated database,
operator accounts and both interfaces. Do not send writes to both databases.

### Upgrading a previous installation

Installations from releases that published the admin and webmail listeners
directly on `127.0.0.1:8080` and `127.0.0.1:8081` need the new entrypoint. Keep
`.env`, `secrets/` and the PostgreSQL volume, and replace `compose.yaml` and
`deploy/nginx.conf` from the new release. Then change the four values in `.env`:

```dotenv
STARMIN__SERVER__ADMIN__PUBLIC_ORIGIN=http://localhost:8080
STARMIN__SERVER__USER__PUBLIC_ORIGIN=http://localhost:8080
STARMIN__SERVER__ADMIN_BASE_PATH=/admin
STARMIN__SERVER__USER_BASE_PATH=/
```

Stop the old stack, apply the settings with `docker compose up -d`, and update
the webmail OAuth callback to the new origin and path. Port `8081` is no longer
published; the admin panel is at `/admin/` and webmail at `/`. If a reverse proxy
in front previously preserved `/mailbox`, point it at `127.0.0.1:8080` and let
the bundled Nginx route the paths. A custom external path needs a matching
Nginx location that removes its prefix.
