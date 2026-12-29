// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterContextProvider,
} from '@tanstack/react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MailPage } from './mail'
import type { BulkMessageChange, MessageChange } from './mail-api'

const api = vi.hoisted(() => ({
  folders: vi.fn(),
  messages: vi.fn(),
  message: vi.fn(),
  change: vi.fn(),
  bulk: vi.fn(),
  thread: vi.fn(),
  create: vi.fn(),
  rename: vi.fn(),
  remove: vi.fn(),
  forward: vi.fn(),
  identities: vi.fn(),
  preferences: {
    messages_per_page: 25,
    default_folder: null as string | null,
    density: 'comfortable',
  },
}))
vi.mock('./mail-api', () => ({
  listFolders: api.folders,
  listMessages: api.messages,
  getMessage: api.message,
  changeMessage: api.change,
  bulkChangeMessages: api.bulk,
  getThread: api.thread,
  listIdentities: api.identities,
  createFolder: api.create,
  renameFolder: api.rename,
  deleteFolder: api.remove,
  getDraft: vi.fn(),
  replyMessage: vi.fn(),
  forwardMessage: api.forward,
  saveDraft: vi.fn(),
  uploadAttachment: vi.fn(),
  sendMessage: vi.fn(),
  getOperation: vi.fn(),
  partUrl: (id: string, blob: string) => `/api/v1/mail/messages/${id}/parts/${blob}`,
  rawUrl: (id: string) => `/api/v1/mail/messages/${id}/raw`,
}))
vi.mock('@/i18n/provider', () => ({
  useI18n: () => ({ t: (key: string) => key, formatError: () => 'translated error' }),
}))
vi.mock('./preferences-api', () => ({ useUserPreferences: () => api.preferences }))

let root: Root
let container: HTMLDivElement
let client: QueryClient
const summary = {
  id: 'message',
  subject: 'Hello',
  from: [{ email: 'sender@example.org' }],
  to: [],
  received_at: '2026-01-02T03:04:05Z',
  seen: false,
  starred: false,
  thread_id: 'thread',
  mailbox_ids: ['inbox'],
  preview: 'Preview',
}
const detail = {
  ...summary,
  cc: [],
  reply_to: [],
  bcc: [],
  attachments: [{ blob_id: 'own-blob', name: 'file.txt', mime: 'text/plain', size: 4 }],
  text_body: 'Text',
  html_body: '<p>Safe body</p>',
  blob_id: 'raw',
}

async function settle() {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1)
  })
}
let history: ReturnType<typeof createMemoryHistory>
async function renderPage(owner = 'first') {
  const router = createRouter({ routeTree: createRootRoute(), history })
  await act(async () =>
    root.render(
      <QueryClientProvider client={client}>
        <RouterContextProvider router={router}>
          <MailPage key={owner} owner={owner} />
        </RouterContextProvider>
      </QueryClientProvider>,
    ),
  )
  await settle()
  await settle()
}

async function coldLoad() {
  await act(async () => root.render(null))
  client.clear()
  api.messages.mockClear()
  await renderPage()
}
async function click(text: string) {
  const button = [...document.querySelectorAll('button')].find(
    (button) => button.textContent?.includes(text) || button.getAttribute('aria-label') === text,
  )
  expect(button).toBeDefined()
  await act(async () => button!.click())
  await settle()
}
async function menuAction(menu: string, item: string) {
  const trigger = [...document.querySelectorAll('button')].find(
    (button) => button.textContent?.includes(menu) || button.getAttribute('aria-label') === menu,
  )!
  expect(trigger).toBeDefined()
  await act(async () =>
    trigger.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })),
  )
  await settle()
  const action = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(
    (element) => element.textContent === item,
  )
  expect(action).toBeDefined()
  await act(async () => action!.click())
  await settle()
}
async function typeInput(selector: string, value: string) {
  const input = document.querySelector<HTMLInputElement>(selector)
  expect(input).not.toBeNull()
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value)
    input!.dispatchEvent(new Event('input', { bubbles: true }))
  })
  await settle()
}
function dialogButton(text: string) {
  const button = [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')].find(
    (item) => item.textContent === text,
  )
  expect(button, `dialog button ${text}`).toBeDefined()
  return button!
}
async function pressDialog(text: string) {
  await act(async () => dialogButton(text).click())
  await settle()
}
async function pickerKey(key: string) {
  await act(async () => {
    document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }))
  })
  await settle()
}
function pickerPath() {
  return document.querySelector('[role="dialog"] [role="status"]')?.textContent
}
function buttons(scope: ParentNode, text: string) {
  return [...scope.querySelectorAll('button')].filter((button) =>
    button.textContent?.includes(text),
  )
}
function desktopFolders(scope: ParentNode, text: string) {
  return buttons(scope.querySelector('nav > ul')!, text)
}

beforeEach(async () => {
  history = createMemoryHistory({ initialEntries: ['/mail'] })
  api.preferences = { messages_per_page: 25, default_folder: null, density: 'comfortable' }
  vi.useFakeTimers()
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  // jsdom has no layout scrolling; Radix Select and Dialog still call the browser method.
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', {
    configurable: true,
    value: vi.fn(),
  })
  api.folders.mockResolvedValue([
    { id: 'inbox', name: 'Inbox', role: 'inbox', unread: 1 },
    { id: 'archive', name: 'Archive', role: 'archive', unread: 0 },
  ])
  api.messages.mockResolvedValue({ total: 100, items: [summary] })
  api.message.mockResolvedValue(detail)
  api.identities.mockResolvedValue([{ id: 'identity', email: 'me@example.org', name: 'Me' }])
  api.change.mockResolvedValue({ id: 'message' })
  api.bulk.mockResolvedValue({ processed: 2, truncated: false })
  api.thread.mockResolvedValue([detail])
  api.create.mockResolvedValue({ id: 'created' })
  api.rename.mockResolvedValue({ id: 'renamed' })
  api.remove.mockResolvedValue({ id: 'removed' })
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
  client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } })
  await renderPage()
})

afterEach(async () => {
  await act(async () => root.unmount())
  client.clear()
  container.remove()
  vi.clearAllMocks()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('personal mail reader', () => {
  const list = '[aria-label="personalMail.messageList"]'

  it('restores a nested search and scroll position across cold load, Back and Forward', async () => {
    api.folders.mockResolvedValue([
      { id: 'inbox', name: 'Inbox', role: 'inbox', unread: 0 },
      { id: 'child', name: 'Project', parent_id: 'inbox', unread: 0 },
    ])
    await coldLoad()
    await act(async () => desktopFolders(container, 'Project')[0].click())
    await settle()
    await typeInput(`${list} input`, 'private@example.org')
    await act(async () => {
      await vi.advanceTimersByTimeAsync(300)
    })
    await settle()
    await settle()
    await click('common.next')
    container.querySelector(`${list} ul`)!.scrollTop = 137
    await click('Hello')
    expect(history.location.href).toBe('/mail?folder=child&page=2&message=message')
    expect(history.length).toBe(2)
    await click('personalMail.loadRemote')
    await coldLoad()
    expect(api.message).toHaveBeenLastCalledWith('message', false)
    expect(api.messages).toHaveBeenLastCalledWith({
      folder: 'child',
      page: 1,
      q: 'private@example.org',
      per_page: 25,
    })
    await act(async () => history.back())
    await settle()
    expect(history.location.href).toBe('/mail?folder=child&page=2')
    expect(document.activeElement).toBe(buttons(container, 'Hello')[0])
    expect(container.querySelector(`${list} ul`)!.scrollTop).toBe(137)
    await act(async () => history.forward())
    await settle()
    expect(container.querySelector('iframe')).not.toBeNull()
    await click('common.back')
    expect(history.location.href).toBe('/mail?folder=child&page=2')
  })

  it('does not restore a search, selection or message for another owner', async () => {
    await typeInput(`${list} input`, 'private')
    await act(async () => {
      await vi.advanceTimersByTimeAsync(300)
    })
    await settle()
    await settle()
    await click('personalMail.selectAllOnPage')
    await click('Hello')
    api.message.mockClear()
    await renderPage('second')
    expect(api.message).not.toHaveBeenCalled()
    expect(container.querySelector<HTMLInputElement>(`${list} input`)?.value).toBe('')
    expect(container.querySelector('[aria-checked="true"]')).toBeNull()
    expect(history.location.href).toBe('/mail')
  })

  it('closes direct entry in place without navigating to the preceding site', async () => {
    history = createMemoryHistory({ initialEntries: ['/contacts', '/?message=message'] })
    await coldLoad()
    expect(api.message).toHaveBeenLastCalledWith('message', false)
    await click('common.close')
    expect(history.location.href).toBe('/')
    expect(document.activeElement).toBe(container.querySelector(list))
  })

  it('reads opaque native IDs even when the folder list fails', async () => {
    history = createMemoryHistory({ initialEntries: ['/mail?folder=team%2Finbox&message=m%2F1'] })
    api.folders.mockRejectedValueOnce(new Error('offline'))
    await coldLoad()
    await settle()
    expect(api.message).toHaveBeenLastCalledWith('m/1', false)
    expect(history.location.href).toBe('/mail?folder=team%2Finbox&message=m%2F1')
  })

  it('waits for the replacement row when a restored message is gone', async () => {
    await click('Hello')
    let finish!: (value: unknown) => void
    api.messages.mockImplementationOnce(() => new Promise((resolve) => (finish = resolve)))
    api.message.mockRejectedValueOnce(Object.assign(new Error('gone'), { status: 404 }))
    await coldLoad()
    await settle()
    await act(async () => finish({ total: 1, items: [{ ...summary, id: 'b', subject: 'Next' }] }))
    await settle()
    expect(container.textContent).toContain('personalMail.resultsChanged')
    expect(document.activeElement).toBe(buttons(container, 'Next')[0])
    expect(history.location.search).not.toContain('message=')
    expect(history.canGoBack()).toBe(false)
  })

  describe('pending message actions', () => {
    const closingActions = ['move', 'archive', 'junk', 'trash', 'delete'] as const

    async function prepareMessages() {
      const next = { ...summary, id: 'next-message', subject: 'Next message' }
      api.folders.mockResolvedValue([
        { id: 'inbox', name: 'Inbox', role: 'inbox', unread: 1 },
        { id: 'archive', name: 'Archive', role: 'archive', unread: 0 },
        { id: 'junk', name: 'Junk', role: 'junk', unread: 0 },
        { id: 'trash', name: 'Trash', role: 'trash', unread: 0 },
      ])
      api.messages.mockResolvedValue({ total: 2, items: [summary, next] })
      api.message.mockImplementation(async (id: string) =>
        id === next.id ? { ...detail, ...next } : detail,
      )
      await coldLoad()
      await click('Hello')
      let resolve!: (value: { id: string }) => void
      let reject!: (cause: Error) => void
      api.change.mockImplementationOnce(
        () =>
          new Promise<{ id: string }>((onResolve, onReject) => {
            resolve = onResolve
            reject = onReject
          }),
      )
      return { resolve: () => resolve({ id: summary.id }), reject: (cause: Error) => reject(cause) }
    }

    async function startAction(action: MessageChange['action']) {
      if (action === 'move' || action === 'copy') {
        await menuAction('personalMail.moreActions', `personalMail.${action}`)
        await pressDialog('personalMail.folders.archive')
        await act(async () =>
          buttons(document.querySelector('[role="dialog"]')!, `personalMail.${action}`)[0].click(),
        )
        await settle()
      } else if (action === 'delete') {
        await menuAction('personalMail.moreActions', 'personalMail.deleteForever')
        await click('common.delete')
      } else if (action === 'junk') {
        await menuAction('personalMail.moreActions', 'personalMail.junk')
      } else {
        await click(
          action === 'seen'
            ? 'personalMail.markRead'
            : action === 'star'
              ? 'personalMail.star'
              : `personalMail.${action}`,
        )
      }
      expect(api.change).toHaveBeenCalledExactlyOnceWith(
        summary.id,
        action === 'move' || action === 'copy' ? { action, folder_id: 'archive' } : { action },
      )
    }

    function expectReader(id: string, subject: string) {
      const reader = container.querySelector('[aria-label="personalMail.reader"]')!
      expect(reader.querySelector('h2')?.textContent).toBe(subject)
      expect(reader.querySelector(`a[href="/api/v1/mail/messages/${id}/raw"]`)).not.toBeNull()
      const row = container.querySelector('[aria-label="personalMail.messageList"]')!
      expect(buttons(row, subject)[0].getAttribute('aria-current')).toBe('true')
    }

    it.each(closingActions)('%s completion preserves a newer selection', async (action) => {
      const pending = await prepareMessages()
      await startAction(action)
      await click('Next message')
      expectReader('next-message', 'Next message')
      // Mutation controls stay disabled, but message navigation must remain available.
      await click('personalMail.archive')
      expect(api.change).toHaveBeenCalledTimes(1)
      await act(async () => pending.resolve())
      await settle()
      expectReader('next-message', 'Next message')
      expect(api.change).toHaveBeenCalledTimes(1)
    })

    it.each(closingActions)('%s completion closes its still-selected target', async (action) => {
      const pending = await prepareMessages()
      await startAction(action)
      await act(async () => pending.resolve())
      await settle()
      expect(container.querySelector('[aria-label="personalMail.reader"]')?.textContent).toContain(
        'mail.selectMessage',
      )
      expect(container.querySelector('iframe')).toBeNull()
      expect(api.change).toHaveBeenCalledTimes(1)
    })

    it.each(closingActions)(
      '%s failure preserves a newer selection without retrying',
      async (action) => {
        const pending = await prepareMessages()
        await startAction(action)
        await click('Next message')
        await act(async () => pending.reject(new Error('offline')))
        await settle()
        expectReader('next-message', 'Next message')
        expect(container.querySelector('[role="alert"]')?.textContent).toBe('translated error')
        expect(api.change).toHaveBeenCalledTimes(1)
      },
    )

    it.each(['seen', 'star', 'copy'] as const)(
      '%s completion keeps the reader open',
      async (action) => {
        const pending = await prepareMessages()
        await startAction(action)
        await act(async () => pending.resolve())
        await settle()
        expectReader(summary.id, summary.subject)
        expect(api.change).toHaveBeenCalledTimes(1)
      },
    )
  })

  it('names icon actions, reflects favorite state, and hides rare actions behind the menu', async () => {
    api.message.mockResolvedValue({ ...detail, starred: true })
    await click('Hello')
    const star = container.querySelector<HTMLButtonElement>(
      'button[aria-label="personalMail.unstar"]',
    )!
    expect(star.getAttribute('aria-pressed')).toBe('true')
    expect(star.textContent).toBe('')
    expect(buttons(container, 'personalMail.deleteForever')).toHaveLength(0)
    expect(container.querySelector('[aria-label="personalMail.destination"]')).toBeNull()
    await act(async () => star.click())
    await settle()
    expect(api.change).toHaveBeenCalledExactlyOnceWith('message', { action: 'unstar' })
    expect(api.identities).toHaveBeenCalledTimes(1)
  })
  it('keeps a failed copy in its own dialog and permits an explicit retry', async () => {
    api.change.mockRejectedValueOnce(new Error('offline'))
    await click('Hello')
    await menuAction('personalMail.moreActions', 'personalMail.copy')
    await pressDialog('personalMail.folders.archive')
    const dialog = () => document.querySelector('[role="dialog"]')!
    await act(async () => buttons(dialog(), 'personalMail.copy')[0].click())
    await settle()
    expect(dialog().querySelector('[role="alert"]')?.textContent).toBe('translated error')
    expect(api.change).toHaveBeenCalledTimes(1)
    expect(pickerPath()).toContain('personalMail.folders.archive')
    await act(async () => buttons(dialog(), 'personalMail.copy')[0].click())
    await settle()
    expect(api.change).toHaveBeenCalledTimes(2)
    expect(document.querySelector('[role="dialog"]')).toBeNull()
  })
  it('uses one border colour for the selected message marker', async () => {
    const row = buttons(
      container.querySelector('[aria-label="personalMail.messageList"]')!,
      'Hello',
    )[0]
    const item = row.closest('li')!
    expect(item.classList.contains('border-l-transparent')).toBe(true)
    await act(async () => row.click())
    await settle()
    expect(row.getAttribute('aria-current')).toBe('true')
    expect(item.classList.contains('border-l-primary')).toBe(true)
    expect(item.classList.contains('border-l-transparent')).toBe(false)
    expect(row.querySelector('time')?.classList.contains('text-foreground/80')).toBe(true)
    expect(row.querySelector('.text-muted-foreground')).toBeNull()
  })

  it('does not assert an empty folder after a failed folder read and recovers through Retry', async () => {
    api.folders.mockRejectedValue(new Error('offline'))
    await coldLoad()
    expect(container.querySelector('[role="alert"]')).not.toBeNull()
    expect(container.textContent).not.toContain('mail.noMessages')
    expect(api.messages).not.toHaveBeenCalled()
    api.folders.mockResolvedValue([{ id: 'inbox', name: 'Inbox', role: 'inbox', unread: 0 }])
    api.messages.mockResolvedValue({ items: [], total: 0 })
    await click('common.retry')
    await settle()
    expect(api.messages).toHaveBeenCalled()
    expect(container.textContent).toContain('mail.noMessages')
  })
  it('does not assert an empty folder while folders are pending or no folder exists', async () => {
    let complete!: (folders: never[]) => void
    api.folders.mockImplementation(
      () =>
        new Promise((resolve) => {
          complete = resolve
        }),
    )
    await coldLoad()
    expect(container.textContent).not.toContain('mail.noMessages')
    expect(api.messages).not.toHaveBeenCalled()
    await act(async () => complete([]))
    await settle()
    expect(container.textContent).not.toContain('mail.noMessages')
    expect(api.messages).not.toHaveBeenCalled()
  })
  it('does not assert an empty folder after a failed message read', async () => {
    api.messages.mockRejectedValue(new Error('offline'))
    await coldLoad()
    expect(container.querySelector('[role="alert"]')).not.toBeNull()
    expect(container.textContent).not.toContain('mail.noMessages')
  })
  it('applies central page size, validated default folder and real density changes without overriding manual navigation', async () => {
    api.preferences.default_folder = 'archive'
    await renderPage()
    expect(api.messages).toHaveBeenLastCalledWith({
      folder: 'archive',
      q: undefined,
      page: 0,
      per_page: 25,
    })
    await click('personalMail.folders.inbox')
    api.preferences.messages_per_page = 10
    api.preferences.density = 'compact'
    await renderPage()
    expect(api.messages).toHaveBeenLastCalledWith({
      folder: 'inbox',
      q: undefined,
      page: 0,
      per_page: 10,
    })
    const row = () =>
      [...container.querySelectorAll('button')].find((button) =>
        button.textContent?.includes('Hello'),
      )!
    expect(row().className).toContain('py-1')
    const next = container.querySelector<HTMLButtonElement>('button[aria-label="common.next"]')!
    await act(async () => next.click())
    await settle()
    expect(api.messages).toHaveBeenLastCalledWith({
      folder: 'inbox',
      q: undefined,
      page: 1,
      per_page: 10,
    })
    api.preferences.density = 'comfortable'
    await renderPage()
    expect(row().className).toContain('py-4')
    expect(api.messages).toHaveBeenLastCalledWith({
      folder: 'inbox',
      q: undefined,
      page: 1,
      per_page: 10,
    })
    api.preferences.default_folder = 'foreign-folder'
    api.preferences.messages_per_page = 50
    await renderPage()
    expect(api.messages).toHaveBeenLastCalledWith({
      folder: 'inbox',
      q: undefined,
      page: 0,
      per_page: 50,
    })
    expect(api.messages.mock.calls.every(([query]) => query.folder !== 'foreign-folder')).toBe(true)
  })
  it('owner reads never mutate flags or opt into remote images implicitly', async () => {
    await click('Hello')
    expect(api.message).toHaveBeenCalledWith('message', false)
    expect(api.change).not.toHaveBeenCalled()
    const frame = container.querySelector('iframe')!
    expect(frame.getAttribute('sandbox')).not.toContain('allow-scripts')
    expect(frame.srcdoc).toContain("default-src 'none'")
    expect(frame.srcdoc).not.toContain("img-src 'self' https:")
    expect(frame.srcdoc).toContain('img { max-width: 100%; height: auto; }')
    expect(frame.className).toContain('flex-1')
    const article = frame.closest('article')!
    expect(article.className).toContain('flex-1')
    const header = article.querySelector('header dl')!
    expect(header.className).toContain('flex-wrap')
    expect(
      container.querySelector('a[href="/api/v1/mail/messages/message/parts/own-blob"]'),
    ).not.toBeNull()
    await click('personalMail.loadRemote')
    expect(api.message).toHaveBeenLastCalledWith('message', true)
    expect(api.change).not.toHaveBeenCalled()
    expect(
      client
        .getQueryCache()
        .getAll()
        .every((query) => query.queryKey[0] === 'mail-user'),
    ).toBe(true)
  })
  it('changes flags only with a real explicit control and resets the reader on folder change', async () => {
    await click('Hello')
    await click('personalMail.markRead')
    expect(api.change).toHaveBeenCalledWith('message', { action: 'seen' })
    await click('personalMail.folders.archive')
    expect(api.messages).toHaveBeenLastCalledWith({
      folder: 'archive',
      q: undefined,
      page: 0,
      per_page: 25,
    })
    expect(container.querySelector('iframe')).toBeNull()
  })
  it('requires confirmation before irreversible deletion', async () => {
    await click('Hello')
    await menuAction('personalMail.moreActions', 'personalMail.deleteForever')
    expect(api.change).not.toHaveBeenCalled()
    const dialog = document.querySelector('[role="alertdialog"]')
    expect(dialog).not.toBeNull()
    const confirm = [...dialog!.querySelectorAll('button')].find(
      (button) => button.textContent === 'common.delete',
    )!
    await act(async () => confirm.click())
    await settle()
    expect(api.change).toHaveBeenCalledWith('message', { action: 'delete' })
  })
  it('forwards through the native API keeping the source HTML and attachments instead of concatenating plain text', async () => {
    api.forward.mockResolvedValue({
      identity_id: 'identity',
      subject: 'Fwd: Hello',
      text: 'Text',
      html: '<p>Safe body</p>',
      to: [],
      cc: [],
      bcc: [],
      attachments: [
        {
          blob_id: 'b-img',
          name: 'logo.png',
          mime: 'image/png',
          cid: 'pic@example.org',
          inline: true,
        },
        { blob_id: 'own-blob', name: 'file.txt', mime: 'text/plain', cid: null, inline: false },
      ],
      reply_to_message: null,
      forward_of_message: 'message',
    })
    await click('Hello')
    await click('personalMail.forward')
    expect(api.forward).toHaveBeenCalledWith('message')
    const subject = document.getElementById('compose-subject') as HTMLInputElement
    expect(subject?.value).toBe('Fwd: Hello')
    // Both the inline image and the regular file survive; the old path dropped both.
    const dialog = document.querySelector('[role="dialog"]')!
    expect(dialog.querySelector('.ProseMirror')?.textContent).toContain('Safe body')
    expect((document.getElementById('compose-bcc') as HTMLInputElement).value).toBe('')
    expect(dialog.textContent).toContain('logo.png')
    expect(dialog.textContent).toContain('file.txt')
  })
})

describe('personal mail folder hierarchy', () => {
  const hierarchy = [
    { id: 'inbox', name: 'Inbox', role: 'inbox', unread: 1 },
    { id: 'parent', name: 'Work', unread: 0 },
    { id: 'child', name: 'Project', parent_id: 'parent', unread: 3 },
  ]

  it('finds a nested folder through a collapsed branch without changing the selected folder', async () => {
    api.folders.mockResolvedValue(hierarchy)
    await coldLoad()
    await act(async () =>
      container
        .querySelector<HTMLButtonElement>('button[aria-label="personalMail.collapseFolder"]')!
        .click(),
    )
    await typeInput('input[aria-label="personalMail.searchFolders"]', 'project')
    expect(desktopFolders(container, 'Work')).toHaveLength(1)
    expect(desktopFolders(container, 'Project')).toHaveLength(1)
    expect(desktopFolders(container, 'personalMail.folders.inbox')).toHaveLength(0)
    expect(api.messages).toHaveBeenLastCalledWith({
      folder: 'inbox',
      q: undefined,
      page: 0,
      per_page: 25,
    })
    await typeInput('input[aria-label="personalMail.searchFolders"]', '')
    expect(desktopFolders(container, 'Project')).toHaveLength(0)
  })

  it('nests a native child under its parent and queries the child id when selected', async () => {
    api.folders.mockResolvedValue(hierarchy)
    await coldLoad()
    const nav = container.querySelector('nav')!
    const parentButton = buttons(nav, 'Work')[0]
    expect(parentButton).toBeDefined()
    const parentItem = parentButton.closest('li')!
    const toggle = parentItem.querySelector<HTMLButtonElement>(
      'button[aria-label="personalMail.collapseFolder"]',
    )!
    expect(toggle.getAttribute('aria-expanded')).toBe('true')
    const childButton = buttons(parentItem.querySelector('ul')!, 'Project')[0]
    expect(childButton).toBeDefined()
    await act(async () => childButton.click())
    await settle()
    expect(api.messages).toHaveBeenLastCalledWith({
      folder: 'child',
      q: undefined,
      page: 0,
      per_page: 25,
    })
    expect(desktopFolders(container, 'Project')[0].getAttribute('aria-current')).toBe('page')
  })

  it('collapses and expands a labeled branch', async () => {
    api.folders.mockResolvedValue(hierarchy)
    await coldLoad()
    const collapse = container.querySelector<HTMLButtonElement>(
      'button[aria-label="personalMail.collapseFolder"]',
    )!
    await act(async () => collapse.click())
    await settle()
    expect(desktopFolders(container, 'Project')).toHaveLength(0)
    expect(
      container
        .querySelector('button[aria-label="personalMail.expandFolder"]')!
        .getAttribute('aria-expanded'),
    ).toBe('false')
    await act(async () =>
      container
        .querySelector<HTMLButtonElement>('button[aria-label="personalMail.expandFolder"]')!
        .click(),
    )
    expect(desktopFolders(container, 'Project')).toHaveLength(1)
  })

  it('moves through the folder tree with roving focus and selects the focused child', async () => {
    api.folders.mockResolvedValue(hierarchy)
    await coldLoad()
    const tree = container.querySelector<HTMLElement>('[role="tree"]')!
    const row = (id: string) => tree.querySelector<HTMLButtonElement>(`[data-folder-id="${id}"]`)!
    const key = async (value: string) =>
      act(async () =>
        (document.activeElement as HTMLElement).dispatchEvent(
          new KeyboardEvent('keydown', { key: value, bubbles: true }),
        ),
      )
    expect(tree.querySelectorAll('[role="treeitem"][tabindex="0"]')).toHaveLength(1)
    await act(async () => row('inbox').focus())
    await key('ArrowDown')
    expect(document.activeElement).toBe(row('parent'))
    await key('ArrowRight')
    expect(document.activeElement).toBe(row('child'))
    expect(row('child').getAttribute('aria-level')).toBe('2')
    await key(' ')
    expect(row('child').getAttribute('aria-selected')).toBe('true')
    await key('ArrowLeft')
    expect(document.activeElement).toBe(row('parent'))
    await key('ArrowLeft')
    expect(tree.querySelector('[data-folder-id="child"]')).toBeNull()
    expect(row('parent').getAttribute('aria-expanded')).toBe('false')
    await key('ArrowRight')
    expect(row('parent').getAttribute('aria-expanded')).toBe('true')
    await key('End')
    expect(document.activeElement).toBe(row('child'))
    await key('Home')
    expect(document.activeElement).toBe(row('inbox'))
  })

  it('returns focus to the selected folder after closing the folder dialog', async () => {
    api.folders.mockResolvedValue(hierarchy)
    await coldLoad()
    await act(async () => desktopFolders(container, 'Project')[0].click())
    await click('personalMail.createFolder')
    await click('common.close')
    await act(async () => {
      await vi.advanceTimersByTimeAsync(30)
    })
    expect(document.activeElement?.getAttribute('data-folder-id')).toBe('child')
  })

  it('keeps a newer folder choice when a pending deletion completes', async () => {
    api.folders.mockResolvedValue(hierarchy)
    await coldLoad()
    await act(async () => buttons(container.querySelector('nav')!, 'Work')[0].click())
    await settle()
    let resolve!: (value: { id: string }) => void
    api.remove.mockImplementationOnce(
      () =>
        new Promise<{ id: string }>((onResolve) => {
          resolve = onResolve
        }),
    )
    await menuAction('personalMail.folderActions', 'personalMail.deleteFolder')
    await click('common.delete')
    expect(api.remove).toHaveBeenCalledExactlyOnceWith('parent')
    // Folder navigation stays available while the deletion is in flight.
    await act(async () => desktopFolders(container, 'Project')[0].click())
    await settle()
    await act(async () => resolve({ id: 'parent' }))
    await settle()
    expect(api.messages).toHaveBeenLastCalledWith({
      folder: 'child',
      q: undefined,
      page: 0,
      per_page: 25,
    })
    expect(desktopFolders(container, 'Project')[0].getAttribute('aria-current')).toBe('page')
    expect(api.remove).toHaveBeenCalledTimes(1)
  })

  it('clears the reader when the deleted folder is still the active one', async () => {
    api.folders.mockResolvedValue(hierarchy)
    await coldLoad()
    await act(async () => buttons(container.querySelector('nav')!, 'Work')[0].click())
    await settle()
    await menuAction('personalMail.folderActions', 'personalMail.deleteFolder')
    await click('common.delete')
    await settle()
    expect(api.remove).toHaveBeenCalledExactlyOnceWith('parent')
    expect(api.messages).toHaveBeenLastCalledWith({
      folder: 'inbox',
      q: undefined,
      page: 0,
      per_page: 25,
    })
  })

  it('creates under the explicitly chosen parent and distinguishes same-name paths', async () => {
    api.folders.mockResolvedValue([
      { id: 'a', name: 'Alpha', unread: 0 },
      { id: 'b', name: 'Beta', unread: 0 },
      { id: 'a-box', name: 'Box', parent_id: 'a', unread: 0 },
      { id: 'b-box', name: 'Box', parent_id: 'b', unread: 0 },
    ])
    await coldLoad()
    await click('personalMail.createFolder')
    expect(pickerPath()).toContain('Alpha')
    await pressDialog('Box')
    expect(pickerPath()).toContain('Alpha / Box')
    await pickerKey('ArrowLeft')
    expect(document.activeElement).toBe(dialogButton('Box'))
    await pickerKey('ArrowLeft')
    expect(document.activeElement).toBe(dialogButton('Alpha'))
    expect(document.querySelector('[role="dialog"]')?.textContent).not.toContain('Box')
    await pickerKey('ArrowDown')
    expect(document.activeElement).toBe(dialogButton('Beta'))
    await pickerKey('ArrowRight')
    expect(document.activeElement).toBe(dialogButton('Box'))
    await pickerKey('ArrowRight')
    expect(pickerPath()).toContain('Beta / Box')
    expect(api.create).not.toHaveBeenCalled()
    await typeInput('#mail-folder-name', 'Nested')
    await click('common.save')
    expect(api.create).toHaveBeenCalledExactlyOnceWith({ name: 'Nested', parent_id: 'b-box' })
  })

  it('moves up from the initial parent and sends null for the top level', async () => {
    api.folders.mockResolvedValue([
      { id: 'inbox', name: 'Inbox', role: 'inbox', unread: 0 },
      { id: 'work', name: 'Work', unread: 0 },
    ])
    await coldLoad()
    await click('personalMail.createFolder')
    expect(pickerPath()).toContain('personalMail.folders.inbox')
    await pressDialog('personalMail.folderUp: personalMail.folderParentRoot')
    expect(pickerPath()).toContain('personalMail.folderParentRoot')
    await typeInput('#mail-folder-name', 'Top')
    await click('common.save')
    expect(api.create).toHaveBeenCalledExactlyOnceWith({ name: 'Top', parent_id: null })
  })

  it('renames a nested folder without changing its native parent', async () => {
    api.folders.mockResolvedValue([
      { id: 'parent', name: 'Work', unread: 0 },
      { id: 'child', name: 'Project', parent_id: 'parent', unread: 0 },
    ])
    await coldLoad()
    await act(async () => buttons(container, 'Project')[0].click())
    await settle()
    await menuAction('personalMail.folderActions', 'personalMail.renameFolder')
    expect(document.querySelector<HTMLInputElement>('#mail-folder-name')!.value).toBe('Project')
    await typeInput('#mail-folder-name', 'Renamed')
    await click('common.save')
    expect(api.rename).toHaveBeenCalledExactlyOnceWith('child', {
      name: 'Renamed',
      parent_id: 'parent',
    })
  })

  it.each(['move', 'copy'])('confirms a nested %s by native id only', async (action) => {
    api.folders.mockResolvedValue(hierarchy)
    await coldLoad()
    await click('Hello')
    await menuAction('personalMail.moreActions', `personalMail.${action}`)
    expect(dialogButton(`personalMail.${action}`).disabled).toBe(true)
    await pressDialog('Work')
    expect(dialogButton(`personalMail.${action}`).disabled).toBe(false)
    await pressDialog('Project')
    expect(pickerPath()).toContain('Work / Project')
    expect(api.change).not.toHaveBeenCalled()
    await pressDialog(`personalMail.${action}`)
    expect(api.change).toHaveBeenCalledExactlyOnceWith('message', { action, folder_id: 'child' })
    expect(document.querySelector('[role="dialog"]')).toBeNull()
  })

  it('cancels without filing and resets the destination when reopened', async () => {
    await click('Hello')
    await menuAction('personalMail.moreActions', 'personalMail.move')
    await pressDialog('personalMail.folders.archive')
    await pressDialog('common.cancel')
    expect(document.querySelector('[role="dialog"]')).toBeNull()
    expect(document.activeElement?.getAttribute('aria-label')).toBe('personalMail.moreActions')
    await menuAction('personalMail.moreActions', 'personalMail.copy')
    expect(dialogButton('personalMail.copy').disabled).toBe(true)
    expect(api.change).not.toHaveBeenCalled()
    expect(api.bulk).not.toHaveBeenCalled()
  })

  it('blocks detached branches and a destination removed during a refetch', async () => {
    api.folders.mockResolvedValue([
      ...hierarchy,
      { id: 'lost', name: 'Lost', parent_id: 'missing', unread: 0 },
      { id: 'loop', name: 'Loop', parent_id: 'loop', unread: 0 },
    ])
    await coldLoad()
    await click('Hello')
    await menuAction('personalMail.moreActions', 'personalMail.move')
    expect(dialogButton('Lost (personalMail.folderUnavailable)').disabled).toBe(true)
    expect(dialogButton('Loop (personalMail.folderUnavailable)').disabled).toBe(true)
    await pressDialog('Work')
    await pressDialog('Project')
    api.folders.mockResolvedValue(hierarchy.filter((folder) => folder.id !== 'child'))
    await act(async () => {
      await client.invalidateQueries({ queryKey: ['mail-user', 'mail', 'folders'] })
    })
    await settle()
    expect(pickerPath()).toContain('personalMail.folderUnavailable')
    expect(dialogButton('personalMail.move').disabled).toBe(true)
    await pressDialog('personalMail.move')
    expect(api.change).not.toHaveBeenCalled()
    await pressDialog('Work')
    expect(dialogButton('personalMail.move').disabled).toBe(false)
  })

  it.each(['move', 'copy'])('keeps the selection scope for bulk %s', async (action) => {
    api.folders.mockResolvedValue(hierarchy)
    api.messages.mockResolvedValue({ total: 10, items: [summary, { ...summary, id: 'second' }] })
    api.bulk.mockResolvedValue({ matched: 2, changed: 2, failed: 0, truncated: false })
    await coldLoad()
    await click('personalMail.selectAllOnPage')
    if (action === 'copy') await click('personalMail.selectAllMatching')
    await click(`personalMail.${action}`)
    await pressDialog('Work')
    await pressDialog('Project')
    expect(api.bulk).not.toHaveBeenCalled()
    await pressDialog(`personalMail.${action}`)
    const scope =
      action === 'copy'
        ? { select_all: true, folder: 'inbox', q: undefined }
        : { ids: ['message', 'second'] }
    expect(api.bulk).toHaveBeenCalledExactlyOnceWith({ ...scope, action, folder_id: 'child' })
    expect(api.change).not.toHaveBeenCalled()
    expect(document.querySelector('[role="dialog"]')).toBeNull()
  })

  it('keeps the chosen folder and an open editor across a folder refetch', async () => {
    api.folders.mockResolvedValue(hierarchy)
    await coldLoad()
    await act(async () => buttons(container, 'Project')[0].click())
    await settle()
    await click('personalMail.createFolder')
    expect(document.querySelector('#mail-folder-name')).not.toBeNull()
    await act(async () => {
      await client.invalidateQueries({ queryKey: ['mail-user', 'mail', 'folders'] })
    })
    await settle()
    expect(document.querySelector('#mail-folder-name')).not.toBeNull()
    expect(api.messages).toHaveBeenLastCalledWith({
      folder: 'child',
      q: undefined,
      page: 0,
      per_page: 25,
    })
  })

  it('performs each folder mutation exactly once', async () => {
    api.folders.mockResolvedValue(hierarchy)
    await coldLoad()
    await act(async () => buttons(container, 'Project')[0].click())
    await settle()
    await click('personalMail.createFolder')
    await typeInput('#mail-folder-name', 'Once')
    await click('common.save')
    expect(api.create).toHaveBeenCalledExactlyOnceWith({ name: 'Once', parent_id: 'child' })
    await menuAction('personalMail.folderActions', 'personalMail.renameFolder')
    await typeInput('#mail-folder-name', 'Twice')
    await click('common.save')
    expect(api.rename).toHaveBeenCalledTimes(1)
  })

  it('supports Shift+Click range, Ctrl+A selection without hijacking search input, and select-all matching', async () => {
    const pageItems = [
      { ...summary, id: 'm1', subject: 'First' },
      { ...summary, id: 'm2', subject: 'Second' },
      { ...summary, id: 'm3', subject: 'Third' },
    ]
    api.messages.mockResolvedValue({ total: 10, items: pageItems })
    await coldLoad()

    const checkboxes = [...container.querySelectorAll<HTMLButtonElement>('ul [role="checkbox"]')]
    expect(checkboxes).toHaveLength(3)

    // Click first row checkbox, then Shift+Click third row checkbox to select m1..m3.
    await act(async () => checkboxes[0].click())
    await settle()
    await act(async () => {
      checkboxes[2].dispatchEvent(
        new MouseEvent('click', { bubbles: true, cancelable: true, shiftKey: true }),
      )
    })
    await settle()
    expect(checkboxes.every((box) => box.getAttribute('aria-checked') === 'true')).toBe(true)

    // Clear with Escape, then verify Ctrl+A inside the search input does NOT select messages.
    await act(async () => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    })
    await settle()
    const searchInput = container.querySelector<HTMLInputElement>('input[type="search"]')!
    await act(async () => {
      searchInput.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'a', ctrlKey: true, bubbles: true }),
      )
    })
    await settle()
    expect(checkboxes.some((box) => box.getAttribute('aria-checked') === 'true')).toBe(false)

    // Ctrl+A on the list selects all rows on the page and exposes the Select all matching banner.
    await act(async () => {
      document.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'a', ctrlKey: true, bubbles: true }),
      )
    })
    await settle()
    expect(checkboxes.every((box) => box.getAttribute('aria-checked') === 'true')).toBe(true)
    expect(container.textContent).toContain('personalMail.selectAllMatching')

    // Click markRead on explicit page selection -> calls bulkChangeMessages with explicit ids.
    await click('personalMail.markRead')
    expect(api.bulk).toHaveBeenCalledWith({
      ids: ['m1', 'm2', 'm3'],
      action: 'seen',
    } satisfies BulkMessageChange)

    // Select page again and upgrade to select_all across search/folder results.
    await act(async () => {
      document.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'a', ctrlKey: true, bubbles: true }),
      )
    })
    await settle()
    await click('personalMail.selectAllMatching')
    await click('personalMail.archive')
    expect(api.bulk).toHaveBeenLastCalledWith({
      select_all: true,
      folder: 'inbox',
      q: undefined,
      action: 'archive',
    } satisfies BulkMessageChange)
  })
})
