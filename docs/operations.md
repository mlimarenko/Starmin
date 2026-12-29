# Operations

The panel exposes the operational parts of a Stalwart installation that
administrators handle regularly. Stalwart remains the source of truth for mail,
mailboxes and server state; Starmin reads and writes it through the native API.

## What an operator can do

| Section | Actions |
| --- | --- |
| Mailboxes | Search, view usage and quota, create and edit, set a password, manage aliases, lock sign-in and sending, delete one or a selection |
| Addresses and lists | Mailing lists with members, aliases and authenticated sender rules |
| Native directory | Groups and calendar resources, aliases, delegates and directory permissions; native roles and OAuth registrations without client secrets |
| Delivery rules | Quarantine spam or blocked attachment types, forward within a date window, auto-reply with its own window — stored as the mailbox's Sieve script |
| Mail viewer | Folders, search, previews, previous/next, mobile view, attachment and raw downloads; audited reads preserve unread flags |
| Mail cleanup | Preview old or selected messages, move them to trash, permanently clear trash only with confirmation |
| Queue | Per-recipient status, retry, delete |
| Audit log | Who changed what and who read whose mail |
| Dashboard | Prometheus event counters, native queue total, history with gap warnings, metric details |
| Spam filter | Global thresholds, trust, greylisting, rules, tags, DNSBL and file-extension policies, classifier and Pyzor settings |
| Server | Native SMTP, JMAP, IMAP, HTTP, retention and connection limits, maintenance actions, diagnostics, event details, IP blocks, cluster-node leases |
| Tasks and reports | Background tasks and search-index queues, rescheduling or deleting a selected report after confirmation, bounded DMARC/TLS and ARF summaries |
| Appearance | Product title, logo text, light/dark colours and favicon shared by panel and webmail |
| API tokens | Scoped, expiring credentials for REST and MCP, with OpenAPI and Swagger documentation |

The panel does not manage server listeners, certificates or AI model tiers; those
stay with the deployment.

## Roles

Sign-in is a local recovery administrator (password hash in a file) and/or
OpenID Connect; the configured group admits SSO sign-in only, and new identities
get `observer`. Administrators assign one persistent application role in
**Portal users**.

| Role | Allowed |
| --- | --- |
| `observer` | read dashboard, directory, queue and policies; no changes or mail contents |
| `operator` | manage mailboxes, lists, queue, mailbox delivery rules and metadata-only mail cleanup; no mail contents or server policy writes |
| `mail-support` | read dashboard, directory and mailbox contents; no changes |
| `auditor` | read dashboard, directory, mailbox contents and native server settings; no changes |
| `server-admin` | edit global spam policy; read dashboard, directory, queue and policies; no mailbox management or mail contents |
| `admin` | everything, including operator access and appearance |

Every authenticated request resolves the current database grant; role changes and
disabling apply to existing sessions immediately. See
[authentication and permissions](authentication.md) for identities, sessions and
the route capability inventory.

## Mail cleanup and sender rules

**Clean up mail** is separate from deleting a mailbox. Operators and
administrators preview old messages in up to 100 explicit folders; individual
messages need mail-reading permission. Trash moves do not reduce quota usage,
and clearing trash is permanent while preserving messages still in another
folder. Previews are bounded at 1,000 messages; each message is counted once and
only its selected source memberships are removed. A changed mailbox state needs a
new preview; the server never expands a selection or retries a completed
deletion.

For lists, **Who can send to this list** matches allowed addresses or
`*@example.com` and **Deny** exceptions against the authenticated account's
primary address, not the From header or envelope sender; a deny wins, and an
empty allowlist blocks every sender. Rules cover SMTP and JMAP submissions,
aliases, `+tag` and nested lists; internal forwarding bypasses them. A confirmed
save reloads settings for new sessions and can activate other saved settings;
interrupted changes can leave stricter rules active until an administrator
reconciles them. Reading needs directory-read; saving needs directory management,
server-settings and server-action permissions and is audited. API clients use
`PUT /api/v1/lists/{id}/admission` with the revision from `GET` and
`confirm: true`.

## Server settings, tokens and branding

Only `admin` can read or edit native server settings, run maintenance or
diagnostics, or read native logs; every read and action is audited. A save
acknowledgement plus readback means stored with reload pending; reload is
separate and the panel never restarts the server. Registry writes have no
compare-and-swap token, so concurrent edits can overwrite each other, and
retention changes may delete expired data. Listeners and TLS are read-only
projections; certificate and key bytes are never returned.

API tokens carry only the permissions a client needs: unavailable permissions
cannot be selected, the server enforces the owner's grant, and existing tokens
lose a revoked permission immediately. The secret is shown once, and the same
Bearer token authenticates REST and MCP. See [API tokens and clients](api-tokens.md).

Branding lives in the panel database and is editable only by administrators with
CSRF protection and an audit record; uploads must be complete PNG or ICO images
up to 64 KiB, and SVG or HTML is never accepted.

## Audit identities

If webmail and the admin panel use different logins for the same person,
set `STARMIN__AUDIT_ALIASES` to an explicit JSON mapping, for example
`{"alex@example.org":"alex"}`. Use only verified pairs. The address must match
exactly and the login must identify one portal account. The audit view groups
these events under the portal login and keeps the recorded address and name in
event details. This changes neither stored events nor access rights.

## Backup

Back up the PostgreSQL database and the secret files together. The database holds
operator identities, sessions, the audit log, metric samples and branding; the
webmail session key decrypts stored upstream credentials. Restoring a database
without its matching key cannot recover those credentials.
