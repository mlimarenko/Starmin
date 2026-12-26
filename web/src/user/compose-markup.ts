/** Rich-markup classification and conversion for the compose body.
 *
 * Parsing stays in an unmounted template's inert content, not a live document.
 * Draft markup is inspected without displaying scripts or remote resources.
 */

export type BodyFormat = 'plain' | 'rich'

/** Nodes and marks the Tiptap StarterKit + Link schema round-trips. Anything else
 * (images, tables, scripts, styles) would be dropped, so a draft containing it is
 * never edited in place. */
const ALLOWED_TAGS = new Set([
  'P',
  'BR',
  'STRONG',
  'B',
  'EM',
  'I',
  'U',
  'S',
  'STRIKE',
  'DEL',
  'CODE',
  'PRE',
  'BLOCKQUOTE',
  'H1',
  'H2',
  'H3',
  'H4',
  'H5',
  'H6',
  'UL',
  'OL',
  'LI',
  'A',
  'HR',
])
const ALLOWED_ATTRIBUTES: Record<string, ReadonlySet<string>> = {
  A: new Set(['href', 'target', 'rel']),
}

const BLOCK_TAGS = new Set([
  'P',
  'DIV',
  'LI',
  'H1',
  'H2',
  'H3',
  'H4',
  'H5',
  'H6',
  'BLOCKQUOTE',
  'PRE',
  'UL',
  'OL',
  'TABLE',
  'TR',
])

function parseMarkup(html: string): DocumentFragment {
  const template = document.createElement('template')
  template.innerHTML = html
  return template.content
}

/** True when the markup is exactly what the rich editor can read and write back. */
export function supportedRichMarkup(html: string): boolean {
  // Document-level metadata and root attributes are not part of the editor schema.
  // Fragment parsing may discard their wrappers; require explicit conversion instead.
  if (/<(?:!doctype\b|\/?(?:html|head|body)\b)/i.test(html)) return false
  for (const element of parseMarkup(html).querySelectorAll('*')) {
    if (!ALLOWED_TAGS.has(element.tagName)) return false
    if (
      element.tagName === 'A' &&
      element.hasAttribute('href') &&
      !parseSupportedLink(element.getAttribute('href')!)
    )
      return false
    for (const attribute of element.attributes) {
      const allowed = ALLOWED_ATTRIBUTES[element.tagName]
      if (!allowed?.has(attribute.name)) return false
    }
  }
  return true
}

const MAILBOX_ATOM = /^[\p{L}\p{M}\p{N}!#$%&'*+/=?^_`{|}~-]+$/u
const DOMAIN_SOURCE_LABEL = /^(?:[\p{L}\p{M}\p{N}-]|(?<=l)\u00b7(?=l))+$/iu
const DNS_LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i

function decimalIPv4Octets(value: string): string[] | null {
  const octets = value.split('.')
  if (
    octets.length !== 4 ||
    !octets.every((octet) => /^\d{1,3}$/.test(octet) && Number(octet) <= 255)
  )
    return null
  return octets
}

function sourceDomainOctets(domain: string): number | null {
  const sourceLabels = domain.split('.')
  // Do not let the URL host parser reinterpret mailbox or URL separators.
  // IDNA allows a middle dot in Catalan labels only between two l's.
  if (
    sourceLabels.some(
      (label) => !DOMAIN_SOURCE_LABEL.test(label) || label.startsWith('-') || label.endsWith('-'),
    )
  )
    return null
  // A nonnumeric suffix keeps the URL host parser from treating numeric labels as IPv4.
  const suffix = '.invalid'
  const hostname = new URL(`http://${domain}${suffix}/`).hostname
  if (!hostname.endsWith(suffix)) return null
  const ascii = hostname.slice(0, -suffix.length)
  const labels = ascii.split('.')
  // Check DNS shape and octet limits on the ASCII labels, not the Unicode spelling.
  if (
    ascii.length > 253 ||
    labels.length !== sourceLabels.length ||
    !labels.every((label) => DNS_LABEL.test(label))
  )
    return null
  return ascii.length
}

function ipv6LiteralOctets(literal: string, domain: string): number | null {
  let address = literal.slice(5)
  // Exclude URL delimiters and whitespace before using the bracketed host parser.
  // safeLinkHref catches parse errors; the serialized host never replaces the href.
  if (!/^[0-9a-f:.]+$/i.test(address)) return null
  if (address.includes('.')) {
    const separator = address.lastIndexOf(':')
    if (separator < 0) return null
    const octets = decimalIPv4Octets(address.slice(separator + 1))
    if (!octets) return null
    // The URL parser rejects leading zeros in an IPv4 tail. Normalize only for validation.
    address = `${address.slice(0, separator + 1)}${octets.map(Number).join('.')}`
  }
  return new URL(`http://[${address}]/`).hostname.startsWith('[') ? domain.length : null
}

/** Count octets of a mailto domain, validating bracketed IPv4/IPv6 literals as well. */
function mailtoDomainOctets(domain: string): number | null {
  if (!domain.startsWith('[')) return sourceDomainOctets(domain)
  if (!domain.endsWith(']')) return null
  // A valid literal is ASCII. Count its decoded spelling, including the brackets.
  const literal = domain.slice(1, -1)
  if (/^IPv6:/i.test(literal)) return ipv6LiteralOctets(literal, domain)
  return decimalIPv4Octets(literal) !== null ? domain.length : null
}

/** End index of the quoted local part delimiter when the mailbox starts with a quote. */
function quotedAt(recipients: string, start: number): number | null {
  const quotedLocal = /"(?:[^"\\\p{Cc}\p{Zl}\p{Zp}]|\\[ -~])*"@/uy
  quotedLocal.lastIndex = start
  return quotedLocal.test(recipients) ? quotedLocal.lastIndex - 1 : null
}

type RecipientStep = { next: number } | 'done' | null

function checkRecipient(recipients: string, start: number, utf8: TextEncoder): RecipientStep {
  const quoted = recipients[start] === '"'
  const at = quoted ? quotedAt(recipients, start) : recipients.indexOf('@', start)
  if (at === null || at < 0) return null

  // RFC 5321 §4.5.3.1.1 counts octets of the decoded local part, including quotes.
  const local = recipients.slice(start, at)
  const localOctets = utf8.encode(local).byteLength
  if (localOctets > 64) return null
  if (!quoted && !local.split('.').every((part) => MAILBOX_ATOM.test(part))) return null

  const domainStart = at + 1
  const comma = recipients.indexOf(',', domainStart)
  const end = comma < 0 ? recipients.length : comma
  const domainOctets = mailtoDomainOctets(recipients.slice(domainStart, end))
  // RFC 5321 §4.5.3.1.3: the 256-octet path includes the two angle brackets.
  if (domainOctets === null || localOctets + 1 + domainOctets > 254) return null
  return comma < 0 ? 'done' : { next: comma + 1 }
}

function validMailtoRecipients(value: string): boolean {
  const recipients = decodeURIComponent(value)
  const utf8 = new TextEncoder()
  let start = 0
  while (start < recipients.length) {
    const step = checkRecipient(recipients, start, utf8)
    if (step === null) return false
    if (step === 'done') return true
    start = step.next
  }
  // An empty list or a trailing comma leaves a recipient missing.
  return false
}

/** Inspect the scheme and URL without replacing the stored href with its serialization. */
export function parseSupportedLink(href: string): URL | null {
  const value = href.trim()
  if (!/^(https?|mailto):/i.test(value)) return null
  try {
    return new URL(value)
  } catch {
    return null
  }
}

/** Split before decoding: URLSearchParams would turn a literal '+' into a space. */
function validMailtoQuery(search: string, hasTo: boolean): boolean {
  for (const field of search.slice(1).split('&')) {
    const separator = field.indexOf('=')
    const name = decodeURIComponent(
      separator < 0 ? field : field.slice(0, separator),
    ).toLowerCase()
    if (name !== 'to' && name !== 'cc' && name !== 'bcc') continue
    if (separator < 0 || !validMailtoRecipients(field.slice(separator + 1))) return false
    if (name === 'to') hasTo = true
  }
  return hasTo
}

/** Validate recipients on Apply, not when reading a link the user may need to repair. */
export function safeLinkHref(href: string): boolean {
  const url = parseSupportedLink(href)
  if (!url) return false
  if (url.protocol !== 'mailto:') return true
  const value = href.trim()
  try {
    if (/[\t\r\n#]/.test(value) || url.pathname.includes('/')) return false
    // A mailto URI has no authority, even when all recipients are in the query.
    if (/^mailto:\/\//i.test(value)) return false
    const hasTo = url.pathname !== ''
    if (hasTo && !validMailtoRecipients(url.pathname)) return false
    return validMailtoQuery(url.search, hasTo)
  } catch {
    return false
  }
}

function escapeHtml(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

/** Preserve explicit newlines and Unicode when converting plain text to rich paragraphs. */
export function plainToHtml(text: string): string {
  if (text === '') return ''
  return text
    .split('\n')
    .map((line) => `<p>${escapeHtml(line)}</p>`)
    .join('')
}

/** Lossy plain rendering of arbitrary HTML, used only after explicit confirmation. */
export function richToPlain(html: string): string {
  const parts: string[] = []
  const walk = (node: Node) => {
    if (node.nodeType === Node.TEXT_NODE) {
      parts.push(node.textContent ?? '')
      return
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return
    const tag = (node as Element).tagName
    if (['SCRIPT', 'STYLE', 'TITLE', 'META', 'LINK', 'BASE', 'TEMPLATE', 'NOSCRIPT'].includes(tag))
      return
    if (tag === 'BR') {
      parts.push('\n')
      return
    }
    const block = BLOCK_TAGS.has(tag)
    if (block && parts.length) parts.push('\n')
    node.childNodes.forEach(walk)
    if (block) parts.push('\n')
  }
  parseMarkup(html).childNodes.forEach(walk)
  return parts
    .join('')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

/** Empty plain paragraphs are harmless; unsupported or structural markup still needs consent. */
export function hasRichContent(html: string | null | undefined): boolean {
  if (html == null) return false
  const body = parseMarkup(html)
  return (
    !supportedRichMarkup(html) ||
    (body.textContent ?? '').trim().length > 0 ||
    body.querySelector('img,hr,ul,ol,pre,blockquote,h1,h2,h3,h4,h5,h6') !== null
  )
}
