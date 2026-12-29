import { useLayoutEffect, useRef, type KeyboardEvent } from 'react'
import { ArrowLeft, ChevronRight } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useI18n } from '@/i18n/provider'
import { folderPathLabel, selectableFolder, type FolderForest } from './mail-folder-tree'

/** The current level is also the proposed value. Only the enclosing dialog commits it. */
export function MailFolderPicker({
  forest,
  value,
  onChange,
  allowRoot = false,
  disabled,
}: {
  forest: FolderForest
  value: string | null
  onChange: (id: string | null) => void
  allowRoot?: boolean
  disabled: boolean
}) {
  const { t } = useI18n()
  const group = useRef<HTMLDivElement>(null)
  const pendingFocus = useRef<{ returnTo: string | null } | null>(null)
  const current = value === null ? undefined : selectableFolder(forest, value)
  const missing = value !== null && !current
  const parentId = current?.ancestors.at(-1) ?? null
  const parent = parentId === null ? undefined : forest.byId.get(parentId)
  const items = current?.children ?? forest.roots
  const root = t('personalMail.folderParentRoot')
  const label = t(allowRoot ? 'personalMail.folderParent' : 'personalMail.destination')

  function choices() {
    return Array.from(
      group.current?.querySelectorAll<HTMLButtonElement>('button[data-choice]:enabled') ?? [],
    )
  }

  useLayoutEffect(() => {
    const request = pendingFocus.current
    if (!request) return
    pendingFocus.current = null
    const buttons = choices()
    const previous = buttons.find((button) => button.dataset.choice === request.returnTo)
    const back = group.current?.querySelector<HTMLButtonElement>('button[data-up]')
    ;(previous ?? buttons[0] ?? back ?? group.current)?.focus()
  }, [value])

  function enter(id: string) {
    pendingFocus.current = { returnTo: null }
    onChange(id)
  }

  function up() {
    pendingFocus.current = { returnTo: value }
    onChange(parentId)
  }

  function handleKey(event: KeyboardEvent<HTMLDivElement>) {
    if (disabled || event.altKey || event.ctrlKey || event.metaKey) return
    if (event.key === 'ArrowLeft' && value !== null) {
      event.preventDefault()
      up()
      return
    }
    const buttons = choices()
    const index = buttons.findIndex((button) => button === event.target)
    switch (event.key) {
      case 'ArrowRight':
        if (index < 0) return
        event.preventDefault()
        buttons[index].click()
        return
      case 'ArrowDown':
      case 'ArrowUp':
      case 'Home':
      case 'End': {
        event.preventDefault()
        if (event.key === 'Home') buttons[0]?.focus()
        else if (event.key === 'End') buttons.at(-1)?.focus()
        else if (event.key === 'ArrowDown') buttons[index + 1]?.focus()
        else if (index > 0) buttons[index - 1].focus()
        else group.current?.querySelector<HTMLButtonElement>('button[data-up]')?.focus()
        return
      }
    }
  }

  return (
    <div
      ref={group}
      role="group"
      aria-label={label}
      tabIndex={-1}
      onKeyDown={handleKey}
      className="flex min-h-0 min-w-0 flex-col gap-2 text-sm"
    >
      <p role="status" aria-atomic="true" className="wrap-anywhere">
        <span className="font-medium">{label}: </span>
        {missing ? t('personalMail.folderUnavailable') : current ? folderPathLabel(current) : root}
      </p>
      {value !== null ? (
        <Button
          data-up=""
          type="button"
          variant="outline"
          disabled={disabled}
          className="h-auto min-h-11 w-full shrink-0 justify-start whitespace-normal text-left"
          onClick={up}
        >
          <ArrowLeft aria-hidden className="size-4 shrink-0" />
          <span className="min-w-0 wrap-anywhere">
            {t('personalMail.folderUp')}: {parent?.folder.name ?? root}
          </span>
        </Button>
      ) : null}
      {items.length ? (
        <ul className="max-h-[36dvh] min-h-14 space-y-1 overflow-y-auto rounded-lg border p-1">
          {items.map(({ folder, children }) => {
            const available = !!selectableFolder(forest, folder.id)
            return (
              <li key={folder.id}>
                <Button
                  type="button"
                  variant="ghost"
                  data-choice={folder.id}
                  disabled={disabled || !available}
                  className="h-auto min-h-11 w-full justify-between whitespace-normal text-left"
                  onClick={() => enter(folder.id)}
                >
                  <span className="min-w-0 wrap-anywhere">
                    {folder.name}
                    {!available ? ` (${t('personalMail.folderUnavailable')})` : null}
                  </span>
                  {children.length && available ? (
                    <ChevronRight aria-hidden className="size-4 shrink-0" />
                  ) : null}
                </Button>
              </li>
            )
          })}
        </ul>
      ) : !current && !allowRoot ? (
        <p>{t('personalMail.folderUnavailable')}</p>
      ) : null}
    </div>
  )
}
