import { lazy, Suspense, type ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useI18n } from '@/i18n/provider'
import { loadUserSession, userSessionKey } from './session'
import { usePreferencesQuery } from './preferences-api'

const MailPage = lazy(() => import('./mail').then((module) => ({ default: module.MailPage })))
const ContactsPage = lazy(() =>
  import('./contacts').then((module) => ({ default: module.ContactsPage })),
)
const CalendarPage = lazy(() =>
  import('./calendar').then((module) => ({ default: module.CalendarPage })),
)
const PreferencesPage = lazy(() =>
  import('./preferences').then((module) => ({ default: module.PreferencesPage })),
)
const RulesPage = lazy(() => import('./rules').then((module) => ({ default: module.RulesPage })))

function PageBoundary({ children }: { children: ReactNode }) {
  const { t } = useI18n()
  return (
    <Suspense
      fallback={
        <p role="status" className="p-4 text-muted-foreground">
          {t('common.loading')}
        </p>
      }
    >
      {children}
    </Suspense>
  )
}

export function MailView() {
  // Observe the shell's verified identity without starting another session request.
  const session = useQuery({ queryKey: userSessionKey, queryFn: loadUserSession, enabled: false })
  const preferences = usePreferencesQuery()
  const { t } = useI18n()
  if (!session.data || preferences.isPending) return <p role="status">{t('common.loading')}</p>
  const owner = JSON.stringify([session.data.issuer, session.data.subject])
  return (
    <PageBoundary>
      <MailPage key={owner} owner={owner} />
    </PageBoundary>
  )
}
export function ContactsView() {
  return (
    <PageBoundary>
      <ContactsPage />
    </PageBoundary>
  )
}
export function CalendarView() {
  return (
    <PageBoundary>
      <CalendarPage />
    </PageBoundary>
  )
}
export function PreferencesView() {
  return (
    <PageBoundary>
      <PreferencesPage />
    </PageBoundary>
  )
}
export function RulesView() {
  return (
    <PageBoundary>
      <RulesPage />
    </PageBoundary>
  )
}
