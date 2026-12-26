import { describe, expect, it } from 'vitest'
import { buildMailSrcDoc } from './mail-html'

describe('buildMailSrcDoc', () => {
  it('wraps sanitized html with csp, no-referrer, and baseline styles before message content', () => {
    const policy =
      "default-src 'none'; img-src 'self' ; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'"
    const html = '<style>.logo { height: 50px; }</style><p>Hello</p>'
    const doc = buildMailSrcDoc(html, policy)

    expect(doc).toContain(`<meta http-equiv="Content-Security-Policy" content="${policy}">`)
    expect(doc).toContain('<meta name="referrer" content="no-referrer">')
    expect(doc).toContain('img { max-width: 100%; height: auto; }')
    expect(doc.indexOf('overflow-wrap: break-word')).toBeLessThan(doc.indexOf(html))
  })
})
