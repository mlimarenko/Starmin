/** Build a CSP-isolated HTML document with readable email defaults before sanitized message markup. */
const BASELINE_STYLES = [
  'html { color-scheme: light; }',
  'body { margin: 0; padding: 16px; background: #ffffff; color: #111827; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif; font-size: 14px; line-height: 1.5; overflow-wrap: break-word; word-wrap: break-word; }',
  'img { max-width: 100%; height: auto; }',
  'table { max-width: 100%; }',
  'pre, code { white-space: pre-wrap; word-break: break-word; }',
  'a { color: #1d4ed8; }',
  'blockquote { margin: 0.75em 0; padding-left: 1em; border-left: 3px solid #d1d5db; color: #4b5563; }',
].join('\n')

export function buildMailSrcDoc(html: string, policy: string): string {
  return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${policy}"><meta name="referrer" content="no-referrer"><style>${BASELINE_STYLES}</style></head><body>${html}</body></html>`
}
