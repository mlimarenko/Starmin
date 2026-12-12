# Security

Report suspected vulnerabilities privately to the maintainers through GitHub's
private vulnerability reporting for this repository (`Security` → `Report a
vulnerability`, or
[open an advisory](https://github.com/mlimarenko/starmin/security/advisories/new)).
Do not open a public issue or include credentials, session data or other secrets
in a report.

Describe the affected version, the impact and a minimal reproduction with
synthetic data.

## Operating safely

Installation operators protect credentials, storage, authentication and network
boundaries as described in [deployment](docs/deployment.md) and
[authentication](docs/authentication.md). In particular:

- Keep secret files owner-readable only and back them up with the database.
- Publish Starmin on loopback behind a reverse proxy that terminates HTTPS.
- Use a dedicated Stalwart service account with the admin role and do not reuse
  its password elsewhere.
- Register exact OAuth callbacks and keep the webmail session key with the
  database it belongs to.
