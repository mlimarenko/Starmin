/** Same-origin HTTP transport for the independently generated personal API. */
import { isAuthRequest } from '@/api/client'
import type { CreateClientConfig } from '@/api/user-generated/client.gen'
import { basePath } from '@/lib/base-path'

let csrfToken: string | null = null
let onDataUnauthorized: (() => Promise<void>) | null = null

export function setUserCsrfToken(value: string | null): void {
  csrfToken = value
}

/** Bootstrap supplies session ownership without a transport-to-SDK import cycle. */
export function setUserDataUnauthorizedHandler(handler: (() => Promise<void>) | null): void {
  onDataUnauthorized = handler
}

const userFetch: typeof fetch = async (input, init) => {
  const request = new Request(input, init)
  if (!['GET', 'HEAD', 'OPTIONS'].includes(request.method) && csrfToken) {
    request.headers.set('X-Mail-CSRF-Token', csrfToken)
  }
  const response = await fetch(request)
  if (response.status === 401 && !isAuthRequest(request.url)) {
    const handler = onDataUnauthorized
    if (handler) {
      // Background probe failures must not replace the data response or become unhandled rejections.
      void Promise.resolve()
        .then(handler)
        .catch(() => {})
    }
  }
  return response
}

export const createClientConfig: CreateClientConfig = (config) => ({
  ...config,
  baseUrl: `${typeof location === 'undefined' ? 'http://localhost' : location.origin}${basePath('')}`,
  credentials: 'same-origin',
  fetch: userFetch,
})
