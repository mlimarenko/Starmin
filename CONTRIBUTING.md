# Contributing

Starmin is public open-source code. Keep it free of any deployment's details: no
real domains, host names, IP addresses, user names, organisation names, ticket IDs
or internal links. Use `example.com`/`example.org` in examples and tests.

## Conventions

- Code, comments, documentation and API messages are in English. User-facing text
  goes through the i18n catalogues in `web/src/i18n/{en,ru}.json`; add new keys to
  both.
- Commits use Conventional Commits without ticket IDs, for example
  `feat(queue): retry a queued message`.
- API errors carry a stable `code` (such as `address.taken`) and an English
  `message`; the UI translates by `code`.
- Backend sections live in `backend/src/routes/<section>.rs`, each exposing
  `router()` and `Api` (OpenAPI). Register them in `routes/mod.rs` only.
- Every state change and every read of someone else's mail goes through
  `audit::run`.
- Stalwart is the only source of truth for the directory. Do not cache it beyond
  `directory::Directory`, and invalidate that cache after a change.

## Checks

Rust and Node.js are required. Database-backed route tests need PostgreSQL: set
`STARMIN_TEST_REQUIRE_DB=1` and `DATABASE_URL` before running the suite.

```sh
make check
```

The target runs backend formatting, Clippy and tests, then the web typecheck,
lint, tests and both SPA builds. Run the smallest relevant check while iterating;
`make check` is the full local suite.

After changing the API, regenerate the committed contracts and client:

```sh
make openapi
```

## Local development

You need Rust, Node.js, PostgreSQL and a reachable Stalwart instance. Run the
backend and the two Vite dev servers in separate terminals:

```sh
cd backend
STARMIN__SERVER__ADMIN__PUBLIC_ORIGIN=http://localhost:5173 \
STARMIN__SERVER__USER__PUBLIC_ORIGIN=http://localhost:5174 \
STARMIN__SERVER__USER_BASE_PATH=/ \
cargo run -- serve

cd ../web
npm ci
npm run dev -- --mode admin   # http://localhost:5173
npm run dev -- --mode user    # http://localhost:5174
```

The two Vite dev servers each serve `/`, so start the backend with a root webmail
path for development. Their `/api/v1/` proxies reach backend ports 8080 and 8081
without rewriting `Host` or `Origin`; register personal OAuth callbacks with the
exact browser origin.

## Submitting changes

Open a pull request on [GitHub](https://github.com/mlimarenko/starmin) with the
problem, the change and the checks you ran. Do not include credentials, private
installation data, session dumps or local environment files. Report suspected
vulnerabilities privately as described in [Security](SECURITY.md).
