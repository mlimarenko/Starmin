// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createMemoryHistory, createRouter, Outlet, RouterProvider } from '@tanstack/react-router'
import { afterEach, expect, it, vi } from 'vitest'
import type { AccountSummary } from '@/api/endpoints'
import { queryKeys } from '@/api/queries'
import { LANGUAGE_STORAGE_KEY } from '@/i18n'
import en from '@/i18n/en.json'
import ru from '@/i18n/ru.json'
import { I18nProvider } from '@/i18n/provider'
import { routeTree } from '@/routeTree.gen'

const TEST_ACCOUNTS: AccountSummary[] = [
  {
    id: 'first',
    email: 'first@example.com',
    domain: 'example.com',
    kind: 'User',
    locked: false,
    aliases: [],
    description: null,
    used_bytes: 0,
    quota_bytes: null,
  },
  {
    id: 'second',
    email: 'second@example.org',
    domain: 'example.org',
    kind: 'User',
    locked: false,
    aliases: [],
    description: null,
    used_bytes: 0,
    quota_bytes: null,
  },
]

vi.mock('@/components/app-shell', () => ({ AppShell: () => <Outlet /> }))
vi.mock('@/components/ui/sonner', () => ({ Toaster: () => null }))
vi.mock('@/components/mailbox-overview', () => ({ MailboxOverview: () => null }))
vi.mock('@/components/mailbox-rules', () => ({ MailboxRules: () => null }))
vi.mock('@/components/mailbox-mail', () => ({ MailboxMail: () => null }))
vi.mock('@/api/endpoints', async (original) => ({
  ...(await original<typeof import('@/api/endpoints')>()),
  authMe: async () => ({
    csrf_token: 'token',
    can_manage: false,
    can_view_rules: false,
    can_read_mail: false,
    can_manage_mail: true,
    can_view_audit: false,
    can_view_metrics: false,
  }),
  accounts: async () => ({
    total: TEST_ACCOUNTS.length,
    items: TEST_ACCOUNTS,
  }),
  accountFacets: async () => ({ total: 0, items: [] }),
  lists: async () => ({ total: 0, items: [] }),
  domains: async () => [],
}))

let root: Root | undefined
let client: QueryClient | undefined
let container: HTMLDivElement | undefined

afterEach(async () => {
  if (root) await act(async () => root!.unmount())
  client?.clear()
  container?.remove()
  root = undefined
  client = undefined
  container = undefined
  localStorage.clear()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

function cleanupTitleFor(language: 'en' | 'ru'): string {
  return language === 'ru' ? ru.cleanup.title : en.cleanup.title
}

async function mountTestRouter(language: 'en' | 'ru', initialEntry: string) {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
  localStorage.setItem(LANGUAGE_STORAGE_KEY, language)
  client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity, retry: false } } })
  for (const account of TEST_ACCOUNTS) {
    client.setQueryData(queryKeys.account(account.id), {
      ...account,
      lists: [],
    })
  }
  const router = createRouter({
    routeTree,
    history: createMemoryHistory({ initialEntries: [initialEntry] }),
    context: { queryClient: client },
  })
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
  await act(async () => {
    await router.load()
    root!.render(
      <QueryClientProvider client={client!}>
        <I18nProvider>
          <RouterProvider router={router} />
        </I18nProvider>
      </QueryClientProvider>,
    )
  })
  return { router, client, container }
}

for (const language of ['en', 'ru'] as const) {
  it(`names cleanup for the current mailbox on detail route without executing it (${language})`, async () => {
    const expectedTitle = cleanupTitleFor(language)
    const mounted = await mountTestRouter(language, '/mailboxes/first')

    const names: string[] = []
    for (const account of TEST_ACCOUNTS) {
      await act(async () => {
        await mounted.router.navigate({ to: '/mailboxes/$id', params: { id: account.id } })
      })
      const buttons = [...mounted.container.querySelectorAll('button')].filter(
        (button) => button.getAttribute('aria-label') === `${expectedTitle}: ${account.email}`,
      )
      expect(buttons).toHaveLength(1)
      const button = buttons[0]!
      const visibleLabel = button.textContent?.trim()
      expect(visibleLabel).toBe(expectedTitle)
      expect(button.hasAttribute('aria-labelledby')).toBe(false)
      expect(button.disabled).toBe(false)
      names.push(button.getAttribute('aria-label')!)
      expect(document.querySelector('[role="dialog"]')).toBeNull()
      expect(mounted.client.getMutationCache().getAll()).toHaveLength(0)
    }
    expect(new Set(names).size).toBe(2)
  })

  it(`names cleanup for every mailbox row on list route without bare labels (${language})`, async () => {
    const expectedTitle = cleanupTitleFor(language)
    const mounted = await mountTestRouter(language, '/mailboxes')
    await vi.waitFor(() => {
      expect(
        mounted.container.querySelectorAll(
          `button[aria-label="${expectedTitle}: ${TEST_ACCOUNTS[0]!.email}"]`,
        ),
      ).toHaveLength(3)
    })

    const allButtons = [...mounted.container.querySelectorAll('button')]
    const bareButtons = allButtons.filter(
      (button) => button.getAttribute('aria-label') === expectedTitle,
    )
    expect(bareButtons).toHaveLength(0)

    for (const account of TEST_ACCOUNTS) {
      const expectedAriaLabel = `${expectedTitle}: ${account.email}`
      const rowButtons = allButtons.filter(
        (button) => button.getAttribute('aria-label') === expectedAriaLabel,
      )
      // Mobile list icon, compact table icon, and desktop text button.
      expect(rowButtons).toHaveLength(3)
      const desktopButtons = rowButtons.filter(
        (button) => button.textContent?.trim() === expectedTitle,
      )
      expect(desktopButtons).toHaveLength(1)
      for (const button of rowButtons) {
        expect(button.hasAttribute('aria-labelledby')).toBe(false)
        expect(button.disabled).toBe(false)
      }
    }
    expect(document.querySelector('[role="dialog"]')).toBeNull()
    expect(mounted.client.getMutationCache().getAll()).toHaveLength(0)
  })
}
