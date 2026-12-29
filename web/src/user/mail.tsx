import {
  useCallback,
  useLayoutEffect,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ComponentProps,
  type KeyboardEvent,
} from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Archive,
  ArrowLeft,
  ChevronDown,
  ChevronRight,
  Copy,
  Download,
  Ellipsis,
  FolderInput,
  Forward,
  Mail,
  MailOpen,
  MessageSquare,
  Plus,
  Reply,
  ReplyAll,
  ShieldAlert,
  Star,
  Trash2,
  X,
} from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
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
import { EmptyState, ErrorState, LoadingState } from '@/components/data-state'
import { SearchInput } from '@/components/search-input'
import { Pagination } from '@/components/pagination'
import { useI18n } from '@/i18n/provider'
import { formatAddressList, formatBytes, formatDateTime } from '@/lib/format'
import { buildMailSrcDoc } from '@/lib/mail-html'
import { Compose as MailComposer } from './compose'
import {
  bulkChangeMessages,
  changeMessage,
  createFolder,
  deleteFolder,
  forwardMessage,
  getDraft,
  getMessage,
  getThread,
  listFolders,
  listIdentities,
  listMessages,
  partUrl,
  rawUrl,
  renameFolder,
  replyMessage,
} from './mail-api'
import type { BulkMessageChange, Compose, Folder, MessageChange, PersonalMessage } from './mail-api'
import {
  buildFolderForest,
  folderPathLabel,
  localizedFolders,
  sortFoldersByRole,
} from './mail-folder-tree'
import { selectableFolder, type FolderForest, type FolderNode } from './mail-folder-tree'
import { MailFolderPicker } from './mail-folder-picker'
import { useUserPreferences } from './preferences-api'
import { CalendarInvitationImport } from './calendar-invitation-import'
import { useMailHistory } from './mail-history'
import { MailLayout } from './mail-layout'

function MailAction({
  label,
  children,
  ...props
}: ComponentProps<typeof Button> & { label: string }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button variant="ghost" size="icon-sm" aria-label={label} {...props}>
          {children}
        </Button>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  )
}

function MailBody({
  message,
  remote,
  fullHeight = false,
}: {
  message: PersonalMessage
  remote: boolean
  fullHeight?: boolean
}) {
  const { t } = useI18n()
  const policy = `default-src 'none'; img-src 'self' ${remote ? 'https:' : ''}; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'`
  return (
    <article className={`flex min-w-0 flex-col gap-3${fullHeight ? ' min-h-0 flex-1' : ''}`}>
      <header className="flex shrink-0 flex-col gap-1.5">
        <h2 className="break-words text-lg font-semibold leading-snug">
          {message.subject ?? t('mail.noSubject')}
        </h2>
        <dl className="flex flex-wrap items-baseline gap-x-4 gap-y-1 text-sm">
          <div className="flex min-w-0 items-baseline gap-1.5">
            <dt className="shrink-0 text-muted-foreground">{t('mail.from')}</dt>
            <dd className="min-w-0 break-words">{formatAddressList(message.from)}</dd>
          </div>
          <div className="flex min-w-0 items-baseline gap-1.5">
            <dt className="shrink-0 text-muted-foreground">{t('mail.to')}</dt>
            <dd className="min-w-0 break-words">{formatAddressList(message.to)}</dd>
          </div>
          {message.cc.length ? (
            <div className="flex min-w-0 items-baseline gap-1.5">
              <dt className="shrink-0 text-muted-foreground">{t('mail.cc')}</dt>
              <dd className="min-w-0 break-words">{formatAddressList(message.cc)}</dd>
            </div>
          ) : null}
          <div className="flex min-w-0 items-baseline gap-1.5 lg:ml-auto">
            <dt className="shrink-0 text-muted-foreground">{t('mail.received')}</dt>
            <dd className="whitespace-nowrap">{formatDateTime(message.received_at)}</dd>
          </div>
        </dl>
      </header>
      {message.html_body ? (
        <iframe
          title={t('mail.htmlBody')}
          sandbox="allow-same-origin allow-popups"
          referrerPolicy="no-referrer"
          className={
            fullHeight
              ? 'min-h-[60dvh] w-full flex-1 rounded-md border bg-white lg:min-h-80'
              : 'min-h-[28rem] w-full rounded-md border bg-white'
          }
          srcDoc={buildMailSrcDoc(message.html_body, policy)}
        />
      ) : (
        <pre
          className={
            fullHeight
              ? 'min-h-0 flex-1 overflow-y-auto whitespace-pre-wrap break-words font-sans text-sm'
              : 'whitespace-pre-wrap break-words font-sans text-sm'
          }
        >
          {message.text_body ?? t('mail.noBody')}
        </pre>
      )}
      {message.attachments.length ? (
        <section className="flex shrink-0 flex-col gap-2">
          <h3 className="text-sm font-medium">{t('mail.attachments')}</h3>
          <ul className="flex flex-col gap-2">
            {message.attachments.map((part) => (
              <li key={part.blob_id} className="flex flex-wrap items-center gap-2">
                <a
                  className="break-words text-sm text-primary underline underline-offset-4"
                  href={partUrl(message.id, part.blob_id)}
                  download
                >
                  {part.name ?? t('mail.attachment')} ({formatBytes(part.size)})
                </a>
                {part.type === 'text/calendar' ? (
                  <CalendarInvitationImport
                    key={`${message.id}:${part.blob_id}`}
                    messageId={message.id}
                    blobId={part.blob_id}
                    name={part.name ?? t('mail.attachment')}
                  />
                ) : null}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      <a
        className="shrink-0 self-start text-sm text-primary underline underline-offset-4"
        href={rawUrl(message.id)}
        download
      >
        <Download aria-hidden className="mr-1 inline size-3.5" />
        {t('personalMail.downloadMessage')}
      </a>
    </article>
  )
}

function FolderDialog({
  folder,
  forest,
  defaultParentId,
  onClose,
  onSaved,
  onRestoreFocus,
}: {
  folder: Folder | null
  forest: FolderForest
  defaultParentId: string | null
  onClose: () => void
  onSaved: () => void
  onRestoreFocus: () => void
}) {
  const { t, formatError } = useI18n()
  const [name, setName] = useState(folder?.name ?? '')
  const [parentId, setParentId] = useState(defaultParentId)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [unknown, setUnknown] = useState(false)
  const invalidParent = !folder && parentId !== null && !selectableFolder(forest, parentId)
  const canSave = !busy && !unknown && !!name.trim() && !invalidParent
  async function submit() {
    if (!canSave) return
    setBusy(true)
    try {
      const body = folder
        ? { name, parent_id: folder.parent_id ?? null }
        : { name, parent_id: parentId }
      if (folder) await renameFolder(folder.id, body)
      else {
        await createFolder(body)
        toast.success(t('personalMail.folderCreated', { name }))
      }
      onSaved()
      onClose()
    } catch (cause) {
      setError(formatError(cause))
      setUnknown(true)
    } finally {
      setBusy(false)
    }
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) onClose()
      }}
    >
      <DialogContent
        className="flex max-h-[95dvh] min-w-0 flex-col overflow-y-auto"
        onCloseAutoFocus={(event) => {
          event.preventDefault()
          onRestoreFocus()
        }}
      >
        <DialogHeader>
          <DialogTitle>
            {t(folder ? 'personalMail.renameFolder' : 'personalMail.createFolder')}
          </DialogTitle>
          <DialogDescription>{t('personalMail.folderDescription')}</DialogDescription>
        </DialogHeader>
        <form
          className="flex min-h-0 min-w-0 flex-col gap-4"
          onSubmit={(event) => {
            event.preventDefault()
            void submit()
          }}
        >
          <div className="flex flex-col gap-2">
            <Label htmlFor="mail-folder-name">{t('personalMail.folderName')}</Label>
            <Input
              id="mail-folder-name"
              autoFocus
              value={name}
              maxLength={256}
              disabled={busy || unknown}
              onChange={(event) => setName(event.target.value)}
            />
          </div>
          {!folder ? (
            <MailFolderPicker
              forest={forest}
              value={parentId}
              onChange={setParentId}
              allowRoot
              disabled={busy || unknown}
            />
          ) : null}
          {error ? <p role="alert">{error}</p> : null}
          <DialogFooter className="shrink-0">
            <Button
              type="button"
              variant="outline"
              className="min-h-11"
              disabled={busy}
              onClick={onClose}
            >
              {t('common.close')}
            </Button>
            <Button className="min-h-11" disabled={!canSave}>
              {t('common.save')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

function FolderBranch({
  node,
  selectedId,
  collapsedIds,
  onToggle,
  onSelect,
  focusId,
  onFocus,
}: {
  node: FolderNode
  selectedId: string | undefined
  collapsedIds: ReadonlySet<string>
  onToggle: (id: string) => void
  onSelect: (id: string) => void
  focusId: string | undefined
  onFocus: (id: string) => void
}) {
  const { t } = useI18n()
  const collapsed = collapsedIds.has(node.folder.id)
  const selected = node.folder.id === selectedId
  return (
    <li role="none">
      <div className="flex min-w-0 items-center gap-1">
        {node.children.length > 0 ? (
          <button
            type="button"
            tabIndex={-1}
            aria-hidden="true"
            aria-expanded={!collapsed}
            aria-label={t(collapsed ? 'personalMail.expandFolder' : 'personalMail.collapseFolder')}
            className="flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-accent-foreground"
            onClick={() => onToggle(node.folder.id)}
          >
            {collapsed ? (
              <ChevronRight aria-hidden className="size-4" />
            ) : (
              <ChevronDown aria-hidden className="size-4" />
            )}
          </button>
        ) : (
          <span aria-hidden className="size-7 shrink-0" />
        )}
        <Button
          variant={selected ? 'secondary' : 'ghost'}
          className="min-w-0 flex-1 justify-between"
          role="treeitem"
          data-folder-id={node.folder.id}
          aria-level={node.depth + 1}
          aria-selected={selected}
          aria-expanded={node.children.length ? !collapsed : undefined}
          aria-owns={
            node.children.length && !collapsed
              ? `folder-group-${encodeURIComponent(node.folder.id)}`
              : undefined
          }
          tabIndex={focusId === node.folder.id ? 0 : -1}
          onFocus={() => onFocus(node.folder.id)}
          aria-current={selected ? 'page' : undefined}
          onClick={() => onSelect(node.folder.id)}
        >
          <span className="min-w-0 truncate">{node.folder.name}</span>
          <span className="shrink-0 text-xs tabular-nums">{node.folder.unread}</span>
        </Button>
      </div>
      {node.children.length > 0 && !collapsed ? (
        <ul
          id={`folder-group-${encodeURIComponent(node.folder.id)}`}
          role="group"
          className="ml-3 flex min-w-0 flex-col gap-1 border-l pl-1"
        >
          {node.children.map((child) => (
            <FolderBranch
              key={child.folder.id}
              node={child}
              selectedId={selectedId}
              collapsedIds={collapsedIds}
              onToggle={onToggle}
              onSelect={onSelect}
              focusId={focusId}
              onFocus={onFocus}
            />
          ))}
        </ul>
      ) : null}
    </li>
  )
}

export function MailPage({ owner }: { owner: string }) {
  const { t, formatError } = useI18n()
  const preferences = useUserPreferences()
  const perPage = preferences.messages_per_page
  const defaultFolder = preferences.default_folder ?? null
  const [appliedDefaults, setAppliedDefaults] = useState({ perPage, defaultFolder })
  const client = useQueryClient()
  const folders = useQuery({
    queryKey: ['mail-user', 'mail', 'folders', owner],
    queryFn: listFolders,
  })
  const identities = useQuery({
    queryKey: ['mail-user', 'mail', 'identities', owner],
    queryFn: listIdentities,
  })
  const navigation = useMailHistory(owner, perPage)
  const { place } = navigation
  const { folder: chosenFolder, search, page, selected, position } = place
  const [folderSearch, setFolderSearch] = useState('')
  const [focusedFolder, setFocusedFolder] = useState<string | undefined>()
  const folderTree = useRef<HTMLUListElement>(null)
  const [remoteFor, setRemoteFor] = useState<string | null>(null)
  const reader = useRef<HTMLElement>(null)
  const messageList = useRef<HTMLElement>(null)
  const rows = useRef<HTMLUListElement>(null)
  const messageButtons = useRef(new Map<string, HTMLButtonElement>())
  const restored = useRef<typeof place | null>(null)
  const [previousPlace, setPreviousPlace] = useState(place)
  const activeMessage = useRef(selected)
  useLayoutEffect(() => {
    activeMessage.current = selected
  }, [selected])
  const [showThread, setShowThread] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [composer, setComposer] = useState<{ initial: Compose; draftId?: string } | null>(null)
  const [editingFolder, setEditingFolder] = useState<Folder | null | undefined>(undefined)
  const [confirm, setConfirm] = useState<'message' | 'bulk-delete' | 'folder' | null>(null)
  const [destination, setDestination] = useState('')
  const [filing, setFiling] = useState<{
    scope: 'single' | 'bulk'
    action: 'move' | 'copy'
  } | null>(null)
  const moreActions = useRef<HTMLButtonElement>(null)
  const filingTrigger = useRef<HTMLButtonElement | null>(null)

  function openFiling(action: 'move' | 'copy', bulkTrigger?: HTMLButtonElement) {
    filingTrigger.current = bulkTrigger ?? moreActions.current
    setDestination('')
    setError(null)
    setFiling({ scope: bulkTrigger ? 'bulk' : 'single', action })
  }

  const [collapsedFolders, setCollapsedFolders] = useState<ReadonlySet<string>>(new Set())
  const [checkedIds, setCheckedIds] = useState<ReadonlySet<string>>(() => new Set())
  const [selectAllMatching, setSelectAllMatching] = useState(false)
  const [anchorId, setAnchorId] = useState<string | null>(null)

  function clearBulkSelection() {
    setCheckedIds(new Set())
    setSelectAllMatching(false)
    setAnchorId(null)
  }

  const fallback = (
    folders.data?.find((folder) => folder.id === defaultFolder) ??
    folders.data?.find((folder) => folder.role === 'inbox') ??
    folders.data?.[0]
  )?.id
  const folderId = chosenFolder ?? fallback
  const knownFolder = folders.data?.some((item) => item.id === folderId)
  if (appliedDefaults.perPage !== perPage || appliedDefaults.defaultFolder !== defaultFolder) {
    setAppliedDefaults({ perPage, defaultFolder })
    navigation.list(appliedDefaults.defaultFolder === defaultFolder ? chosenFolder : null, search)
    clearBulkSelection()
  } else if (chosenFolder && folders.isSuccess && !folders.isFetching && !knownFolder) {
    navigation.setPlace({
      ...place,
      folder: null,
      selected: null,
      fromList: false,
      page: 0,
      search: '',
      missing: true,
      position: { id: null, index: 0, top: 0 },
    })
    clearBulkSelection()
  }
  if (previousPlace !== place) {
    setPreviousPlace(place)
    if ((previousPlace.folder ?? fallback) !== folderId || previousPlace.search !== search) {
      clearBulkSelection()
    }
    setShowThread(false)
    setRemoteFor(null)
    setFiling(null)
    setConfirm(null)
    setDestination('')
    setError(null)
  }
  // Folder navigation stays available while a deletion is pending; only a completed
  // removal of the folder that is still active may clear the reader state.
  const activeFolder = useRef(folderId)
  useEffect(() => {
    activeFolder.current = folderId
  }, [folderId])
  const folder = folders.data?.find((folder) => folder.id === folderId)
  const forest = useMemo(
    () => buildFolderForest(localizedFolders(sortFoldersByRole(folders.data ?? []), t)),
    [folders.data, t],
  )
  const matchingForest = useMemo(() => {
    const term = folderSearch.trim().toLocaleLowerCase()
    if (!term) return forest
    const included = new Set<string>()
    for (const node of forest.nodes) {
      if (folderPathLabel(node).toLocaleLowerCase().includes(term)) {
        included.add(node.folder.id)
        for (const ancestor of node.ancestors) included.add(ancestor)
      }
    }
    return buildFolderForest(
      forest.nodes.filter((node) => included.has(node.folder.id)).map((node) => node.folder),
    )
  }, [forest, folderSearch])
  const collapsedIds = collapsedFolders
  const visibleFolders = matchingForest.nodes.filter(
    (node) => folderSearch.trim() || !node.ancestors.some((id) => collapsedIds.has(id)),
  )
  const treeFocusId = visibleFolders.some((node) => node.folder.id === focusedFolder)
    ? focusedFolder
    : (visibleFolders.find((node) => node.folder.id === folderId)?.folder.id ??
      visibleFolders[0]?.folder.id)
  const messages = useQuery({
    queryKey: ['mail-user', 'mail', 'messages', owner, folderId, search, page, perPage],
    queryFn: () =>
      listMessages({ folder: folderId, q: search || undefined, page, per_page: perPage }),
    enabled: !!knownFolder,
  })
  const pageItems = useMemo(() => messages.data?.items ?? [], [messages.data?.items])
  const pageIds = useMemo(() => pageItems.map((item) => item.id), [pageItems])
  const totalMessages = messages.data?.total ?? 0
  const selectedOnPage = pageIds.filter((id) => checkedIds.has(id))
  const allOnPage = pageIds.length > 0 && selectedOnPage.length === pageIds.length
  const someOnPage = !allOnPage && selectedOnPage.length > 0
  const bulkSelectedCount = selectAllMatching ? totalMessages : checkedIds.size
  const message = useQuery({
    queryKey: ['mail-user', 'mail', 'message', owner, selected, remoteFor === selected],
    queryFn: () => getMessage(selected!, remoteFor === selected),
    enabled: selected !== null && (!chosenFolder || !folders.isSuccess || !!knownFolder),
  })
  const thread = useQuery({
    queryKey: ['mail-user', 'mail', 'thread', owner, message.data?.thread_id],
    queryFn: () => getThread(message.data!.thread_id),
    enabled: showThread && !!message.data?.thread_id,
  })
  const lastPage = Math.max(0, Math.ceil(totalMessages / perPage) - 1)
  const settled = messages.isSuccess && !messages.isFetching
  const unavailable =
    message.isError &&
    'status' in message.error &&
    (message.error.status === 404 || message.error.status === 410)
  if (selected && unavailable && !message.isFetching) {
    navigation.dismiss(selected, true)
  } else if (settled && page > lastPage) {
    navigation.setPlace({ ...place, page: lastPage })
  }
  const rowMissing = !!position?.id && settled && !pageIds.includes(position.id)
  const refresh = useCallback(() => {
    void client.invalidateQueries({
      queryKey: ['mail-user', 'mail'],
      predicate: (query) => query.queryKey[2] !== 'identities',
    })
  }, [client])

  useLayoutEffect(() => {
    if (selected) {
      reader.current?.focus()
      return
    }
    if (!position || restored.current === place) return
    if (folderId && (!settled || page > lastPage)) return
    if (!folderId && !folders.isSuccess) return
    restored.current = place
    if (rows.current) rows.current.scrollTop = position.top
    const neighbor = pageIds[Math.min(position.index, pageIds.length - 1)]
    const id = position.id && (pageIds.includes(position.id) ? position.id : neighbor)
    const button = id ? messageButtons.current.get(id) : null
    const target = button?.isConnected && !button.disabled ? button : messageList.current
    target?.focus({ preventScroll: true })
    target?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [selected, position, place, folderId, folders.isSuccess, settled, page, lastPage, pageIds])

  function selectFolder(id: string) {
    navigation.list(id, search)
    setShowThread(false)
    setRemoteFor(null)
    setDestination('')
    setError(null)
    clearBulkSelection()
  }
  function toggleFolder(id: string) {
    setCollapsedFolders((current) => {
      const next = new Set(current)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }
  function focusFolder(id: string | undefined) {
    if (!id) return
    const item = [
      ...(folderTree.current?.querySelectorAll<HTMLElement>('[role="treeitem"]') ?? []),
    ].find((element) => element.dataset.folderId === id)
    item?.focus()
  }
  function handleTreeKey(event: KeyboardEvent<HTMLUListElement>) {
    const target = event.target as HTMLElement
    const id = target.dataset.folderId
    const index = visibleFolders.findIndex((node) => node.folder.id === id)
    const node = visibleFolders[index]
    if (!node) return
    let next: string | undefined
    switch (event.key) {
      case 'ArrowDown':
        next = visibleFolders[index + 1]?.folder.id
        break
      case 'ArrowUp':
        next = visibleFolders[index - 1]?.folder.id
        break
      case 'Home':
        next = visibleFolders[0]?.folder.id
        break
      case 'End':
        next = visibleFolders.at(-1)?.folder.id
        break
      case 'ArrowRight':
        if (node.children.length && collapsedIds.has(id!) && !folderSearch.trim()) toggleFolder(id!)
        else
          next = visibleFolders[index + 1]?.ancestors.includes(id!)
            ? visibleFolders[index + 1]?.folder.id
            : undefined
        break
      case 'ArrowLeft':
        if (node.children.length && !collapsedIds.has(id!) && !folderSearch.trim())
          toggleFolder(id!)
        else next = node.ancestors.at(-1)
        break
      case 'Enter':
      case ' ':
        event.preventDefault()
        selectFolder(node.folder.id)
        return
      default:
        return
    }
    event.preventDefault()
    focusFolder(next)
  }
  function selectMessage(id: string) {
    navigation.open(folderId ?? null, {
      id,
      index: pageIds.indexOf(id),
      top: rows.current?.scrollTop ?? 0,
    })
    setRemoteFor(null)
    setShowThread(false)
    setError(null)
    setDestination('')
    setFiling(null)
  }

  function selectRange(targetId: string) {
    const end = pageIds.indexOf(targetId)
    const start = anchorId ? pageIds.indexOf(anchorId) : -1
    if (start >= 0 && end >= 0) {
      const [from, to] = start <= end ? [start, end] : [end, start]
      setCheckedIds((current) => {
        const next = new Set(selectAllMatching ? pageIds : current)
        for (let index = from; index <= to; index++) next.add(pageIds[index])
        return next
      })
    } else {
      setCheckedIds((current) => {
        const next = new Set(selectAllMatching ? pageIds : current)
        next.add(targetId)
        return next
      })
    }
    setSelectAllMatching(false)
    setAnchorId(targetId)
  }

  function toggleChecked(id: string, shiftKey = false) {
    if (shiftKey) {
      selectRange(id)
      return
    }
    setCheckedIds((current) => {
      const next = new Set(selectAllMatching ? pageIds : current)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
    setSelectAllMatching(false)
    setAnchorId(id)
  }

  function toggleSelectAllPage(forceChecked?: boolean) {
    const nextChecked = forceChecked ?? !allOnPage
    if (nextChecked) {
      setCheckedIds(new Set(pageIds))
      setSelectAllMatching(false)
      setAnchorId(pageIds[0] ?? null)
    } else {
      clearBulkSelection()
    }
  }

  useEffect(() => {
    function isEditableTarget(target: EventTarget | null) {
      if (!(target instanceof HTMLElement)) return false
      if (target.isContentEditable) return true
      const tag = target.tagName
      return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT'
    }

    function onKeyDown(event: globalThis.KeyboardEvent) {
      if (composer !== null || confirm !== null || filing !== null || editingFolder !== undefined) {
        return
      }
      if (
        (event.ctrlKey || event.metaKey) &&
        !event.altKey &&
        !event.shiftKey &&
        event.key.toLowerCase() === 'a'
      ) {
        if (isEditableTarget(event.target) || pageIds.length === 0) return
        event.preventDefault()
        setCheckedIds(new Set(pageIds))
        setSelectAllMatching(false)
        setAnchorId(pageIds[0] ?? null)
        return
      }
      if (event.key === 'Escape' && (checkedIds.size > 0 || selectAllMatching)) {
        if (isEditableTarget(event.target)) return
        clearBulkSelection()
      }
    }

    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [checkedIds.size, composer, confirm, editingFolder, filing, pageIds, selectAllMatching])

  async function mutate(body: MessageChange) {
    if (!selected || busy) return false
    setBusy(true)
    setError(null)
    try {
      await changeMessage(selected, body)
      refresh()
      if (['move', 'archive', 'junk', 'trash', 'delete'].includes(body.action))
        navigation.dismiss(selected)
      return true
    } catch (cause) {
      setError(formatError(cause))
      return false
    } finally {
      setBusy(false)
      setConfirm(null)
    }
  }

  async function mutateBulk(body: Pick<BulkMessageChange, 'action' | 'folder_id'>) {
    if (busy || bulkSelectedCount === 0) return false
    const removing = ['move', 'archive', 'junk', 'trash', 'delete'].includes(body.action)
    const activeRemoved =
      removing && selected !== null && (selectAllMatching || checkedIds.has(selected))
    setBusy(true)
    setError(null)
    try {
      const payload: BulkMessageChange = selectAllMatching
        ? { ...body, select_all: true, folder: folderId, q: search || undefined }
        : { ...body, ids: [...checkedIds] }
      const result = await bulkChangeMessages(payload)
      refresh()
      clearBulkSelection()
      if (activeRemoved) navigation.dismiss(selected)
      if (result.failed > 0) {
        toast.warning(
          t(result.truncated ? 'personalMail.bulkPartialTruncated' : 'personalMail.bulkPartial', {
            changed: result.changed,
            failed: result.failed,
          }),
        )
      } else {
        toast.success(
          t(result.truncated ? 'personalMail.bulkAppliedTruncated' : 'personalMail.bulkApplied', {
            changed: result.changed,
            matched: result.matched,
          }),
        )
      }
      return true
    } catch (cause) {
      const msg = formatError(cause)
      setError(msg)
      toast.error(msg)
      return false
    } finally {
      setBusy(false)
      setConfirm(null)
    }
  }

  async function startCompose(mode: 'new' | 'reply' | 'all' | 'forward' | 'draft') {
    if (busy) return
    const identity = identities.data?.[0]
    if (!identity) {
      setError(t('personalMail.noIdentity'))
      return
    }
    setBusy(true)
    setError(null)
    try {
      let initial: Compose = {
        identity_id: identity.id,
        to: [],
        cc: [],
        bcc: [],
        subject: '',
        text: '',
        html: null,
        attachments: [],
        reply_to_message: null,
      }
      if (selected && (mode === 'reply' || mode === 'all'))
        initial = await replyMessage(selected, mode === 'all')
      if (selected && mode === 'draft') initial = await getDraft(selected)
      // Forward through the native API so the raw HTML and every attachment survive;
      // the server starts the message with blank recipients and its own identity.
      if (selected && mode === 'forward') initial = await forwardMessage(selected)
      if (mode !== 'new' && activeMessage.current !== selected) return
      setComposer({ initial, draftId: mode === 'draft' ? (selected ?? undefined) : undefined })
    } catch (cause) {
      setError(formatError(cause))
    } finally {
      setBusy(false)
    }
  }

  async function removeFolder() {
    if (!folderId || busy) return
    const removing = folderId
    setBusy(true)
    try {
      await deleteFolder(removing)
      if (activeFolder.current === removing) {
        navigation.list(null, '')
        setDestination('')
        setShowThread(false)
        setRemoteFor(null)
        clearBulkSelection()
      }
      refresh()
    } catch (cause) {
      setError(formatError(cause))
    } finally {
      setBusy(false)
      setConfirm(null)
    }
  }

  const current = message.data
  return (
    <div className="flex h-full min-h-0 min-w-0 flex-col gap-4">
      <header className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-2xl font-semibold">{t('personalMail.title')}</h1>
        <Button
          disabled={busy || !identities.data?.length}
          onClick={() => void startCompose('new')}
        >
          <Plus aria-hidden className="size-4" />
          {t('personalMail.compose')}
        </Button>
      </header>
      {error && !filing && confirm === null ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}
      <MailLayout
        folders={
          <nav
            aria-label={t('mail.folders')}
            className="flex min-h-0 min-w-0 flex-col gap-2 overflow-y-auto lg:h-full"
          >
            {folders.isLoading ? (
              <LoadingState rows={4} />
            ) : folders.isError ? (
              <ErrorState error={folders.error} onRetry={() => void folders.refetch()} />
            ) : (
              <>
                <Input
                  type="search"
                  aria-label={t('personalMail.searchFolders')}
                  placeholder={t('personalMail.searchFolders')}
                  value={folderSearch}
                  onChange={(event) => setFolderSearch(event.target.value)}
                />
                <ul
                  ref={folderTree}
                  role="tree"
                  aria-label={t('mail.folders')}
                  onKeyDown={handleTreeKey}
                  className="flex min-w-0 flex-col gap-1"
                >
                  {matchingForest.roots.map((node) => (
                    <FolderBranch
                      key={node.folder.id}
                      node={node}
                      selectedId={folderId}
                      collapsedIds={folderSearch.trim() ? new Set() : collapsedIds}
                      onToggle={toggleFolder}
                      onSelect={selectFolder}
                      focusId={treeFocusId}
                      onFocus={setFocusedFolder}
                    />
                  ))}
                </ul>
              </>
            )}
            <Button variant="outline" size="sm" onClick={() => setEditingFolder(null)}>
              <Plus aria-hidden className="size-4" />
              {t('personalMail.createFolder')}
            </Button>
            {folder ? (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="ghost" size="sm" disabled={busy}>
                    <Ellipsis aria-hidden className="size-4" />
                    {t('personalMail.folderActions')}
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start">
                  <DropdownMenuItem onSelect={() => setEditingFolder(folder)}>
                    {t('personalMail.renameFolder')}
                  </DropdownMenuItem>
                  {!folder.role ? (
                    <DropdownMenuItem variant="destructive" onSelect={() => setConfirm('folder')}>
                      {t('personalMail.deleteFolder')}
                    </DropdownMenuItem>
                  ) : null}
                </DropdownMenuContent>
              </DropdownMenu>
            ) : null}
          </nav>
        }
        messages={
          <section
            ref={messageList}
            tabIndex={-1}
            aria-label={t('personalMail.messageList')}
            data-density={preferences.density}
            className={`min-w-0 flex-col gap-2 ${selected ? 'hidden lg:flex' : 'flex'} lg:h-full lg:min-h-0 lg:flex-1`}
          >
            {!selected && (place.missing || rowMissing) ? (
              <p role="status" className="text-sm">
                {t('personalMail.resultsChanged')}
              </p>
            ) : null}
            <SearchInput
              value={search}
              placeholder={t('mail.search')}
              onChange={(value) => navigation.list(folderId ?? null, value)}
            />
            {messages.data?.items.length ? (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border bg-muted/20 px-2.5 py-1.5">
                <div className="flex items-center gap-2">
                  <Checkbox
                    checked={
                      selectAllMatching || allOnPage ? true : someOnPage ? 'indeterminate' : false
                    }
                    disabled={busy || pageIds.length === 0}
                    aria-label={t('personalMail.selectAllOnPage')}
                    onCheckedChange={(checked) => toggleSelectAllPage(checked === true)}
                  />
                  {bulkSelectedCount > 0 ? (
                    <span className="text-xs font-medium text-foreground">
                      {t(
                        selectAllMatching
                          ? 'personalMail.selectedAllMatching'
                          : 'personalMail.selectedCount',
                        { count: bulkSelectedCount },
                      )}
                    </span>
                  ) : (
                    <button
                      type="button"
                      disabled={busy || pageIds.length === 0}
                      onClick={() => toggleSelectAllPage(true)}
                      className="text-xs text-muted-foreground hover:text-foreground"
                    >
                      {t('personalMail.selectAllOnPage')}
                    </button>
                  )}
                </div>
                {bulkSelectedCount > 0 ? (
                  <TooltipProvider>
                    <div className="flex flex-wrap items-center gap-0.5">
                      <MailAction
                        label={t('personalMail.markRead')}
                        disabled={busy}
                        onClick={() => void mutateBulk({ action: 'seen' })}
                      >
                        <MailOpen aria-hidden className="size-4" />
                      </MailAction>
                      <MailAction
                        label={t('personalMail.markUnread')}
                        disabled={busy}
                        onClick={() => void mutateBulk({ action: 'unseen' })}
                      >
                        <Mail aria-hidden className="size-4" />
                      </MailAction>
                      <MailAction
                        label={t('personalMail.star')}
                        disabled={busy}
                        onClick={() => void mutateBulk({ action: 'star' })}
                      >
                        <Star aria-hidden className="size-4" />
                      </MailAction>
                      <MailAction
                        label={t('personalMail.archive')}
                        disabled={busy}
                        onClick={() => void mutateBulk({ action: 'archive' })}
                      >
                        <Archive aria-hidden className="size-4" />
                      </MailAction>
                      <MailAction
                        label={t('personalMail.move')}
                        disabled={busy}
                        onClick={(event) => openFiling('move', event.currentTarget)}
                      >
                        <FolderInput aria-hidden className="size-4" />
                      </MailAction>
                      <MailAction
                        label={t('personalMail.copy')}
                        disabled={busy}
                        onClick={(event) => openFiling('copy', event.currentTarget)}
                      >
                        <Copy aria-hidden className="size-4" />
                      </MailAction>
                      <MailAction
                        label={t('personalMail.junk')}
                        disabled={busy}
                        onClick={() => void mutateBulk({ action: 'junk' })}
                      >
                        <ShieldAlert aria-hidden className="size-4" />
                      </MailAction>
                      <MailAction
                        label={t(
                          folder?.role === 'trash'
                            ? 'personalMail.deleteForever'
                            : 'personalMail.trash',
                        )}
                        disabled={busy}
                        onClick={() => {
                          if (folder?.role === 'trash') setConfirm('bulk-delete')
                          else void mutateBulk({ action: 'trash' })
                        }}
                      >
                        <Trash2 aria-hidden className="size-4" />
                      </MailAction>
                      <MailAction
                        label={t('personalMail.clearSelection')}
                        disabled={busy}
                        onClick={clearBulkSelection}
                      >
                        <X aria-hidden className="size-4" />
                      </MailAction>
                    </div>
                  </TooltipProvider>
                ) : null}
              </div>
            ) : null}
            {allOnPage && !selectAllMatching && totalMessages > pageIds.length ? (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-primary/20 bg-primary/5 px-3 py-1.5 text-xs">
                <span>{t('personalMail.pageSelectedNotice', { pageCount: pageIds.length })}</span>
                <Button
                  type="button"
                  variant="link"
                  size="sm"
                  className="h-auto p-0 text-xs"
                  onClick={() => setSelectAllMatching(true)}
                >
                  {t('personalMail.selectAllMatching', { count: totalMessages })}
                </Button>
              </div>
            ) : null}
            {selectAllMatching && totalMessages > 1000 ? (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border bg-muted/30 px-3 py-1.5 text-xs text-muted-foreground">
                <span>{t('personalMail.allSelectedLimitNotice', { total: totalMessages })}</span>
                <Button
                  type="button"
                  variant="link"
                  size="sm"
                  className="h-auto p-0 text-xs"
                  onClick={clearBulkSelection}
                >
                  {t('personalMail.clearSelection')}
                </Button>
              </div>
            ) : null}
            {messages.isLoading ? (
              <LoadingState rows={6} />
            ) : messages.isError ? (
              <ErrorState error={messages.error} onRetry={() => void messages.refetch()} />
            ) : messages.data?.items.length ? (
              <>
                <ul
                  ref={rows}
                  className="min-w-0 max-h-[65dvh] overflow-y-auto rounded-md border lg:min-h-0 lg:max-h-none lg:flex-1"
                >
                  {messages.data.items.map((item) => {
                    const isChecked = selectAllMatching || checkedIds.has(item.id)
                    return (
                      <li
                        key={item.id}
                        className={`flex items-start border-b border-l-2 transition-colors hover:bg-muted ${
                          selected === item.id || isChecked
                            ? 'border-l-primary bg-primary/10'
                            : 'border-l-transparent'
                        }`}
                      >
                        <div
                          className={`flex shrink-0 items-center ${
                            preferences.density === 'compact' ? 'px-2 py-2' : 'pt-4 pl-3'
                          }`}
                        >
                          <Checkbox
                            checked={isChecked}
                            disabled={busy}
                            aria-label={t('personalMail.selectMessage', {
                              subject: item.subject ?? t('mail.noSubject'),
                            })}
                            onClick={(event) => {
                              if (event.shiftKey) {
                                event.preventDefault()
                                selectRange(item.id)
                              }
                            }}
                            onCheckedChange={() => toggleChecked(item.id)}
                          />
                        </div>
                        <button
                          type="button"
                          ref={(node) => {
                            if (node) messageButtons.current.set(item.id, node)
                            else messageButtons.current.delete(item.id)
                          }}
                          aria-current={selected === item.id ? 'true' : undefined}
                          onClick={(event) => {
                            if (event.shiftKey) {
                              event.preventDefault()
                              selectRange(item.id)
                              return
                            }
                            if (event.ctrlKey || event.metaKey) {
                              event.preventDefault()
                              toggleChecked(item.id)
                              return
                            }
                            selectMessage(item.id)
                          }}
                          className={`flex min-w-0 flex-1 flex-col text-left text-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring ${
                            preferences.density === 'compact'
                              ? 'gap-0.5 px-2 py-1'
                              : 'gap-2 py-4 pr-4 pl-3'
                          }`}
                        >
                          <span
                            className={`flex items-center gap-2 ${item.seen ? '' : 'font-semibold'}`}
                          >
                            {item.starred ? (
                              <Star aria-hidden className="size-3 shrink-0 fill-current" />
                            ) : null}
                            <span className="truncate">{formatAddressList(item.from)}</span>
                          </span>
                          <span className="truncate">{item.subject ?? t('mail.noSubject')}</span>
                          <span className="truncate text-foreground/80">{item.preview}</span>
                          <time className="text-xs text-foreground/80">
                            {formatDateTime(item.received_at)}
                          </time>
                        </button>
                      </li>
                    )
                  })}
                </ul>
                <Pagination
                  page={page}
                  perPage={perPage}
                  total={messages.data.total}
                  onPage={(next) => {
                    navigation.list(folderId ?? null, search, next)
                  }}
                />
              </>
            ) : messages.isSuccess ? (
              <EmptyState message={t('mail.noMessages')} />
            ) : null}
          </section>
        }
        reader={
          <section
            ref={reader}
            tabIndex={-1}
            aria-label={t('personalMail.reader')}
            className={`min-w-0 flex-col gap-4 ${selected ? 'flex' : 'hidden lg:flex'} lg:h-full lg:min-h-0 lg:flex-1 lg:overflow-y-auto`}
          >
            {!selected ? (
              <EmptyState message={t('mail.selectMessage')} />
            ) : (
              <>
                <Button
                  variant="ghost"
                  className="min-h-11 min-w-11 shrink-0 self-start"
                  onClick={navigation.close}
                >
                  <ArrowLeft className="size-4" aria-hidden />
                  {t(place.fromList ? 'common.back' : 'common.close')}
                </Button>
                {message.isLoading ? (
                  <LoadingState rows={6} />
                ) : message.isError ? (
                  <ErrorState error={message.error} onRetry={() => void message.refetch()} />
                ) : current ? (
                  <>
                    <TooltipProvider>
                      <div
                        role="group"
                        className="flex shrink-0 flex-wrap items-center gap-1 rounded-md border bg-muted/30 p-1"
                        aria-label={t('personalMail.messageActions')}
                      >
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={busy}
                          aria-label={t(
                            folder?.role === 'drafts'
                              ? 'personalMail.editDraft'
                              : 'personalMail.reply',
                          )}
                          className="max-sm:size-9 max-sm:px-0"
                          onClick={() =>
                            void startCompose(folder?.role === 'drafts' ? 'draft' : 'reply')
                          }
                        >
                          <Reply aria-hidden className="size-4" />
                          <span className="max-sm:sr-only">
                            {t(
                              folder?.role === 'drafts'
                                ? 'personalMail.editDraft'
                                : 'personalMail.reply',
                            )}
                          </span>
                        </Button>
                        <MailAction
                          label={t('personalMail.all')}
                          disabled={busy}
                          onClick={() => void startCompose('all')}
                        >
                          <ReplyAll aria-hidden className="size-4" />
                        </MailAction>
                        <MailAction
                          label={t('personalMail.forward')}
                          disabled={busy}
                          onClick={() => void startCompose('forward')}
                        >
                          <Forward aria-hidden className="size-4" />
                        </MailAction>
                        <span aria-hidden className="mx-1 h-5 w-px bg-border" />
                        <MailAction
                          label={t(
                            current.seen ? 'personalMail.markUnread' : 'personalMail.markRead',
                          )}
                          disabled={busy}
                          onClick={() => void mutate({ action: current.seen ? 'unseen' : 'seen' })}
                        >
                          {current.seen ? (
                            <Mail aria-hidden className="size-4" />
                          ) : (
                            <MailOpen aria-hidden className="size-4" />
                          )}
                        </MailAction>
                        <MailAction
                          label={t(current.starred ? 'personalMail.unstar' : 'personalMail.star')}
                          aria-pressed={current.starred}
                          disabled={busy}
                          onClick={() =>
                            void mutate({ action: current.starred ? 'unstar' : 'star' })
                          }
                        >
                          <Star
                            aria-hidden
                            className={`size-4 ${current.starred ? 'fill-current' : ''}`}
                          />
                        </MailAction>
                        <MailAction
                          label={t('personalMail.archive')}
                          disabled={busy || !folders.data?.some((item) => item.role === 'archive')}
                          onClick={() => void mutate({ action: 'archive' })}
                        >
                          <Archive aria-hidden className="size-4" />
                        </MailAction>
                        <MailAction
                          label={t('personalMail.trash')}
                          disabled={busy || !folders.data?.some((item) => item.role === 'trash')}
                          onClick={() => void mutate({ action: 'trash' })}
                        >
                          <Trash2 aria-hidden className="size-4" />
                        </MailAction>
                        <DropdownMenu>
                          <DropdownMenuTrigger asChild>
                            <Button
                              ref={moreActions}
                              size="icon-sm"
                              variant="ghost"
                              disabled={busy}
                              aria-label={t('personalMail.moreActions')}
                              title={t('personalMail.moreActions')}
                            >
                              <Ellipsis aria-hidden className="size-4" />
                            </Button>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="end">
                            <DropdownMenuItem onSelect={() => openFiling('move')}>
                              <FolderInput aria-hidden />
                              {t('personalMail.move')}
                            </DropdownMenuItem>
                            <DropdownMenuItem onSelect={() => openFiling('copy')}>
                              <Copy aria-hidden />
                              {t('personalMail.copy')}
                            </DropdownMenuItem>
                            <DropdownMenuItem onSelect={() => setShowThread(!showThread)}>
                              <MessageSquare aria-hidden />
                              {t(
                                showThread ? 'personalMail.hideThread' : 'personalMail.showThread',
                              )}
                            </DropdownMenuItem>
                            <DropdownMenuSeparator />
                            <DropdownMenuItem
                              disabled={!folders.data?.some((item) => item.role === 'junk')}
                              onSelect={() => void mutate({ action: 'junk' })}
                            >
                              <ShieldAlert aria-hidden />
                              {t('personalMail.junk')}
                            </DropdownMenuItem>
                            <DropdownMenuItem
                              variant="destructive"
                              onSelect={() => setConfirm('message')}
                            >
                              <Trash2 aria-hidden />
                              {t('personalMail.deleteForever')}
                            </DropdownMenuItem>
                          </DropdownMenuContent>
                        </DropdownMenu>
                      </div>
                    </TooltipProvider>
                    {!showThread && current.html_body && remoteFor !== selected ? (
                      <div className="flex shrink-0 flex-wrap items-center gap-2 rounded-md bg-muted px-3 py-2 text-xs text-muted-foreground">
                        <span className="min-w-0 flex-1">{t('personalMail.remoteImagesHint')}</span>
                        <Button variant="outline" size="sm" onClick={() => setRemoteFor(selected)}>
                          {t('personalMail.loadRemote')}
                        </Button>
                      </div>
                    ) : null}
                    {showThread ? (
                      thread.isLoading ? (
                        <LoadingState rows={6} />
                      ) : thread.isError ? (
                        <ErrorState error={thread.error} onRetry={() => void thread.refetch()} />
                      ) : (
                        <div className="flex flex-col gap-6">
                          {thread.data?.map((item) => (
                            <MailBody key={item.id} message={item} remote={false} />
                          ))}
                        </div>
                      )
                    ) : (
                      <MailBody message={current} remote={remoteFor === selected} fullHeight />
                    )}
                  </>
                ) : null}
              </>
            )}
          </section>
        }
      />
      <Dialog
        open={filing !== null && (filing.scope === 'bulk' || selected !== null)}
        onOpenChange={(open) => {
          if (!open && !busy) setFiling(null)
        }}
      >
        <DialogContent
          className="flex max-h-[95dvh] min-w-0 flex-col overflow-y-auto"
          onCloseAutoFocus={(event) => {
            event.preventDefault()
            const trigger = filingTrigger.current
            if (trigger?.isConnected && !trigger.disabled) trigger.focus()
            else if (document.activeElement === document.body) focusFolder(treeFocusId)
          }}
        >
          <DialogHeader>
            <DialogTitle>
              {t(filing?.action === 'copy' ? 'personalMail.copy' : 'personalMail.move')}
            </DialogTitle>
            <DialogDescription>
              {filing?.scope === 'bulk'
                ? t(
                    selectAllMatching
                      ? 'personalMail.selectedAllMatching'
                      : 'personalMail.selectedCount',
                    {
                      count: bulkSelectedCount,
                    },
                  )
                : t('personalMail.chooseFolder')}
            </DialogDescription>
          </DialogHeader>
          <MailFolderPicker
            forest={forest}
            value={destination || null}
            onChange={(id) => setDestination(id ?? '')}
            disabled={busy}
          />
          {error ? (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          ) : null}
          <DialogFooter className="shrink-0">
            <Button
              variant="outline"
              className="min-h-11"
              disabled={busy}
              onClick={() => setFiling(null)}
            >
              {t('common.cancel')}
            </Button>
            <Button
              className="min-h-11"
              disabled={busy || !destination || !selectableFolder(forest, destination)}
              onClick={() => {
                const target = selectableFolder(forest, destination)
                if (!filing || !destination || !target || busy) return
                const body = { action: filing.action, folder_id: destination }
                const run = filing.scope === 'bulk' ? mutateBulk(body) : mutate(body)
                void run.then((saved) => {
                  if (!saved) return
                  if (filing.scope === 'single') {
                    const key =
                      filing.action === 'copy'
                        ? 'personalMail.messageCopied'
                        : 'personalMail.messageMoved'
                    toast.success(t(key, { path: folderPathLabel(target) }))
                  }
                  setFiling((current) => (current === filing ? null : current))
                })
              }}
            >
              {t(filing?.action === 'copy' ? 'personalMail.copy' : 'personalMail.move')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {composer ? (
        <MailComposer
          initial={composer.initial}
          draftId={composer.draftId}
          onClose={() => setComposer(null)}
          onSaved={refresh}
        />
      ) : null}
      {editingFolder !== undefined ? (
        <FolderDialog
          folder={editingFolder}
          forest={forest}
          defaultParentId={folderId ?? null}
          onClose={() => setEditingFolder(undefined)}
          onSaved={refresh}
          onRestoreFocus={() => {
            setFolderSearch('')
            const ancestors = folderId ? (forest.byId.get(folderId)?.ancestors ?? []) : []
            setCollapsedFolders(
              (current) => new Set([...current].filter((id) => !ancestors.includes(id))),
            )
            requestAnimationFrame(() => focusFolder(folderId ?? treeFocusId))
          }}
        />
      ) : null}
      <AlertDialog
        open={confirm !== null}
        onOpenChange={(open) => {
          if (!open && !busy) setConfirm(null)
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {t(
                confirm === 'folder'
                  ? 'personalMail.deleteFolder'
                  : confirm === 'bulk-delete'
                    ? 'personalMail.bulkDeleteForever'
                    : 'personalMail.deleteForever',
              )}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {confirm === 'folder'
                ? t('personalMail.deleteFolderWarning')
                : confirm === 'bulk-delete'
                  ? t('personalMail.bulkDeleteWarning', { count: bulkSelectedCount })
                  : t('personalMail.deleteWarning')}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busy}>{t('common.cancel')}</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={busy}
              onClick={(event) => {
                event.preventDefault()
                if (confirm === 'folder') void removeFolder()
                else if (confirm === 'bulk-delete') void mutateBulk({ action: 'delete' })
                else void mutate({ action: 'delete' })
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
