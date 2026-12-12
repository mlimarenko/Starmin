// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'

import { createClientConfig as adminClientConfig, isAuthRequest } from '@/api/client'
import { createClientConfig as userClientConfig } from '@/user/api'
import { partUrl, rawUrl } from '@/user/mail-api'
import { basePath } from './base-path'
import { faviconUrl } from './branding'

function mount(href: string): void {
  const base = document.createElement('base')
  base.setAttribute('data-starmin', '')
  base.setAttribute('href', href)
  document.head.append(base)
}

afterEach(() => {
  for (const base of document.querySelectorAll('base[data-starmin]')) base.remove()
})

describe('surface mount path', () => {
  it('keeps root routes and assets when the server tag is absent', () => {
    expect(basePath('/mailboxes?page=2')).toBe('/mailboxes?page=2')
    expect(basePath('/')).toBe('/')
    expect(basePath('')).toBe('')
    expect(faviconUrl()).toBe('/favicon.svg')
    expect(adminClientConfig({}).baseUrl).toBe('')
    expect(isAuthRequest('/api/v1/auth/me')).toBe(true)
  })

  it('prefixes routes, assets and both API transports with the server value', () => {
    mount('/starmin/')

    expect(basePath('/mailboxes?page=2')).toBe('/starmin/mailboxes?page=2')
    expect(basePath('/')).toBe('/starmin/')
    expect(basePath('')).toBe('/starmin')
    expect(faviconUrl()).toBe('/starmin/favicon.svg')

    expect(adminClientConfig({}).baseUrl).toBe('/starmin')
    expect(isAuthRequest('/starmin/api/v1/auth/me')).toBe(true)
    expect(isAuthRequest('/starmin/api/v1/accounts')).toBe(false)
    expect(userClientConfig({}).baseUrl).toBe(`${location.origin}/starmin`)
  })

  it('keeps message downloads under a nested webmail mount', () => {
    mount('/apps/inbox/')
    expect(rawUrl('m/1')).toBe('/apps/inbox/api/v1/mail/messages/m%2F1/raw')
    expect(partUrl('m/1', 'b#2')).toBe('/apps/inbox/api/v1/mail/messages/m%2F1/parts/b%232')
  })
})
