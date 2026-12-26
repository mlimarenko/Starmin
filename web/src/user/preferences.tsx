/**
 * Preferences page for the mail-user surface.
 *
 * Interface language, colour mode, list density, page size and opening folder apply and persist
 * immediately through the shared preferences writer. Compact segmented icon controls replace
 * raw pill dropdown grids for fixed choices while retaining keyboard radio-group semantics.
 */
import { useMemo, useRef, type ComponentType } from 'react'
import { toast } from 'sonner'
import { useQuery } from '@tanstack/react-query'
import { useTheme } from 'next-themes'
import { AlignJustify, Globe, Monitor, Moon, Rows3, Sun } from 'lucide-react'

import { ErrorState } from '@/components/data-state'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import type { Language } from '@/i18n'
import { useI18n } from '@/i18n/provider'
import { cn } from 'cn'

import { listFolders } from './mail-api'
import {
  buildFolderForest,
  folderPathLabel,
  localizedFolders,
  sortFoldersByRole,
} from './mail-folder-tree'
import { usePreferencesBusy, usePreferencesMutation, usePreferencesQuery } from './preferences-api'
import type { Preferences } from './preferences-api'

const PAGE_SIZES = [10, 25, 50, 100] as const
const DEFAULT_FOLDER = '__default'
const FOLDERS_QUERY_KEY = ['mail-user', 'mail', 'folders'] as const

interface SegmentedOption<T extends string> {
  value: T
  label: string
  ariaLabel?: string
  icon?: ComponentType<{ className?: string }>
}

function SegmentedControl<T extends string>({
  id,
  label,
  value,
  options,
  disabled,
  onChange,
}: {
  id: string
  label: string
  value: T | undefined
  options: readonly SegmentedOption<T>[]
  disabled: boolean
  onChange: (value: T) => void
}) {
  const buttons = useRef(new Map<T, HTMLButtonElement>())

  function onKeyDown(event: React.KeyboardEvent<HTMLDivElement>) {
    if (disabled || options.length === 0) return
    let delta = 0
    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') delta = 1
    else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') delta = -1
    if (!delta) return
    event.preventDefault()
    const currentIndex = options.findIndex((item) => item.value === value)
    const start = currentIndex >= 0 ? currentIndex : 0
    const nextOption = options[(start + delta + options.length) % options.length]
    onChange(nextOption.value)
    buttons.current.get(nextOption.value)?.focus()
  }

  return (
    <div
      id={id}
      role="radiogroup"
      aria-label={label}
      tabIndex={-1}
      onKeyDown={onKeyDown}
      className="inline-flex w-full flex-wrap items-center gap-1 rounded-lg border border-border bg-muted/40 p-1 sm:w-auto"
    >
      {options.map((option) => {
        const selected = value === option.value
        const Icon = option.icon
        return (
          <button
            key={option.value}
            ref={(node) => {
              if (node) buttons.current.set(option.value, node)
              else buttons.current.delete(option.value)
            }}
            type="button"
            role="radio"
            aria-checked={selected}
            aria-label={option.ariaLabel ?? option.label}
            tabIndex={selected || (!value && option === options[0]) ? 0 : -1}
            disabled={disabled}
            onClick={() => {
              if (!selected) onChange(option.value)
            }}
            className={cn(
              'control-focus inline-flex min-h-8 flex-1 items-center justify-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-medium whitespace-nowrap transition-colors sm:flex-none',
              selected
                ? 'bg-background text-foreground shadow-xs'
                : 'text-muted-foreground hover:text-foreground disabled:hover:text-muted-foreground',
            )}
          >
            {Icon ? <Icon className="size-3.5 shrink-0" aria-hidden /> : null}
            <span>{option.label}</span>
          </button>
        )
      })}
    </div>
  )
}

function PreferenceRow({
  label,
  hint,
  htmlFor,
  children,
}: {
  label: string
  hint: string
  htmlFor?: string
  children: React.ReactNode
}) {
  return (
    <div className="flex flex-col gap-3 px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between sm:gap-6">
      <div className="min-w-0 space-y-0.5">
        {htmlFor ? (
          <label htmlFor={htmlFor} className="block text-sm font-medium text-foreground">
            {label}
          </label>
        ) : (
          <span className="block text-sm font-medium text-foreground">{label}</span>
        )}
        <p className="text-xs text-muted-foreground">{hint}</p>
      </div>
      <div className="shrink-0 sm:max-w-[60%]">{children}</div>
    </div>
  )
}

export function PreferencesPage() {
  const { t, setLang, clearLang, formatError } = useI18n()
  const { setTheme } = useTheme()
  const query = usePreferencesQuery()
  const busy = usePreferencesBusy()
  const save = usePreferencesMutation((error) => toast.error(formatError(error)))
  const folders = useQuery({ queryKey: FOLDERS_QUERY_KEY, queryFn: listFolders })
  const forest = useMemo(
    () => buildFolderForest(localizedFolders(sortFoldersByRole(folders.data ?? []), t)),
    [folders.data, t],
  )

  const preferences = query.data
  const ready = preferences !== undefined
  const locked = !ready || busy
  const defaultFolder = preferences?.default_folder ?? DEFAULT_FOLDER
  const folderKnown =
    defaultFolder === DEFAULT_FOLDER ||
    forest.nodes.some((node) => node.folder.id === defaultFolder)

  function patchPreferences(patch: Partial<Preferences>, onRollback?: () => void) {
    if (!query.data) return
    save.mutate(patch, {
      onSuccess: () => toast.success(t('preferences.saved')),
      onError: () => onRollback?.(),
    })
  }

  function chooseLocale(next: Preferences['locale']) {
    if (!preferences) return
    const previous = preferences.locale
    if (next === 'auto') clearLang()
    else setLang(next as Language)
    patchPreferences({ locale: next }, () => {
      if (previous === 'auto') clearLang()
      else setLang(previous)
    })
  }

  function chooseTheme(next: Preferences['theme']) {
    if (!preferences) return
    const previous = preferences.theme
    setTheme(next)
    patchPreferences({ theme: next }, () => setTheme(previous))
  }

  return (
    <section
      aria-labelledby="preferences-title"
      className="mx-auto flex w-full max-w-3xl flex-col gap-5 pb-6"
    >
      <header className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 id="preferences-title" className="text-xl font-semibold tracking-tight">
            {t('preferences.title')}
          </h1>
          <p className="text-sm text-muted-foreground">{t('preferences.intro')}</p>
        </div>
        {busy ? (
          <p role="status" className="text-xs text-muted-foreground">
            {t('preferences.saving')}
          </p>
        ) : null}
      </header>

      {query.isError ? (
        <p role="alert" className="text-sm text-destructive">
          {formatError(query.error)}
        </p>
      ) : !ready ? (
        <p role="status" className="sr-only">
          {t('common.loading')}
        </p>
      ) : null}

      <div className="overflow-hidden rounded-lg border bg-card">
        <div className="border-b bg-muted/25 px-4 py-2.5">
          <h2 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
            {t('preferences.sections.interface')}
          </h2>
        </div>
        <div className="divide-y divide-border">
          <PreferenceRow
            label={t('preferences.theme.label')}
            hint={t('preferences.theme.description')}
          >
            <SegmentedControl
              id="preferences-theme"
              label={t('preferences.theme.label')}
              value={preferences?.theme}
              disabled={locked}
              onChange={chooseTheme}
              options={[
                { value: 'system', label: t('preferences.theme.system'), icon: Monitor },
                { value: 'light', label: t('preferences.theme.light'), icon: Sun },
                { value: 'dark', label: t('preferences.theme.dark'), icon: Moon },
              ]}
            />
          </PreferenceRow>

          <PreferenceRow
            label={t('preferences.language.label')}
            hint={t('preferences.language.description')}
          >
            <SegmentedControl
              id="preferences-locale"
              label={t('preferences.language.label')}
              value={preferences?.locale}
              disabled={locked}
              onChange={chooseLocale}
              options={[
                {
                  value: 'auto',
                  label: t('preferences.language.shortAuto'),
                  ariaLabel: t('preferences.language.auto'),
                  icon: Globe,
                },
                {
                  value: 'ru',
                  label: t('preferences.language.shortRu'),
                  ariaLabel: t('preferences.language.ru'),
                },
                {
                  value: 'en',
                  label: t('preferences.language.shortEn'),
                  ariaLabel: t('preferences.language.en'),
                },
              ]}
            />
          </PreferenceRow>

          <PreferenceRow
            label={t('preferences.density.label')}
            hint={t('preferences.density.description')}
          >
            <SegmentedControl
              id="preferences-density"
              label={t('preferences.density.label')}
              value={preferences?.density}
              disabled={locked}
              onChange={(density) => patchPreferences({ density })}
              options={[
                {
                  value: 'comfortable',
                  label: t('preferences.density.comfortable'),
                  icon: Rows3,
                },
                {
                  value: 'compact',
                  label: t('preferences.density.compact'),
                  icon: AlignJustify,
                },
              ]}
            />
          </PreferenceRow>
        </div>
      </div>

      <div className="overflow-hidden rounded-lg border bg-card">
        <div className="border-b bg-muted/25 px-4 py-2.5">
          <h2 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
            {t('preferences.sections.mail')}
          </h2>
        </div>
        <div className="divide-y divide-border">
          <PreferenceRow label={t('preferences.pageSize')} hint={t('preferences.pageSizeHint')}>
            <SegmentedControl
              id="preferences-page-size"
              label={t('preferences.pageSize')}
              value={preferences ? String(preferences.messages_per_page) : undefined}
              disabled={locked}
              onChange={(size) => patchPreferences({ messages_per_page: Number(size) })}
              options={PAGE_SIZES.map((size) => ({
                value: String(size),
                label: String(size),
              }))}
            />
          </PreferenceRow>

          <PreferenceRow
            htmlFor="preferences-default-folder"
            label={t('preferences.defaultFolder')}
            hint={t('preferences.defaultFolderHint')}
          >
            <div className="grid gap-1.5">
              <Select
                disabled={locked || folders.isPending}
                value={defaultFolder}
                onValueChange={(value) => {
                  patchPreferences({
                    default_folder: value === DEFAULT_FOLDER ? undefined : value,
                  })
                }}
              >
                <SelectTrigger id="preferences-default-folder" className="w-full min-w-0 sm:w-64">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={DEFAULT_FOLDER}>
                    {t('preferences.defaultFolderPlaceholder')}
                  </SelectItem>
                  {folderKnown ? null : (
                    <SelectItem value={defaultFolder}>
                      {t('preferences.folderUnavailable')}
                    </SelectItem>
                  )}
                  {forest.nodes.map((node) => (
                    <SelectItem key={node.folder.id} value={node.folder.id}>
                      {folderPathLabel(node)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {folders.isPending ? (
                <p role="status" className="text-xs text-muted-foreground">
                  {t('common.loading')}
                </p>
              ) : null}
              {folders.isError ? (
                <ErrorState
                  error={folders.error}
                  onRetry={() => void folders.refetch({ cancelRefetch: false })}
                />
              ) : null}
            </div>
          </PreferenceRow>
        </div>
      </div>
    </section>
  )
}
