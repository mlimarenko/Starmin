import { useState } from 'react'
import type { AccountSummary } from '@/api/endpoints'
import type { ColumnDef } from '@/components/table/types'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { useI18n } from '@/i18n/provider'

type Setting = { id: string; width: number; hidden: boolean }
const widths = [192, 240, 288, 336]
const field =
  'min-h-11 w-full rounded-md border border-input bg-background px-2 focus-visible:ring-2 focus-visible:ring-ring'

function readLayout(key: string | undefined, defaults: Setting[]): Setting[] {
  if (!key) return defaults
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(key) ?? 'null')
    if (!Array.isArray(saved) || saved.length !== defaults.length) return defaults
    const remaining = new Set(defaults.map(({ id }) => id))
    const result: Setting[] = []
    for (const item of saved) {
      if (
        !item ||
        !remaining.delete(item.id) ||
        !widths.includes(item.width) ||
        typeof item.hidden !== 'boolean' ||
        (item.id === 'email' && (item.hidden || result.length > 0))
      ) {
        return defaults
      }
      result.push({ id: item.id, width: item.width, hidden: item.hidden })
    }
    return result
  } catch {
    return defaults
  }
}

export function useMailboxColumns(columns: ColumnDef<AccountSummary>[], userId?: number) {
  const { t } = useI18n()
  const key = userId === undefined ? undefined : `starmin.mailboxes.columns.v1.${userId}`
  const defaults = columns.map(({ id }) => ({
    id,
    width: id === 'email' || id === 'used_bytes' ? 240 : 192,
    hidden: false,
  }))
  const [layout, setLayout] = useState(() => readLayout(key, defaults))
  const [selected, setSelected] = useState('email')
  const [failed, setFailed] = useState(false)
  const ordered = layout.map((setting) => ({
    ...columns.find((column) => column.id === setting.id)!,
    ...setting,
  }))
  const index = layout.findIndex(({ id }) => id === selected)
  const current = layout[index]
  const pinned = selected === 'email'

  function save(next?: Setting[]) {
    if (!key) return
    setLayout(next ?? defaults)
    try {
      if (next) localStorage.setItem(key, JSON.stringify(next))
      else localStorage.removeItem(key)
      setFailed(false)
    } catch {
      setFailed(true)
    }
  }

  function change(patch: Partial<Pick<Setting, 'width' | 'hidden'>>) {
    save(layout.map((item) => (item.id === selected ? { ...item, ...patch } : item)))
  }

  const settings = key ? (
    <Popover>
      <PopoverTrigger asChild>
        <Button variant="outline" size="sm" className="min-h-11">
          {t('mailboxes.columns')}
        </Button>
      </PopoverTrigger>
      <PopoverContent
        aria-label={t('mailboxes.columns')}
        align="start"
        collisionPadding={8}
        className="max-h-[var(--radix-popover-content-available-height)] w-72 max-w-[calc(100vw-2rem)] overflow-y-auto"
      >
        <div className="grid gap-2 text-sm">
          <label>
            {t('mailboxes.column')}
            <select
              className={field}
              value={selected}
              onChange={(event) => setSelected(event.target.value)}
            >
              {ordered.map(({ id, header }) => (
                <option key={id} value={id}>
                  {header}
                </option>
              ))}
            </select>
          </label>
          <label>
            {t('mailboxes.columnWidth')}
            <select
              className={field}
              value={current.width}
              onChange={(event) => change({ width: Number(event.target.value) })}
            >
              {widths.map((width) => (
                <option key={width} value={width}>
                  {width}
                </option>
              ))}
            </select>
          </label>
          {pinned ? (
            <p className="text-muted-foreground">{t('mailboxes.pinnedAddress')}</p>
          ) : (
            <>
              <label>
                {t('mailboxes.columnPosition')}
                <select
                  className={field}
                  value={index + 1}
                  onChange={(event) => {
                    const next = layout.filter(({ id }) => id !== selected)
                    next.splice(Number(event.target.value) - 1, 0, current)
                    save(next)
                  }}
                >
                  {layout.slice(1).map(({ id }, offset) => (
                    <option key={id} value={offset + 2}>
                      {offset + 2}
                    </option>
                  ))}
                </select>
              </label>
              <label className="flex min-h-11 items-center gap-2">
                <Checkbox
                  checked={!current.hidden}
                  onCheckedChange={(checked) => change({ hidden: checked !== true })}
                />
                {t('mailboxes.showColumn')}
              </label>
            </>
          )}
          <Button variant="outline" className="min-h-11" onClick={() => save()}>
            {t('mailboxes.resetColumns')}
          </Button>
          {failed ? <p role="status">{t('mailboxes.columnsNotSaved')}</p> : null}
        </div>
      </PopoverContent>
    </Popover>
  ) : null

  return { settings, visible: ordered.filter((column) => !column.hidden) }
}
