# Changelog

## 1.1.1

- New Docker Compose installations use PostgreSQL 19. Existing PostgreSQL 18
  volumes require a [major upgrade](docs/deployment.md#postgresql-18-to-19)
  before switching the database image. Do not remove the old volume.

## 1.1.0

- Return from a mailbox to the same filtered page, scroll position and
  focused row. If the mailbox is gone, focus moves to a nearby row.
- Resize, reorder and hide mailbox columns. The layout is saved per operator
  in this browser and can be reset without clearing filters.
- Restore the open message, folder and search after a reload or browser
  navigation. Search text stays out of the webmail URL.
- API clients searching personal mail must now send `X-Mail-Search` instead
  of the `q` query parameter. See [webmail](docs/webmail.md) for the encoding.
- Choose a parent or destination folder one level at a time, with the full
  path visible for folders that share a name.
- Group explicitly linked webmail and admin identities in the audit log
  without rewriting the original records.

## 1.0.0

- Click the logo or product name to collapse the admin sidebar. Starmin
  remembers the layout and keeps every section accessible by its icon.
- Change language and theme from the account menu. Find directory groups,
  resources, roles and OAuth clients under **Groups and resources**.
- See the installed version, API documentation and available updates in the
  footer of both administration and webmail.
- The audit log shows logins consistently, lists distinct display names
  separately and identifies automatic tasks and pre-login events.
- Webmail supports bulk selection, more reliable link editing, improved
  HTML message rendering and a revised calendar toolbar.
- Fixed clipped keyboard focus on tabs and unified section navigation on
  desktop and mobile.

## 0.0.4

- Install Starmin with one curl command. The installer downloads the matching
  release into `starmin/` and starts the Docker Compose services.

## 0.0.3

- Compose now serves webmail at `/` and administration at `/admin/` through
  Nginx. Both internal listeners serve `/`. Update existing proxies to strip
  the public prefix before forwarding requests.
- Added the read-only `auditor` role for inspecting the directory, mailbox
  contents, metrics and server settings.
- Added a webmail and administration demo to the README.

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
