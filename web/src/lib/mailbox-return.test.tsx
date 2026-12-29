// @vitest-environment jsdom
import { act, StrictMode, type ReactElement } from 'react'
import { createRoot } from 'react-dom/client'
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Link,
  RouterProvider,
} from '@tanstack/react-router'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { toast } from 'sonner'

import { I18nProvider } from '@/i18n/provider'
import { useMailboxBack, useMailboxLinks, useMailboxReturn } from './mailbox-return'
import { tableSearch } from './search-params'

vi.mock('sonner', () => ({ toast: { info: vi.fn() } }))

const filters = JSON.stringify({ domain: ['example.org'] })
const query = { q: 'qa', page: 1, per_page: 25, sort_by: 'email', sort_direction: 'asc', filters }
const url = `/mailboxes?q=qa&page=1&per_page=25&sort_by=email&sort_direction=asc&filters=${encodeURIComponent(JSON.stringify(filters))}`
let unmount: () => void

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
    this: HTMLElement,
  ) {
    if (this.closest('[hidden]')) return new DOMRect()
    if (this.tagName === 'UL') return new DOMRect(0, 0, 320, 200)
    return new DOMRect(12, this.dataset.mailboxId === 'b' ? 140 : 40, 100, 20)
  })
})

afterEach(async () => {
  await act(async () => unmount())
  document.body.replaceChildren()
  vi.clearAllMocks()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

async function mount(entry: string) {
  const result = { ids: ['a', 'b'], total: 27 }
  const rootRoute = createRootRoute()
  const list = createRoute({
    getParentRoute: () => rootRoute,
    path: '/mailboxes',
    validateSearch: tableSearch,
    component: List,
  })
  const detail = createRoute({
    getParentRoute: () => rootRoute,
    path: '/mailboxes/$id',
    component: Detail,
  })
  function List(): ReactElement {
    const search = list.useSearch()
    const link = useMailboxLinks(search)
    const ref = useMailboxReturn(search, result.total)
    return (
      <div ref={ref}>
        <h1>Mailboxes</h1>
        {[true, false].map((hidden) => (
          <ul key={String(hidden)} hidden={hidden}>
            {result.ids.map((id, index) => (
              <li key={id}>
                <Link to="/mailboxes/$id" params={{ id }} {...link(id, index)}>
                  {id}
                </Link>
              </li>
            ))}
          </ul>
        ))}
      </div>
    )
  }
  function Detail(): ReactElement {
    const destination = useMailboxBack('b')
    return <Link {...destination}>Return</Link>
  }
  const router = createRouter({
    routeTree: rootRoute.addChildren([list, detail]),
    history: createMemoryHistory({ initialEntries: [entry] }),
  })
  const root = createRoot(document.body.appendChild(document.createElement('div')))
  unmount = () => root.unmount()
  await act(async () => {
    await router.load()
    root.render(
      <StrictMode>
        <I18nProvider>
          <RouterProvider router={router} />
        </I18nProvider>
      </StrictMode>,
    )
  })
  return { router, result }
}

async function click(selector: string) {
  const link = document.querySelector<HTMLAnchorElement>(selector)
  expect(link).not.toBeNull()
  await act(async () => link?.click())
}

for (const method of ['link', 'Back']) {
  it.each([false, true])(`restores page 2 by ${method}, missing row: %s`, async (missing) => {
    const { router, result } = await mount(url)
    await click('ul:not([hidden]) a[data-mailbox-id="b"]')
    expect(router.state.location.pathname).toBe('/mailboxes/b')
    result.ids = missing ? ['a'] : ['b', 'a']
    result.total = 25 + result.ids.length
    if (method === 'link') await click('a')
    else await act(async () => router.history.back())
    expect(router.state.location.pathname).toBe('/mailboxes')
    expect(router.state.location.search).toMatchObject(query)
    const id = missing ? 'a' : 'b'
    const target = document.querySelector(`ul:not([hidden]) a[data-mailbox-id="${id}"]`)
    expect(target).not.toBeNull()
    await vi.waitFor(() => expect(document.activeElement).toBe(target))
    expect(toast.info).toHaveBeenCalledTimes(missing ? 1 : 0)
  })
}

it('drops an empty last page and focuses the heading if no matches remain', async () => {
  const { router, result } = await mount(url)
  await click('ul:not([hidden]) a[data-mailbox-id="b"]')
  result.ids = []
  result.total = 0
  await click('a')
  await act(async () => {
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))
  })
  await vi.waitFor(() => expect(document.activeElement).toBe(document.querySelector('h1')))
  expect(router.state.location.search).toMatchObject({ q: 'qa', filters })
  expect(new URLSearchParams(router.state.location.searchStr).has('page')).toBe(false)
  expect(toast.info).toHaveBeenCalledTimes(1)
})

it('does not infer an origin from an arbitrary detail URL', async () => {
  const { router } = await mount('/mailboxes/b?page=1&q=qa&return_to=%2Fother')
  await click('a')
  expect(router.state.location.href).toBe('/mailboxes')
  expect(document.activeElement).toBe(document.body)
  expect(toast.info).not.toHaveBeenCalled()
})
