// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { toast } from 'sonner'

import { LANGUAGE_STORAGE_KEY, findErrorMessage } from '@/i18n'
import { I18nProvider } from '@/i18n/provider'

import { USER_PREFERENCES_KEY } from './preferences-api'
import { userSessionKey } from './session'
import { Shell } from './shell'

// The generated SDK is the only boundary mocked; session, cache and component logic run unchanged.
const sdk = vi.hoisted(() => ({
  me: vi.fn(),
  config: vi.fn(),
  logout: vi.fn(),
  userPreferencesGet: vi.fn(),
  userPreferencesPut: vi.fn(),
  userReleaseUpdate: vi.fn(async () =>
    ok({ current_version: '1.0.0', latest_version: '1.1.0', status: 'update_available' }),
  ),
}))
const runtime = vi.hoisted(() => ({ setUserCsrfToken: vi.fn() }))

vi.mock('@/api/user-generated/sdk.gen', () => sdk)
vi.mock('./api', () => runtime)
vi.mock('next-themes', () => ({ useTheme: () => ({ theme: 'system', setTheme: vi.fn() }) }))
vi.mock('@tanstack/react-router', () => ({
  Outlet: () => <div data-testid="outlet" />,
}))

const WAIT = { timeout: 2000 } as const

function ok(data: unknown) {
  return { data, response: { ok: true, status: 200 } }
}

function failure(status: number, code: string) {
  return {
    response: { ok: false, status, statusText: 'error' },
    error: { code, message: code },
  }
}

const profile = {
  issuer: 'https://example.com',
  subject: 'test',
  username: 'test',
  name: 'Test',
  csrf_token: 'synthetic',
  can_manage_rules: true,
}

const storedPreferences = {
  locale: 'en',
  theme: 'system',
  density: 'comfortable',
  messages_per_page: 25,
  default_folder: null,
}

function buttonMatching(container: HTMLElement, pattern: RegExp): HTMLButtonElement | undefined {
  return Array.from(container.querySelectorAll('button')).find((button) =>
    pattern.test(button.textContent ?? ''),
  )
}

function menuTrigger(container: HTMLElement, label: string): HTMLButtonElement | null {
  return container.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)
}

async function mount(prefix?: string) {
  if (prefix) {
    const base = document.createElement('base')
    base.setAttribute('data-starmin', '')
    base.setAttribute('href', prefix)
    document.head.append(base)
  }
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  await act(async () => {
    root.render(
      <QueryClientProvider client={client}>
        <I18nProvider>
          <Shell />
        </I18nProvider>
      </QueryClientProvider>,
    )
  })
  return { container, root, client }
}

beforeEach(() => {
  for (const fn of Object.values(sdk)) fn.mockReset()
  runtime.setUserCsrfToken.mockReset()
  sdk.me.mockResolvedValue(ok(profile))
  sdk.config.mockResolvedValue(ok({ configured: true }))
  sdk.logout.mockResolvedValue(ok(undefined))
  sdk.userPreferencesGet.mockResolvedValue(ok({ ...storedPreferences }))
  sdk.userPreferencesPut.mockImplementation(({ body }) => Promise.resolve(ok(body)))
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('matchMedia', () => ({
    matches: false,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }))
  if (!('ResizeObserver' in globalThis)) {
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    )
  }
  localStorage.setItem(LANGUAGE_STORAGE_KEY, 'en')
})

afterEach(() => {
  toast.dismiss()
  document.querySelector('base[data-starmin]')?.remove()
  document.body.innerHTML = ''
  localStorage.clear()
  document.documentElement.removeAttribute('data-density')
  document.documentElement.classList.remove('density-compact', 'density-comfortable')
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('Shell session resilience', () => {
  it('links to the stable release only when an update is available', async () => {
    const { container, root } = await mount()
    try {
      await vi.waitFor(() => {
        const footer = container.querySelector('footer')
        expect(footer?.textContent).toContain('v1.0.0')
        expect(footer?.querySelector('a[href$="/releases/latest"]')?.textContent).toContain(
          'v1.1.0',
        )
      }, WAIT)
    } finally {
      await act(async () => root.unmount())
    }
  })

  it('renders one notification host and the translated export failure in the personal shell', async () => {
    const { container, root } = await mount()
    try {
      await vi.waitFor(
        () => expect(container.querySelector('[data-testid="outlet"]')).not.toBeNull(),
        WAIT,
      )
      const message = findErrorMessage('en', 'contact.export_uid_missing')!
      await act(async () => {
        toast.error(message)
      })
      await vi.waitFor(() => expect(container.textContent).toContain(message), WAIT)
      expect(container.querySelectorAll('[data-sonner-toaster]')).toHaveLength(1)
    } finally {
      await act(async () => root.unmount())
    }
  })

  it('keeps sign-out reachable and the established CSRF through a focus refetch 502', async () => {
    const { container, root, client } = await mount()
    try {
      await vi.waitFor(
        () => expect(container.querySelector('[data-testid="outlet"]')).not.toBeNull(),
        WAIT,
      )
      expect(runtime.setUserCsrfToken).toHaveBeenCalledWith('synthetic')

      // A transient upstream failure during a focus refetch must not erase the local session.
      sdk.me.mockResolvedValue(failure(502, 'upstream.error'))
      await act(async () => {
        await client.refetchQueries({ queryKey: userSessionKey })
      })
      await vi.waitFor(() => expect(container.querySelector('[role="alert"]')).not.toBeNull(), WAIT)
      expect(buttonMatching(container, /sign ?out|выйти/i)).not.toBeUndefined()
      expect(runtime.setUserCsrfToken).not.toHaveBeenCalledWith(null)
      expect(container.querySelector('[data-testid="outlet"]')).toBeNull()
    } finally {
      await act(async () => root.unmount())
    }
  })

  it('keeps sign-out reachable and the CSRF through a native-authority 403, and logout uses it', async () => {
    // jsdom cannot navigate; the local logout would otherwise warn on `location.assign`.
    vi.stubGlobal('location', { pathname: '/mail', assign: vi.fn(), replace: vi.fn() })
    const { container, root, client } = await mount()
    try {
      await vi.waitFor(
        () => expect(container.querySelector('[data-testid="outlet"]')).not.toBeNull(),
        WAIT,
      )
      expect(runtime.setUserCsrfToken).toHaveBeenCalledWith('synthetic')

      // A valid local session whose native personal binding/authority is rejected is a 403
      // (auth.forbidden), not an expired local session: keep the chrome, CSRF and local sign-out.
      sdk.me.mockResolvedValue(failure(403, 'auth.forbidden'))
      await act(async () => {
        await client.refetchQueries({ queryKey: userSessionKey })
      })
      await vi.waitFor(() => expect(container.querySelector('[role="alert"]')).not.toBeNull(), WAIT)
      expect(runtime.setUserCsrfToken).not.toHaveBeenCalledWith(null)
      const signOut = buttonMatching(container, /sign ?out|выйти/i)
      expect(signOut).not.toBeUndefined()
      await act(async () => {
        signOut!.click()
        await Promise.resolve()
      })
      await vi.waitFor(() => expect(sdk.logout).toHaveBeenCalledTimes(1), WAIT)
    } finally {
      await act(async () => root.unmount())
    }
  })

  it('clears the cached identity and CSRF only on a definitive unauthorized answer', async () => {
    const assign = vi.fn()
    vi.stubGlobal('location', { pathname: '/mail', assign })
    const { root, client } = await mount()
    try {
      await vi.waitFor(
        () => expect(runtime.setUserCsrfToken).toHaveBeenCalledWith('synthetic'),
        WAIT,
      )
      sdk.me.mockResolvedValue(failure(401, 'session.unauthorized'))
      await act(async () => {
        await client.refetchQueries({ queryKey: userSessionKey })
      })
      await vi.waitFor(() => expect(runtime.setUserCsrfToken).toHaveBeenCalledWith(null), WAIT)
      // The shared policy redirects with `assign`, matching logout and the native-401 path.
      await vi.waitFor(() => expect(assign).toHaveBeenCalledWith('/sign-in'), WAIT)
      expect(client.getQueryData(userSessionKey)).toBeUndefined()
    } finally {
      await act(async () => root.unmount())
    }
  })

  it('omits header language/theme pickers while keeping sign-out reachable during pending presentation', async () => {
    let resolveGet: (value: unknown) => void = () => {}
    sdk.userPreferencesGet.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveGet = resolve
        }),
    )
    const { container, root, client } = await mount()
    try {
      await act(async () => {
        await vi.waitFor(
          () => expect(client.getQueryState(USER_PREFERENCES_KEY)?.fetchStatus).toBe('fetching'),
          WAIT,
        )
      })
      expect(menuTrigger(container, 'Language')).toBeNull()
      expect(menuTrigger(container, 'Colour mode')).toBeNull()
      expect(menuTrigger(container, 'Язык')).toBeNull()
      expect(buttonMatching(container, /sign ?out|выйти/i)?.disabled).toBe(false)
      await act(async () => {
        resolveGet(ok({ ...storedPreferences }))
      })
      await vi.waitFor(
        () => expect(container.querySelector('[data-testid="outlet"]')).not.toBeNull(),
        WAIT,
      )
      expect(menuTrigger(container, 'Language')).toBeNull()
      expect(menuTrigger(container, 'Colour mode')).toBeNull()
    } finally {
      await act(async () => root.unmount())
    }
  })

  it('does not loop on a failed initial preferences read and can log out during that outage', async () => {
    const assign = vi.fn()
    vi.stubGlobal('location', { pathname: '/mail', assign })
    sdk.userPreferencesGet.mockResolvedValue(failure(502, 'stalwart.unavailable'))
    const { container, root, client } = await mount()
    try {
      await vi.waitFor(
        () => expect(client.getQueryState(USER_PREFERENCES_KEY)?.status).toBe('error'),
        WAIT,
      )
      const signOut = buttonMatching(container, /sign ?out|выйти/i)
      expect(signOut?.disabled).toBe(false)
      expect(container.querySelector('[data-testid="outlet"]')).not.toBeNull()
      expect(sdk.userPreferencesGet).toHaveBeenCalledTimes(1)
      await act(async () => signOut!.click())
      await vi.waitFor(() => expect(assign).toHaveBeenCalledWith('/sign-in'), WAIT)
      expect(sdk.logout).toHaveBeenCalledTimes(1)
      expect(runtime.setUserCsrfToken).toHaveBeenCalledWith(null)
      expect(client.getQueryData(USER_PREFERENCES_KEY)).toBeUndefined()
      expect(client.getQueryData(userSessionKey)).toBeUndefined()
    } finally {
      await act(async () => root.unmount())
    }
  })

  it('hides the rules navigation link when delivery rules are restricted for the user', async () => {
    sdk.me.mockResolvedValue(ok({ ...profile, can_manage_rules: false }))
    const { container, root } = await mount()
    try {
      await vi.waitFor(
        () => expect(container.querySelector('[data-testid="outlet"]')).not.toBeNull(),
        WAIT,
      )
      const hrefs = Array.from(container.querySelectorAll('nav a')).map((link) =>
        link.getAttribute('href'),
      )
      expect(hrefs).toEqual(['/mail', '/contacts', '/calendar', '/preferences'])
    } finally {
      await act(async () => root.unmount())
    }
  })

  it('redirects an anonymous deep link within its mount without loading private preferences', async () => {
    const assign = vi.fn()
    vi.stubGlobal('location', { pathname: '/mailbox/contacts', assign })
    sdk.me.mockResolvedValue(failure(401, 'auth.required'))
    const { container, root } = await mount('/mailbox/')
    try {
      await vi.waitFor(
        () => expect(assign).toHaveBeenCalledExactlyOnceWith('/mailbox/sign-in'),
        WAIT,
      )
      expect(sdk.userPreferencesGet).not.toHaveBeenCalled()
      expect(container.querySelector('nav')).toBeNull()
    } finally {
      await act(async () => root.unmount())
    }
  })

  it('prefixes navigation and the skip link from the server base tag', async () => {
    vi.stubGlobal('location', { pathname: '/webmail/mail', search: '', assign: vi.fn() })
    const { container, root } = await mount('/webmail/')
    try {
      await vi.waitFor(
        () => expect(container.querySelector('[data-testid="outlet"]')).not.toBeNull(),
        WAIT,
      )
      const nav = container.querySelector('nav')
      const hrefs = Array.from(nav?.querySelectorAll('a') ?? []).map((link) =>
        link.getAttribute('href'),
      )
      expect(hrefs).toEqual([
        '/webmail/mail',
        '/webmail/contacts',
        '/webmail/calendar',
        '/webmail/rules',
        '/webmail/preferences',
      ])
      expect(container.querySelector('a[href="/webmail/mail#main"]')).not.toBeNull()
      // The mount value must not break the router-independent active state.
      expect(nav?.querySelector('a[aria-current="page"]')?.getAttribute('href')).toBe(
        '/webmail/mail',
      )
    } finally {
      await act(async () => root.unmount())
    }
  })
})
