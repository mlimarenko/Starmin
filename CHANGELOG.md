# Changelog

## 0.0.2

- Updated the administration and webmail interfaces with consistent controls,
  page headers and bulk actions.
- Added folder hierarchy search and improved calendar layouts, including event
  placement across daylight saving transitions.
- Kept the domain filter available at narrow widths.

## 0.0.1

Initial release for self-hosted Stalwart servers.

### Included

- Administration panel for Stalwart: mailboxes, aliases, mailing lists, delivery
  rules, the delivery queue, spam policy, server settings, background tasks and
  reports, the audit log and branded appearance.
- Personal webmail with native OAuth sign-in, folders, search, attachments,
  contacts, calendars and message composition.
- Scoped, expiring API tokens for REST and MCP, with generated OpenAPI
  documentation and a self-hosted Swagger UI.
- Independent administration and webmail listeners, each with its own public
  origin, mount path and session.
- Docker Compose installer with PostgreSQL, local administrator sign-in and
  file-based secrets. External error reporting is off by default.
