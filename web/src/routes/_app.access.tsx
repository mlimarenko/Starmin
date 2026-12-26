import { useState } from 'react'
import { createFileRoute, getRouteApi, redirect } from '@tanstack/react-router'
import { useQuery } from '@tanstack/react-query'
import { Trash2 } from 'lucide-react'
import { toast } from 'sonner'

import type { Role, RulesAccessOverride, User, Users } from '@/api/endpoints'
import {
  rulesAccessQuery,
  useRulesAccessMutation,
  usersQuery,
  useUserMutation,
} from '@/api/queries'
import { ErrorState, LoadingState } from '@/components/data-state'
import { PageHeader } from '@/components/page-header'
import { LocalDataTable } from '@/components/table/controls'
import type { ColumnDef } from '@/components/table/types'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { useI18n } from '@/i18n/provider'

export const Route = createFileRoute('/_app/access')({
  beforeLoad: ({ context }) => {
    if (!context.me.can_manage_users) throw redirect({ to: '/mailboxes' })
  },
  component: AccessPage,
})

const appRoute = getRouteApi('/_app')

function GrantDialog({
  user,
  roles,
  onClose,
}: {
  user: User
  roles: Users['roles']
  onClose: () => void
}) {
  const { t, formatError } = useI18n()
  const [role, setRole] = useState(user.role)
  const [disabled, setDisabled] = useState(user.disabled)
  const update = useUserMutation()
  const capabilities = roles.find((definition) => definition.role === role)?.capabilities ?? []
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !update.isPending) onClose()
      }}
    >
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{t('access.editTitle', { login: user.login })}</DialogTitle>
          <DialogDescription>{t('access.immediateEffect')}</DialogDescription>
        </DialogHeader>
        <details className="break-all text-xs text-muted-foreground">
          <summary className="cursor-pointer">{t('access.identity')}</summary>
          <p>
            {user.issuer} · {user.subject}
          </p>
        </details>
        <form
          className="flex flex-col gap-4"
          onSubmit={(event) => {
            event.preventDefault()
            update.mutate(
              { id: user.id, body: { role, disabled } },
              {
                onSuccess: () => {
                  toast.success(t('access.saved'))
                  onClose()
                },
              },
            )
          }}
        >
          <div className="flex flex-col gap-2">
            <Label htmlFor="operator-role">{t('access.role')}</Label>
            <Select
              value={role}
              onValueChange={(value) => setRole(value as Role)}
              disabled={update.isPending}
            >
              <SelectTrigger id="operator-role" aria-describedby="operator-role-hint">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {roles.map((definition) => (
                  <SelectItem key={definition.role} value={definition.role}>
                    {t(`user.roles.${definition.role}`)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <p id="operator-role-hint" className="text-sm text-muted-foreground">
              {t(`access.roleHints.${role}`)}
            </p>
          </div>
          <section aria-labelledby="role-permissions-title" className="flex flex-col gap-2">
            <h3 id="role-permissions-title" className="text-sm font-medium">
              {t('access.permissions')}
            </h3>
            <ul className="grid gap-1 text-sm text-muted-foreground sm:grid-cols-2">
              {capabilities.map((capability) => (
                <li key={capability}>{t(`tokens.capabilities.${capability}`)}</li>
              ))}
            </ul>
          </section>
          <div className="flex items-center gap-2">
            <Switch
              id="operator-disabled"
              checked={disabled}
              onCheckedChange={setDisabled}
              disabled={update.isPending}
            />
            <Label htmlFor="operator-disabled">{t('access.disabled')}</Label>
          </div>
          {update.isError ? (
            <p role="alert" className="text-sm text-destructive">
              {formatError(update.error)}
            </p>
          ) : null}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={update.isPending}>
              {t('common.cancel')}
            </Button>
            <Button
              type="submit"
              disabled={update.isPending || (role === user.role && disabled === user.disabled)}
            >
              {t(update.isPending ? 'common.saving' : 'common.save')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

function RulesAccessCard({ canManage }: { canManage: boolean }) {
  const { t, formatError } = useI18n()
  const policy = useQuery(rulesAccessQuery)
  const save = useRulesAccessMutation()
  const [username, setUsername] = useState('')
  const [decision, setDecision] = useState<'allow' | 'deny'>('allow')

  const currentOverrides = policy.data?.overrides ?? []

  function commit(nextDefault: boolean, nextOverrides: RulesAccessOverride[], onDone?: () => void) {
    save.mutate(
      { default_allowed: nextDefault, overrides: nextOverrides },
      {
        onSuccess: () => {
          toast.success(t('access.rulesPolicy.saved'))
          onDone?.()
        },
        onError: (error) => toast.error(formatError(error)),
      },
    )
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('access.rulesPolicy.title')}</CardTitle>
        <CardDescription>{t('access.rulesPolicy.description')}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {policy.isError ? (
          <ErrorState error={policy.error} onRetry={() => void policy.refetch()} />
        ) : policy.isPending ? (
          <LoadingState rows={3} />
        ) : (
          <>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="space-y-0.5">
                <Label>{t('access.rulesPolicy.defaultMode')}</Label>
                {!canManage ? (
                  <p className="text-xs text-muted-foreground">
                    {t('access.rulesPolicy.readOnlyHint')}
                  </p>
                ) : null}
              </div>
              <div
                role="radiogroup"
                aria-label={t('access.rulesPolicy.defaultMode')}
                className="inline-flex flex-wrap items-center gap-1 rounded-lg border bg-muted/40 p-1"
              >
                {[
                  { value: true, label: t('access.rulesPolicy.allowAll') },
                  { value: false, label: t('access.rulesPolicy.restrictAll') },
                ].map((option) => {
                  const active = policy.data.default_allowed === option.value
                  return (
                    <Button
                      key={String(option.value)}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      size="sm"
                      variant={active ? 'secondary' : 'ghost'}
                      disabled={!canManage || save.isPending}
                      onClick={() => {
                        if (!active) commit(option.value, currentOverrides)
                      }}
                    >
                      {option.label}
                    </Button>
                  )
                })}
              </div>
            </div>

            <div className="space-y-2 border-t pt-4">
              <h3 className="text-sm font-medium">{t('access.rulesPolicy.overrides')}</h3>
              {currentOverrides.length === 0 ? (
                <p className="text-xs text-muted-foreground">
                  {t('access.rulesPolicy.overridesEmpty')}
                </p>
              ) : (
                <ul className="divide-y rounded-md border">
                  {currentOverrides.map((entry) => (
                    <li
                      key={entry.username}
                      className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-sm"
                    >
                      <span className="min-w-0 font-mono text-xs break-all">{entry.username}</span>
                      <div className="flex items-center gap-2">
                        <Badge variant={entry.allowed ? 'secondary' : 'destructive'}>
                          {t(
                            entry.allowed ? 'access.rulesPolicy.allow' : 'access.rulesPolicy.deny',
                          )}
                        </Badge>
                        {canManage ? (
                          <Button
                            type="button"
                            size="icon-sm"
                            variant="ghost"
                            disabled={save.isPending}
                            aria-label={t('access.rulesPolicy.remove', {
                              username: entry.username,
                            })}
                            onClick={() => {
                              commit(
                                policy.data.default_allowed,
                                currentOverrides.filter((item) => item.username !== entry.username),
                              )
                            }}
                          >
                            <Trash2 className="size-4" aria-hidden />
                          </Button>
                        ) : null}
                      </div>
                    </li>
                  ))}
                </ul>
              )}

              {canManage ? (
                <form
                  className="flex flex-col gap-2 pt-2 sm:flex-row sm:items-center"
                  onSubmit={(event) => {
                    event.preventDefault()
                    const normalized = username.trim().toLowerCase()
                    if (!normalized) return
                    const withoutExisting = currentOverrides.filter(
                      (item) => item.username !== normalized,
                    )
                    commit(
                      policy.data.default_allowed,
                      [...withoutExisting, { username: normalized, allowed: decision === 'allow' }],
                      () => setUsername(''),
                    )
                  }}
                >
                  <Input
                    value={username}
                    disabled={save.isPending}
                    aria-label={t('access.rulesPolicy.userLabel')}
                    placeholder={t('access.rulesPolicy.userPlaceholder')}
                    onChange={(event) => setUsername(event.target.value)}
                    className="sm:flex-1"
                  />
                  <Select
                    value={decision}
                    disabled={save.isPending}
                    onValueChange={(value) => setDecision(value as 'allow' | 'deny')}
                  >
                    <SelectTrigger
                      aria-label={t('access.rulesPolicy.decisionLabel')}
                      className="sm:w-40"
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="allow">{t('access.rulesPolicy.allow')}</SelectItem>
                      <SelectItem value="deny">{t('access.rulesPolicy.deny')}</SelectItem>
                    </SelectContent>
                  </Select>
                  <Button type="submit" disabled={save.isPending || !username.trim()}>
                    {t('access.rulesPolicy.add')}
                  </Button>
                </form>
              ) : null}
            </div>
          </>
        )}
      </CardContent>
    </Card>
  )
}

function AccessPage() {
  const { t } = useI18n()
  const { me } = appRoute.useRouteContext()
  const users = useQuery(usersQuery)
  const [selected, setSelected] = useState<User | null>(null)
  const columns: ColumnDef<User>[] = [
    { id: 'login', header: t('auth.username'), className: 'max-w-32' },
    { id: 'name', header: t('access.name'), className: 'hidden xl:table-cell' },
    {
      id: 'sign_in',
      header: t('access.signIn'),
      className: 'hidden xl:table-cell',
      accessor: (user) => (user.recovery ? 'local' : 'sso'),
      filterLabel: (value) => t(`access.signInMethods.${value}`),
      cell: (user) => (
        <Badge variant="outline">
          {t(`access.signInMethods.${user.recovery ? 'local' : 'sso'}`)}
        </Badge>
      ),
    },
    {
      id: 'role',
      header: t('access.role'),
      className: 'hidden whitespace-normal md:table-cell',
      filterLabel: (value) => t(`user.roles.${value}`),
      cell: (user) => t(`user.roles.${user.role}`),
    },
    {
      id: 'disabled',
      header: t('access.status'),
      dataType: 'boolean',
      filterLabel: (value) => t(value === 'true' ? 'access.disabled' : 'access.enabled'),
      cell: (user) => (
        <Badge variant={user.disabled ? 'destructive' : 'secondary'}>
          {t(user.disabled ? 'access.disabled' : 'access.enabled')}
        </Badge>
      ),
    },
  ]
  return (
    <div className="flex min-w-0 flex-col gap-4">
      <PageHeader
        title={t('access.title')}
        description={t('access.admissionHint')}
        actions={
          <Button
            variant="outline"
            disabled={users.isFetching}
            onClick={() => void users.refetch()}
          >
            {t('common.refresh')}
          </Button>
        }
      />
      {users.isError ? (
        <ErrorState error={users.error} onRetry={() => void users.refetch()} />
      ) : users.isPending ? (
        <LoadingState rows={6} />
      ) : (
        <LocalDataTable
          data={users.data.items}
          columns={columns}
          rowKey={(user) => String(user.id)}
          mobileRow={(user) => (
            <div className="flex flex-col gap-1">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium">{user.login}</p>
                  <p className="truncate text-xs text-muted-foreground">{user.name}</p>
                </div>
                <Badge variant={user.disabled ? 'destructive' : 'secondary'}>
                  {t(user.disabled ? 'access.disabled' : 'access.enabled')}
                </Badge>
              </div>
              <span className="text-xs text-muted-foreground">
                {t('access.role')}: {t(`user.roles.${user.role}`)} ·{' '}
                {t(`access.signInMethods.${user.recovery ? 'local' : 'sso'}`)}
              </span>
              {user.recovery || user.id === me.user_id ? (
                <span className="text-xs whitespace-normal text-muted-foreground">
                  {t(user.recovery ? 'access.recoveryProtected' : 'access.selfProtected')}
                </span>
              ) : (
                <Button
                  size="sm"
                  variant="outline"
                  className="self-start"
                  aria-label={t('access.editTitle', { login: user.login })}
                  onClick={() => setSelected(user)}
                >
                  {t('access.edit')}
                </Button>
              )}
            </div>
          )}
          renderActions={(user) =>
            user.recovery || user.id === me.user_id ? (
              <span className="inline-block max-w-32 text-xs whitespace-normal text-muted-foreground">
                {t(user.recovery ? 'access.recoveryProtected' : 'access.selfProtected')}
              </span>
            ) : (
              <Button
                size="sm"
                variant="outline"
                aria-label={t('access.editTitle', { login: user.login })}
                onClick={() => setSelected(user)}
              >
                {t('access.edit')}
              </Button>
            )
          }
        />
      )}
      {me.can_view_rules ? <RulesAccessCard canManage={me.can_manage_rules} /> : null}
      {selected && users.data ? (
        <GrantDialog
          key={selected.id}
          user={selected}
          roles={users.data.roles}
          onClose={() => setSelected(null)}
        />
      ) : null}
    </div>
  )
}
