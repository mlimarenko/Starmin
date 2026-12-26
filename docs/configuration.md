# Configuration

Settings come from [`backend/config/default.toml`](../backend/config/default.toml);
every key can be overridden with an environment variable
`STARMIN__<SECTION>__<KEY>` (for example `STARMIN__STALWART__BASE_URL`). Secrets
are passed only as file paths (`*_file`).

The installer creates `.env` from [`.env.example`](../.env.example); the
`STARMIN__USER__AUTH__*` block stays commented until you register a native OAuth
client and fill it in. Apply environment changes with `docker compose up -d`; a
restart does not recreate the container with a new `.env`.

## Key reference

| Key | Meaning |
| --- | --- |
| `server.admin.bind`, `server.user.bind` | Independent internal listeners, default ports 8080 and 8081; both serve from `/` |
| `server.admin.public_origin`, `server.user.public_origin` | External origins for callbacks and host checks |
| `server.admin_base_path`, `server.user_base_path` | External path prefixes for each UI and API; the proxy removes the prefix before forwarding; see [paths](deployment.md#where-to-open-starmin) |
| `server.admin.static_dir`, `server.user.static_dir` | Separate SPA output roots; empty disables that surface's static serving |
| `server.admin.trusted_proxies`, `server.user.trusted_proxies` | Exact reverse proxies whose client-address header is trusted by that surface |
| `user.upstream.base_url`, `user.upstream.connect_to` | Verified HTTPS native JMAP origin and optional connection override, without service credentials; the override does not bypass TLS hostname checks |
| `user.auth.*` | Native public OIDC client, encrypted-session file key and bounded session lifetimes; absent means user sign-in is unavailable |
| `database.*` | PostgreSQL connection; `password_file` |
| `stalwart.base_url` | Stalwart URL; TLS is verified against its host name |
| `stalwart.connect_to` | Optional `ip:port` to connect to instead of resolving the host |
| `stalwart.username`, `stalwart.password_file` | Service account |
| `stalwart.metrics.url` | Prometheus endpoint; defaults to `<stalwart.base_url>/metrics/prometheus` |
| `stalwart.metrics.username`, `stalwart.metrics.password_file` | Basic auth for the metrics endpoint (set both or neither) |
| `stalwart.metrics.scrape_interval_seconds` | Sampling cadence in seconds (5–86,400) |
| `stalwart.metrics.history_days` | How long the panel keeps its own samples (1–365 days) |
| `auth.local_admin.username`, `auth.local_admin.password_hash_file` | Local administrator; create the hash with `starmin hash-password` |
| `auth.oidc.*` | Issuer, client and groups claim; no role mapping |
| `auth.oidc.allowed_group` | Exact admission group (also `STARMIN__AUTH__OIDC__ALLOWED_GROUP`); never grants elevated roles |
| `error_reporting.dsn_file` | Sentry-compatible project DSN file for GlitchTip error reporting (defaults in `compose.yaml` to `deploy/observability/glitchtip-dsn`) |

## Error reporting

`compose.yaml` enables public OTLP export (`https://otel.piping.space`)
and mounts `deploy/observability/glitchtip-dsn` at `/run/error-reporting-dsn` by
default. Override `STARMIN__ERROR_REPORTING__DSN_FILE` to point at another file
containing your project's DSN, or set it empty to disable reporting. Set
`OTEL_LOGS_EXPORTER`, `OTEL_TRACES_EXPORTER`, and `OTEL_METRICS_EXPORTER` to
`none`, or set `OTEL_EXPORTER_OTLP_ENDPOINT` empty, to disable OTLP export.
HTTPS and numeric loopback HTTP are accepted by default. An unreadable or invalid
file also disables reporting.

When a mesh sidecar supplies mutual TLS, set
`STARMIN__ERROR_REPORTING__MESH_ORIGIN` to the receiver's exact HTTP origin with
a DNS name, such as `http://receiver.example.org:8000`. The DSN must match this
origin. An invalid origin disables reporting.

Both HTTP listeners share one reporter. It sends only the stable API codes
`internal` and `stalwart.unavailable` with envelope metadata. It does not send
caught error text, request data, mail, logs or traces. Delivery is best effort:
requests never wait for it, and the bounded queue drops new reports when full.
The worker attempts at most one send every five seconds, with a two-second timeout
including DNS and no retries or redirects.
