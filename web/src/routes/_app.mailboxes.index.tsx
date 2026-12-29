import { createFileRoute, Link } from '@tanstack/react-router'
import { useQuery } from '@tanstack/react-query'
import { Eraser, Plus } from 'lucide-react'

import type { AccountSummary, PageAccountSummary } from '@/api/endpoints'
import type { AddAccountsToListResult } from '@/api/queries'
import {
  meQuery,
  useAccounts,
  useAddAccountsToList,
  useBulkAccountDeleteMutation,
  useBulkAccountMutation,
  useLists,
} from '@/api/queries'
import { ErrorState, LoadingState } from '@/components/data-state'
import { PageHeader } from '@/components/page-header'
import { MobileList, MobileListEmpty } from '@/components/table/mobile-list'
import { MailboxBulkActions } from '@/components/mailbox-bulk-actions'
import type { DeleteSelectedState, ListOption } from '@/components/mailbox-bulk-actions'
import { useMailboxColumns } from '@/components/mailbox-columns'
import { MailboxCreateDialog } from '@/components/mailbox-create-dialog'
import { MailboxCleanupDialog } from '@/components/mailbox-cleanup-dialog'
import { Pagination } from '@/components/pagination'
import { QuotaBar } from '@/components/quota-bar'
import {
  RemoteTableBody,
  TableColumnHead,
  TableSelectionHead,
  TableSelectionCell,
  TableToolbar,
} from '@/components/table/controls'
import { TableBulkActions } from '@/components/table-bulk-actions'
import type { TableControls } from '@/components/table/types'
import { currentTablePage, useRemoteTable } from '@/components/table/remote-table'
import { TableScroll } from '@/components/table-scroll'
import { Badge } from '@/components/ui/badge'
import { Checkbox } from '@/components/ui/checkbox'
import { Button } from '@/components/ui/button'
import { useDialogReturnFocus } from '@/components/ui/dialog'
import { Table, TableCell, TableHeader, TableRow } from '@/components/ui/table'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useI18n } from '@/i18n/provider'
import { useRowSelection, type RowSelection } from '@/lib/row-selection'
import { downloadCsv, generateCsv } from '@/lib/csv-export'
import { tableSearch, tableSelectionScope } from '@/lib/search-params'
import { pageSize } from '@/lib/pagination'
import { formatBytes } from '@/lib/format'
import { useMailboxLinks, useMailboxReturn } from '@/lib/mailbox-return'
import { useState } from 'react'

export const Route = createFileRoute('/_app/mailboxes/')({
  validateSearch: tableSearch,
  component: MailboxesPage,
})

function AliasesCell({ account }: { account: AccountSummary }) {
  const { t } = useI18n()
  if (account.aliases.length === 0) {
    return <span className="text-muted-foreground">{t('mailboxes.noAliases')}</span>
  }
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span className="cursor-default tabular-nums">{account.aliases.length}</span>
      </TooltipTrigger>
      <TooltipContent>
        <ul className="flex flex-col gap-0.5">
          {account.aliases.map((alias) => (
            <li key={alias}>{alias}</li>
          ))}
        </ul>
      </TooltipContent>
    </Tooltip>
  )
}

interface MailboxesTableProps {
  userId: number | undefined
  controls: TableControls<AccountSummary>
  data: PageAccountSummary | undefined
  query: ReturnType<typeof useAccounts>
  page: number
  onPage: (page: number) => void
  perPage: number
  onPerPage: (size: number) => void
  selection: RowSelection & { selectedRows: AccountSummary[] }
  canManage: boolean
  canManageMail: boolean
  bulk: ReturnType<typeof useBulkAccountMutation>
  deleteSelected: DeleteSelectedState
  addToList: ReturnType<typeof useAddAccountsToList>
  listOptions: ListOption[]
  listsLoading: boolean
  listsFailed: boolean
}

function MailboxesTable({
  userId,
  controls,
  data,
  query,
  page,
  onPage,
  perPage,
  onPerPage,
  selection,
  canManage,
  canManageMail,
  bulk,
  deleteSelected,
  addToList,
  listOptions,
  listsLoading,
  listsFailed,
}: MailboxesTableProps) {
  const { t } = useI18n()
  const [addResult, setAddResult] = useState<AddAccountsToListResult | null>(null)
  const [cleanupTarget, setCleanupTarget] = useState<AccountSummary | null>(null)
  const returnFocus = useDialogReturnFocus()

  const { settings, visible } = useMailboxColumns(controls.columns, userId)
  const fields = visible.slice(1)
  const tableWidth = visible.reduce(
    (sum, column) => sum + column.width,
    48 + (canManageMail ? 192 : 0),
  )
  const items = data?.items ?? []
  const mailboxLink = useMailboxLinks(Route.useSearch())
  const pending = bulk.isPending || addToList.isPending || deleteSelected.pending
  const exportSelected = () =>
    downloadCsv(
      generateCsv(selection.selectedRows, [
        { id: 'email', header: t('mailboxes.address') },
        { id: 'description', header: t('mailboxes.description') },
        { id: 'used_bytes', header: t('mailboxes.usage') },
        { id: 'quota_bytes', header: t('mailboxes.quota') },
        { id: 'aliases', header: t('mailboxes.aliases') },
        { id: 'domain', header: t('mailboxes.domain') },
        { id: 'locked', header: t('mailboxes.locked') },
      ]),
      'mailboxes',
    )

  const selectedTargets = selection.selectedRows.map((account) => ({
    id: account.id,
    email: account.email,
  }))

  function addSelectedToList(listId: string) {
    const targets = [...selectedTargets]
    if (targets.length === 0) return
    setAddResult(null)
    addToList.mutate(
      { listId, addresses: targets.map((target) => target.email) },
      { onSuccess: (result) => setAddResult(result) },
    )
  }

  return (
    <>
      <TableToolbar controls={controls} actions={settings} />
      {canManage ? (
        <MailboxBulkActions
          targets={selectedTargets}
          pending={pending}
          result={bulk.data ?? null}
          error={bulk.error}
          onSubmit={(request) => bulk.mutate(request)}
          onClearResult={() => bulk.reset()}
          onClearSelection={selection.clear}
          onExportCsv={exportSelected}
          addToList={{
            lists: listOptions,
            listsLoading,
            listsFailed,
            pending: addToList.isPending,
            result: addResult,
            error: addToList.error,
            onAdd: addSelectedToList,
            onClearResult: () => {
              setAddResult(null)
              addToList.reset()
            },
          }}
          deleteSelected={deleteSelected}
        />
      ) : (
        <TableBulkActions
          targets={selectedTargets.map((target) => ({ id: target.id, label: target.email }))}
          actions={[]}
          pending={false}
          result={null}
          error={null}
          onClearResult={() => {}}
          onClearSelection={selection.clear}
          onExportCsv={exportSelected}
          exportLabel={t('common.exportCsv')}
          scopeHint={t('common.selectionScopeHint')}
        />
      )}

      {query.isPending || query.isPlaceholderData ? (
        <div className="lg:hidden">
          <LoadingState rows={4} />
        </div>
      ) : query.isError ? (
        <div className="lg:hidden">
          <ErrorState error={query.error} onRetry={() => void query.refetch()} />
        </div>
      ) : items.length ? (
        <MobileList>
          {items.map((account, index) => (
            <li key={account.id} className="flex items-start gap-2 p-3">
              <Checkbox
                checked={selection.ids.has(account.id)}
                disabled={pending}
                onCheckedChange={() => selection.toggle(account.id)}
                aria-label={t('common.selectRow', { label: account.email })}
                className="mt-1"
              />
              <div className="min-w-0 flex-1">
                <div className="flex min-w-0 items-center gap-2">
                  <Link
                    to="/mailboxes/$id"
                    params={{ id: account.id }}
                    {...mailboxLink(account.id, index)}
                    title={account.email}
                    className="min-w-0 truncate font-medium text-primary underline-offset-4 hover:underline"
                  >
                    {account.email}
                  </Link>
                  {account.kind === 'Group' ? (
                    <Badge variant="secondary" className="shrink-0">
                      {t('mailboxes.kinds.Group')}
                    </Badge>
                  ) : null}
                </div>
                {fields.map((column) => (
                  <div
                    key={column.id}
                    className="mt-1 text-xs text-muted-foreground [overflow-wrap:anywhere]"
                  >
                    {column.id !== 'used_bytes' ? `${column.header}: ` : null}
                    {column.id === 'aliases' ? account.aliases.length : column.cell?.(account)}
                  </div>
                ))}
              </div>
              {canManageMail ? (
                <Button
                  variant="outline"
                  size="icon-sm"
                  className="shrink-0"
                  aria-label={`${t('cleanup.title')}: ${account.email}`}
                  onClick={(event) => {
                    returnFocus.capture(event.currentTarget)
                    setCleanupTarget(account)
                  }}
                >
                  <Eraser className="size-4" aria-hidden />
                </Button>
              ) : null}
            </li>
          ))}
        </MobileList>
      ) : (
        <MobileListEmpty message={t('mailboxes.empty')} />
      )}

      <TableScroll
        label={t('mailboxes.tableRegion')}
        className="scroll-pt-20 scroll-pl-[384px] max-lg:hidden"
      >
        <Table
          style={{ width: tableWidth }}
          className="table-fixed [&_th_button]:min-h-11 [&_th_button]:min-w-11 [&_th_button]:whitespace-normal [&_th_button]:[overflow-wrap:anywhere] [&_tr>:first-child:not([colspan])]:sticky [&_tr>:first-child:not([colspan])]:left-0 [&_tr>:first-child:not([colspan])]:z-1 [&_tr>:first-child:not([colspan])]:bg-background"
        >
          <colgroup>
            <col style={{ width: 48 }} />
            {visible.map(({ id, width }) => (
              <col key={id} style={{ width }} />
            ))}
            {canManageMail ? <col style={{ width: 192 }} /> : null}
          </colgroup>
          <TableHeader className="sticky top-0 z-10 bg-background [&_th]:bg-background">
            <TableRow>
              <TableSelectionHead selection={selection} disabled={pending} empty={!items.length} />
              {visible.map((column) => (
                <TableColumnHead key={column.id} column={column} controls={controls} />
              ))}
              {canManageMail ? (
                <th className="px-2 text-left text-sm">{t('common.actions')}</th>
              ) : null}
            </TableRow>
          </TableHeader>
          <RemoteTableBody
            query={query}
            columns={visible.length + 1 + Number(canManageMail)}
            empty={!items.length}
            emptyMessage={t('mailboxes.empty')}
          >
            {items.map((account, index) => (
              <TableRow key={account.id}>
                <TableSelectionCell
                  selection={selection}
                  id={account.id}
                  label={account.email}
                  disabled={pending}
                />
                <TableCell className="sticky left-[48px] z-1 border-r bg-background font-medium">
                  <div className="flex min-w-0 items-center gap-2">
                    <Link
                      to="/mailboxes/$id"
                      params={{ id: account.id }}
                      {...mailboxLink(account.id, index)}
                      title={account.email}
                      className="min-w-0 truncate text-primary underline-offset-4 hover:underline"
                    >
                      {account.email}
                    </Link>
                    {account.kind === 'Group' ? (
                      <Badge variant="secondary" className="shrink-0">
                        {t('mailboxes.kinds.Group')}
                      </Badge>
                    ) : null}
                  </div>
                </TableCell>
                {fields.map((column) => (
                  <TableCell key={column.id} className="whitespace-normal [overflow-wrap:anywhere]">
                    {column.cell?.(account)}
                  </TableCell>
                ))}
                {canManageMail ? (
                  <TableCell>
                    <Button
                      variant="outline"
                      size="icon-sm"
                      className="xl:hidden"
                      aria-label={`${t('cleanup.title')}: ${account.email}`}
                      onClick={(event) => {
                        returnFocus.capture(event.currentTarget)
                        setCleanupTarget(account)
                      }}
                    >
                      <Eraser className="size-4" aria-hidden />
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      className="hidden xl:inline-flex"
                      aria-label={`${t('cleanup.title')}: ${account.email}`}
                      onClick={(event) => {
                        returnFocus.capture(event.currentTarget)
                        setCleanupTarget(account)
                      }}
                    >
                      {t('cleanup.title')}
                    </Button>
                  </TableCell>
                ) : null}
              </TableRow>
            ))}
          </RemoteTableBody>
        </Table>
      </TableScroll>
      {canManageMail && cleanupTarget ? (
        <MailboxCleanupDialog
          accountId={cleanupTarget.id}
          email={cleanupTarget.email}
          open
          onClose={() => {
            returnFocus.close()
            setCleanupTarget(null)
          }}
          onCloseAutoFocus={returnFocus.onCloseAutoFocus}
        />
      ) : null}
      {data ? (
        <Pagination
          page={page}
          perPage={perPage}
          onPerPage={onPerPage}
          disabled={pending}
          total={data.total}
          onPage={(next) => {
            if (!bulk.isPending) onPage(next)
          }}
        />
      ) : null}
    </>
  )
}

function MailboxesPage() {
  const { t } = useI18n()
  const search = Route.useSearch()
  const navigate = Route.useNavigate()
  const me = useQuery(meQuery)
  const bulk = useBulkAccountMutation()
  const bulkDelete = useBulkAccountDeleteMutation()
  const addToList = useAddAccountsToList()
  const deleteSelected: DeleteSelectedState = {
    pending: bulkDelete.isPending,
    result: bulkDelete.data ?? null,
    error: bulkDelete.error,
    onDelete: (targets) => bulkDelete.mutate(targets),
    onClearResult: () => bulkDelete.reset(),
  }
  const lists = useLists({ page: 0, per_page: 500 })
  const [createOpen, setCreateOpen] = useState(false)
  const returnFocus = useDialogReturnFocus()

  const listOptions: ListOption[] = (lists.data?.items ?? []).map((list) => ({
    id: list.id,
    email: list.email,
  }))

  const page = search.page ?? 0
  const perPage = pageSize(search.per_page)
  const accounts = useAccounts({ ...search, page, per_page: perPage })
  const data = currentTablePage(accounts)
  const listRoot = useMailboxReturn(
    search,
    accounts.isFetchedAfterMount && accounts.fetchStatus === 'idle' ? data?.total : undefined,
  )
  const selection = useRowSelection(
    tableSelectionScope(search),
    data?.items ?? [],
    (account) => account.id,
  )
  const controls = useRemoteTable<AccountSummary>(
    'accounts',
    [
      {
        id: 'email',
        header: t('mailboxes.address'),
        className: 'sticky left-[48px] z-1 border-r bg-background',
      },
      {
        id: 'description',
        header: t('mailboxes.description'),
        cell: (account) => account.description || <span className="text-muted-foreground">—</span>,
      },
      {
        id: 'used_bytes',
        header: t('mailboxes.usage'),
        dataType: 'number',
        filterLabel: (value) => formatBytes(Number(value)),
        cell: (account) => <QuotaBar used={account.used_bytes} quota={account.quota_bytes} />,
      },
      {
        id: 'aliases',
        header: t('mailboxes.aliases'),
        cell: (account) => <AliasesCell account={account} />,
      },
      {
        id: 'domain',
        header: t('mailboxes.domain'),
        cell: (account) => account.domain,
        toolbarFilter: true,
      },
      {
        id: 'locked',
        header: t('mailboxes.locked'),
        dataType: 'boolean',
        cell: (account) => t(account.locked ? 'common.yes' : 'common.no'),
      },
    ],
    search,
    (next) => void navigate({ search: next }),
  )
  return (
    <div
      ref={listRoot}
      className="flex h-full min-h-0 flex-col gap-4 overflow-y-auto [&>ul]:min-h-32 [&>ul]:overflow-y-auto [&_:is(h1,[data-mailbox-id]):focus]:outline-2 [&_:is(h1,[data-mailbox-id]):focus]:-outline-offset-2 [&_:is(h1,[data-mailbox-id]):focus]:outline-foreground"
    >
      <PageHeader
        title={t('mailboxes.title')}
        actions={
          me.data?.can_manage ? (
            <Button
              size="sm"
              onClick={(event) => {
                returnFocus.capture(event.currentTarget)
                setCreateOpen(true)
              }}
            >
              <Plus className="size-4" aria-hidden />
              {t('mailboxes.new')}
            </Button>
          ) : null
        }
      />

      <MailboxesTable
        key={me.data?.user_id ?? 'default'}
        userId={me.data?.user_id}
        controls={controls}
        data={data}
        query={accounts}
        page={page}
        perPage={perPage}
        selection={selection}
        onPerPage={(size) =>
          void navigate({ search: (prev) => ({ ...prev, page: undefined, per_page: size }) })
        }
        canManage={me.data?.can_manage ?? false}
        canManageMail={me.data?.can_manage_mail ?? false}
        bulk={bulk}
        deleteSelected={deleteSelected}
        addToList={addToList}
        listOptions={listOptions}
        listsLoading={lists.isLoading}
        listsFailed={lists.isError}
        onPage={(next) =>
          void navigate({ search: (prev) => ({ ...prev, page: next || undefined }) })
        }
      />

      {createOpen ? (
        <MailboxCreateDialog
          onClose={() => {
            returnFocus.close()
            setCreateOpen(false)
          }}
          onCloseAutoFocus={returnFocus.onCloseAutoFocus}
        />
      ) : null}
    </div>
  )
}
