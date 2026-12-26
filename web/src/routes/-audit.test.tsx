// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import type { AuditEntry } from '@/api/endpoints'
import { I18nProvider } from '@/i18n/provider'
import { AuditActor, actorIdentity } from './_app.audit'

vi.mock('@tanstack/react-router', async (original) => ({
  ...(await original<typeof import('@tanstack/react-router')>()),
  createFileRoute: () => (options: unknown) => options,
}))

const entry: AuditEntry = {
  id: 1,
  at: '2024-01-01T00:00:00Z',
  actor: 'alice',
  actor_name: 'Alice Example',
  action: 'mail.auth.login',
  target: 'subject',
  details: {},
  outcome: 'ok',
  error: null,
  client_ip: null,
}

it('renders login and distinct name, and identifies non-human events', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const container = document.createElement('div')
  const root = createRoot(container)
  try {
    await act(async () =>
      root.render(
        <I18nProvider>
          <AuditActor entry={entry} />
        </I18nProvider>,
      ),
    )
    expect(container.textContent).toBe('aliceAlice Example')
    const t = (key: string) => key
    expect(actorIdentity({ ...entry, actor_name: 'alice' }, t)).toEqual({
      login: 'alice',
      name: '',
    })
    expect(actorIdentity({ ...entry, action: 'auth.recovery.reconcile' }, t)).toEqual({
      login: 'audit.system',
      name: '',
    })
    expect(actorIdentity({ ...entry, action: 'metrics.sample' }, t)).toEqual({
      login: 'audit.system',
      name: '',
    })
    expect(
      actorIdentity({ ...entry, actor: 'oidc-flow', action: 'mail.auth.flow.start' }, t),
    ).toEqual({ login: 'audit.beforeLogin', name: '' })
    expect(actorIdentity({ ...entry, actor: '' }, t).login).toBe('audit.unknown')
  } finally {
    await act(async () => root.unmount())
    vi.unstubAllGlobals()
  }
})
