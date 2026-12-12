import { useState } from 'react'

import { createFileRoute, getRouteApi, Link, useNavigate } from '@tanstack/react-router'
import { ArrowLeft, KeyRound, Lock, LockOpen, Trash2 } from 'lucide-react'
import { toast } from 'sonner'

import { useAccount, useAccountMutations } from '@/api/queries'
import { EmptyState, ErrorState, LoadingState } from '@/components/data-state'
import { PageHeader } from '@/components/page-header'
import { MailboxMail } from '@/components/mailbox-mail'
import { MailboxCleanupDialog } from '@/components/mailbox-cleanup-dialog'
import { MailboxOverview } from '@/components/mailbox-overview'
import { MailboxRules } from '@/components/mailbox-rules'
import { PasswordDialog } from '@/components/password-dialog'
import { TabSelect } from '@/components/tab-select'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { useDialogReturnFocus } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { useI18n } from '@/i18n/provider'

export const Route = createFileRoute('/_app/mailboxes/$id')({
  remountDeps: ({ params }) => params.id,
  component: MailboxPage,
})

const appRoute = getRouteApi('/_app')

function MailboxPage() {
  const { t, formatError } = useI18n()
  const { id } = Route.useParams()
  const navigate = useNavigate()
  const { me } = appRoute.useRouteContext()
  const account = useAccount(id)
  const { setLock, setPassword, remove } = useAccountMutations(id)

  const [tab, setTab] = useState('overview')
  const [passwordOpen, setPasswordOpen] = useState(false)
  const [cleanupOpen, setCleanupOpen] = useState(false)
  const [deleteOpen, setDeleteOpen] = useState(false)
  const [deleteConfirm, setDeleteConfirm] = useState('')
  const returnFocus = useDialogReturnFocus()

  if (account.isLoading) return <LoadingState rows={6} />
  if (account.isError) {
    return <ErrorState error={account.error} onRetry={() => void account.refetch()} />
  }
  if (!account.data) return <EmptyState message={t('mailbox.notFound')} />

  const data = account.data

  return (
    <div className="flex h-full min-h-0 flex-col gap-4 overflow-hidden">
      <div className="flex shrink-0 flex-col gap-2">
        <Link
          to="/mailboxes"
          className="flex w-fit items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft className="size-4" aria-hidden />
          {t('mailboxes.title')}
        </Link>
        <PageHeader
          title={data.email}
          badges={
            data.locked ? (
              <Badge variant="destructive" className="gap-1">
                <Lock className="size-3" aria-hidden />
                {t('mailboxes.locked')}
              </Badge>
            ) : (
              <Badge variant="secondary">{t('mailboxes.unlocked')}</Badge>
            )
          }
          actions={
            <>
              {me.can_manage_mail ? (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={(event) => {
                    returnFocus.capture(event.currentTarget)
                    setCleanupOpen(true)
                  }}
                >
                  {t('cleanup.title')}
                </Button>
              ) : null}
              {me.can_manage ? (
                <>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={(event) => {
                      returnFocus.capture(event.currentTarget)
                      setPasswordOpen(true)
                    }}
                  >
                    <KeyRound className="size-4" aria-hidden />
                    {t('mailbox.setPassword')}
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() =>
                      setLock.mutate(
                        { id, locked: !data.locked },
                        { onSuccess: () => toast.success(t('mailbox.saved')) },
                      )
                    }
                    disabled={setLock.isPending}
                  >
                    {data.locked ? (
                      <LockOpen className="size-4" aria-hidden />
                    ) : (
                      <Lock className="size-4" aria-hidden />
                    )}
                    {data.locked ? t('mailbox.unlock') : t('mailbox.lock')}
                  </Button>
                  <Button
                    variant="destructive"
                    size="sm"
                    onClick={(event) => {
                      returnFocus.capture(event.currentTarget)
                      setDeleteOpen(true)
                    }}
                  >
                    <Trash2 className="size-4" aria-hidden />
                    {t('mailbox.delete')}
                  </Button>
                </>
              ) : null}
            </>
          }
        />
        {data.locked ? (
          <p className="text-sm text-muted-foreground">{t('mailbox.lockedNotice')}</p>
        ) : null}
      </div>

      <Tabs value={tab} onValueChange={setTab} className="flex min-h-0 flex-1 flex-col">
        <TabSelect
          className="md:hidden"
          value={tab}
          onValueChange={setTab}
          label={t('mailboxes.title')}
          items={[
            { value: 'overview', label: t('mailbox.overview') },
            ...(me.can_view_rules ? [{ value: 'rules', label: t('mailbox.forwarding') }] : []),
            ...(me.can_read_mail ? [{ value: 'mail', label: t('mailbox.mail') }] : []),
          ]}
        />
        <div className="hidden md:block">
          <TabsList aria-label={t('mailboxes.title')}>
            <TabsTrigger value="overview">{t('mailbox.overview')}</TabsTrigger>
            {me.can_view_rules ? (
              <TabsTrigger value="rules">{t('mailbox.forwarding')}</TabsTrigger>
            ) : null}
            {me.can_read_mail ? <TabsTrigger value="mail">{t('mailbox.mail')}</TabsTrigger> : null}
          </TabsList>
        </div>
        <TabsContent value="overview" className="min-h-0 flex-1 overflow-auto">
          <MailboxOverview key={data.id} account={data} canManage={me.can_manage} />
        </TabsContent>
        {me.can_view_rules ? (
          <TabsContent value="rules" className="min-h-0 flex-1 overflow-auto">
            <MailboxRules accountId={id} email={data.email} canManage={me.can_manage_rules} />
          </TabsContent>
        ) : null}
        {me.can_read_mail ? (
          <TabsContent value="mail" className="min-h-0 flex-1 overflow-hidden">
            <MailboxMail accountId={id} email={data.email} canManageMail={me.can_manage_mail} />
          </TabsContent>
        ) : null}
      </Tabs>
      {me.can_manage_mail ? (
        <MailboxCleanupDialog
          accountId={id}
          email={data.email}
          open={cleanupOpen}
          onClose={() => {
            returnFocus.close()
            setCleanupOpen(false)
          }}
          onCloseAutoFocus={returnFocus.onCloseAutoFocus}
        />
      ) : null}

      {passwordOpen ? (
        <PasswordDialog
          email={data.email}
          pending={setPassword.isPending}
          error={setPassword.error}
          onClose={() => {
            returnFocus.close()
            setPassword.reset()
            setPasswordOpen(false)
          }}
          onCloseAutoFocus={returnFocus.onCloseAutoFocus}
          onSubmit={(password) =>
            setPassword.mutate(
              { id, password },
              {
                onSuccess: () => {
                  toast.success(t('mailbox.passwordSet'))
                  returnFocus.close()
                  setPassword.reset()
                  setPasswordOpen(false)
                },
              },
            )
          }
        />
      ) : null}

      <AlertDialog
        open={deleteOpen}
        onOpenChange={(open) => {
          if (!open) {
            returnFocus.close()
            setDeleteConfirm('')
          }
          setDeleteOpen(open)
        }}
      >
        <AlertDialogContent onCloseAutoFocus={returnFocus.onCloseAutoFocus}>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('mailbox.deleteTitle', { email: data.email })}</AlertDialogTitle>
            <AlertDialogDescription>{t('mailbox.deleteWarning')}</AlertDialogDescription>
          </AlertDialogHeader>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="delete-confirm">
              {t('mailbox.deleteConfirmLabel', { email: data.email })}
            </Label>
            <Input
              id="delete-confirm"
              value={deleteConfirm}
              onChange={(event) => setDeleteConfirm(event.target.value)}
              autoComplete="off"
            />
          </div>
          {remove.isError ? (
            <p role="alert" className="text-sm text-destructive">
              {formatError(remove.error)}
            </p>
          ) : null}
          <AlertDialogFooter>
            <AlertDialogCancel>{t('common.cancel')}</AlertDialogCancel>
            <AlertDialogAction
              disabled={deleteConfirm !== data.email || remove.isPending}
              onClick={(event) => {
                event.preventDefault()
                remove.mutate(
                  { id, confirm: deleteConfirm },
                  {
                    onSuccess: () => {
                      toast.success(t('mailbox.saved'))
                      void navigate({ to: '/mailboxes' })
                    },
                  },
                )
              }}
            >
              {t('common.delete')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
