import { useEffect, useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ChevronLeft, ChevronRight, FileDown, FileUp, MoreHorizontal, Plus } from 'lucide-react'
import { ErrorState } from '@/components/data-state'
import { SegmentedControl } from '@/components/ui/tabs'
import { Button } from '@/components/ui/button'
import { Combobox } from '@/components/ui/combobox'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  useDialogReturnFocus,
} from '@/components/ui/dialog'
import { useI18n } from '@/i18n/provider'
import {
  createCalendar,
  deleteCalendar,
  deleteEvent,
  exportEvent,
  getEvent,
  listCalendars,
  listEvents,
  importEvent,
  updateCalendar,
  type Calendar,
  type CalendarEvent,
} from './calendar-api'
import { EventEditor } from './event-editor'
import { InviteActions } from './invites'
import { CalendarImportDialog } from './calendar-import'
import { downloadFile } from '@/lib/file-download'

type View = 'day' | 'week' | 'month' | 'agenda'

/** Date-only arithmetic deliberately uses UTC: a civil day is never a fixed local duration. */
function shiftDate(date: string, days: number): string {
  const value = new Date(`${date}T00:00:00Z`)
  value.setUTCDate(value.getUTCDate() + days)
  return value.toISOString().slice(0, 10)
}

function calendarWindow(
  date: string,
  view: View,
): { after: string; before: string; days: string[] } {
  let start = date
  let length = 1
  if (view === 'week' || view === 'month') {
    if (view === 'month') start = `${date.slice(0, 7)}-01`
    start = shiftDate(start, -((new Date(`${start}T00:00:00Z`).getUTCDay() + 6) % 7))
    length = view === 'month' ? 42 : 7
  } else if (view === 'agenda') length = 30
  return {
    after: `${start}T00:00:00`,
    before: `${shiftDate(start, length)}T00:00:00`,
    days: Array.from({ length }, (_, index) => shiftDate(start, index)),
  }
}

function zonedDate(instant: string, zone: string): string {
  const parts = new Intl.DateTimeFormat('en', {
    timeZone: zone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date(instant))
  const part = (name: string) => parts.find((entry) => entry.type === name)?.value
  return `${part('year')}-${part('month')}-${part('day')}`
}

function occursOn(event: CalendarEvent, date: string, zone: string): boolean {
  if (event.showWithoutTime) {
    const start = event.start.slice(0, 10)
    const duration = /^P(\d+)D$/.exec(event.duration)
    return date >= start && date < shiftDate(start, Number(duration?.[1] ?? 1))
  }
  const start = zonedDate(event.utcStart, zone)
  // Exclusive end: an event ending at midnight does not occupy the next day.
  const end = zonedDate(new Date(new Date(event.utcEnd).getTime() - 1).toISOString(), zone)
  return date >= start && date <= end
}

function civilDayStart(day: string, zone: string): number {
  const midnight = Date.parse(`${day}T00:00:00Z`)
  const formatter = new Intl.DateTimeFormat('en-GB', {
    timeZone: zone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  })
  const wallTime = (instant: number) => {
    const parts = formatter.formatToParts(new Date(instant))
    const part = (name: string) => Number(parts.find((entry) => entry.type === name)?.value)
    return Date.UTC(
      part('year'),
      part('month') - 1,
      part('day'),
      part('hour'),
      part('minute'),
      part('second'),
    )
  }
  const offsets = new Set<number>()
  for (let hour = -48; hour <= 48; hour += 3) {
    const instant = midnight + hour * 3600000
    offsets.add(wallTime(instant) - instant)
  }
  const candidates = [...offsets]
    .map((offset) => midnight - offset)
    .filter((instant) => wallTime(instant) === midnight)
  if (candidates.length) return Math.min(...candidates)

  // Midnight can be skipped. Find the first instant in the civil date instead.
  let lower = midnight - 48 * 3600000
  for (let upper = lower + 3600000; upper <= midnight + 48 * 3600000; upper += 3600000) {
    if (wallTime(upper) >= midnight) {
      while (upper - lower > 1000) {
        const middle = Math.floor((lower + upper) / 2000) * 1000
        if (wallTime(middle) >= midnight) upper = middle
        else lower = middle
      }
      return upper
    }
    lower = upper
  }
  throw new RangeError(`Cannot resolve civil date ${day} in ${zone}`)
}

function timeGridLanes(events: CalendarEvent[], startOfDay: number, endOfDay: number) {
  const entries = events
    .filter(
      (event) =>
        !event.showWithoutTime &&
        Date.parse(event.utcStart) < endOfDay &&
        Date.parse(event.utcEnd) > startOfDay,
    )
    .map((event) => {
      const start = (Math.max(Date.parse(event.utcStart), startOfDay) - startOfDay) / 60000
      const end = (Math.min(Date.parse(event.utcEnd), endOfDay) - startOfDay) / 60000
      return {
        event,
        start,
        end,
        lane: 0,
        lanes: 1,
      }
    })
    .sort((a, b) => a.start - b.start || b.end - a.end)
  let group: typeof entries = []
  let groupEnd = 0
  const finish = () => {
    const lanes = Math.max(0, ...group.map((entry) => entry.lane)) + 1
    for (const entry of group) entry.lanes = lanes
  }
  for (const entry of entries) {
    if (group.length && entry.start >= groupEnd) {
      finish()
      group = []
      groupEnd = 0
    }
    const occupied = new Set(
      group
        .filter((item) => Math.max(item.end, item.start + 30) > entry.start)
        .map((item) => item.lane),
    )
    while (occupied.has(entry.lane)) entry.lane++
    group.push(entry)
    groupEnd = Math.max(groupEnd, entry.end, entry.start + 30)
  }
  if (group.length) finish()
  return entries
}

interface CalendarEditorProps {
  calendar: Calendar | null
  zone: string
  onClose: () => void
  onSaved: () => void
}
function CalendarEditor({ calendar, zone, onClose, onSaved }: CalendarEditorProps) {
  const { t, formatError } = useI18n()
  const [name, setName] = useState(calendar?.name ?? '')
  const [color, setColor] = useState(calendar?.color ?? '#2563eb')
  const [timezone, setTimezone] = useState(calendar?.timeZone ?? zone)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  async function submit() {
    setPending(true)
    setError(null)
    try {
      const body = { name: name.trim(), color, time_zone: timezone }
      if (calendar) await updateCalendar(calendar.id, body)
      else await createCalendar(body)
      onSaved()
    } catch (cause) {
      setError(formatError(cause))
    } finally {
      setPending(false)
    }
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !pending) onClose()
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {t(calendar ? 'calendar.editCalendar' : 'calendar.newCalendar')}
          </DialogTitle>
          <DialogDescription>{t('calendar.personalCalendars')}</DialogDescription>
        </DialogHeader>
        <form
          className="grid gap-4"
          onSubmit={(event) => {
            event.preventDefault()
            if (!pending) void submit()
          }}
        >
          <div className="grid gap-2">
            <Label htmlFor="calendar-name">{t('calendar.name')}</Label>
            <Input
              id="calendar-name"
              autoFocus
              required
              maxLength={200}
              value={name}
              disabled={pending}
              onChange={(e) => setName(e.target.value)}
            />
          </div>
          <div className="grid gap-2">
            <Label htmlFor="calendar-color">{t('calendar.color')}</Label>
            <Input
              id="calendar-color"
              type="color"
              value={color}
              disabled={pending}
              onChange={(e) => setColor(e.target.value)}
            />
          </div>
          <div className="grid gap-2">
            <Label htmlFor="calendar-editor-zone">{t('calendar.timezone')}</Label>
            <Input
              id="calendar-editor-zone"
              required
              maxLength={100}
              value={timezone}
              disabled={pending}
              onChange={(e) => setTimezone(e.target.value)}
            />
          </div>
          {error ? (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          ) : null}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={pending}>
              {t('common.cancel')}
            </Button>
            <Button type="submit" disabled={pending}>
              {t(pending ? 'common.saving' : 'common.save')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

export function CalendarPage() {
  const { t, lang, formatError } = useI18n()
  const queryClient = useQueryClient()
  const [zone, setZone] = useState(() => Intl.DateTimeFormat().resolvedOptions().timeZone)
  const [date, setDate] = useState(() => zonedDate(new Date().toISOString(), zone))
  const [view, setView] = useState<View>(() =>
    globalThis.matchMedia('(max-width: 639px)').matches ? 'agenda' : 'month',
  )
  const [selectedCalendar, setSelectedCalendar] = useState('')
  const [calendarEditor, setCalendarEditor] = useState<{ calendar: Calendar | null } | null>(null)
  const [eventEditor, setEventEditor] = useState<{
    event: CalendarEvent | null
    date: string
  } | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<{
    kind: 'calendar' | 'event'
    id: string
  } | null>(null)
  const [pending, setPending] = useState(false)
  const [detail, setDetail] = useState<CalendarEvent | null>(null)
  const [error, setError] = useState<string | null>(null)
  const calendars = useQuery({
    queryKey: ['mail-user', 'calendar', 'calendars'],
    queryFn: listCalendars,
  })
  const [importing, setImporting] = useState(false)
  const [exporting, setExporting] = useState<string | null>(null)
  const exportController = useRef<AbortController | null>(null)
  useEffect(() => () => exportController.current?.abort(), [])
  const calendar =
    calendars.data?.find((item) => item.id === selectedCalendar) ??
    calendars.data?.find((item) => item.isDefault) ??
    calendars.data?.[0]
  const window = calendarWindow(date, view)
  const events = useQuery({
    queryKey: ['mail-user', 'calendar', 'events', calendar?.id, window.after, window.before, zone],
    queryFn: () =>
      listEvents({
        calendar_id: calendar!.id,
        after: window.after,
        before: window.before,
        time_zone: zone,
      }),
    enabled: !!calendar,
  })
  const writable = !!calendar && (calendar.myRights.mayWriteAll || calendar.myRights.mayWriteOwn)
  const validZone = (() => {
    try {
      new Intl.DateTimeFormat('en', { timeZone: zone }).format()
      return true
    } catch {
      return false
    }
  })()
  const gridDays = useMemo(() => {
    if (!validZone || (view !== 'day' && view !== 'week')) return []
    return calendarWindow(date, view).days.map((day) => {
      const start = civilDayStart(day, zone)
      const end = civilDayStart(shiftDate(day, 1), zone)
      return {
        day,
        start,
        end,
        slots: Array.from(
          { length: Math.ceil((end - start) / 3600000) },
          (_, index) => start + index * 3600000,
        ),
      }
    })
  }, [date, view, zone, validZone])

  const returnFocus = useDialogReturnFocus()

  function refresh() {
    setCalendarEditor(null)
    setEventEditor(null)
    setDeleteTarget(null)
    void queryClient.invalidateQueries({ queryKey: ['mail-user', 'calendar'] })
  }

  async function download(event: CalendarEvent) {
    if (exportController.current) return
    const controller = new AbortController()
    exportController.current = controller
    setExporting(event.id)
    setError(null)
    try {
      const blob = await exportEvent(event.baseEventId ?? event.id, controller.signal)
      if (!controller.signal.aborted) downloadFile(blob, 'event.ics')
    } catch (cause) {
      if (!controller.signal.aborted) setError(formatError(cause))
    } finally {
      exportController.current = null
      if (!controller.signal.aborted) setExporting(null)
    }
  }
  async function edit(event: CalendarEvent) {
    setPending(true)
    setError(null)
    try {
      const loaded = await getEvent(event.baseEventId ?? event.id)
      setDetail(null)
      setEventEditor({ event: loaded, date })
    } catch (cause) {
      setError(formatError(cause))
    } finally {
      setPending(false)
    }
  }
  async function remove() {
    if (!deleteTarget) return
    setPending(true)
    setError(null)
    try {
      if (deleteTarget.kind === 'calendar') await deleteCalendar(deleteTarget.id)
      else await deleteEvent(deleteTarget.id)
      refresh()
    } catch (cause) {
      setError(formatError(cause))
    } finally {
      setPending(false)
    }
  }
  function navigate(direction: number) {
    if (view === 'month') {
      const value = new Date(`${date.slice(0, 7)}-01T00:00:00Z`)
      value.setUTCMonth(value.getUTCMonth() + direction)
      setDate(value.toISOString().slice(0, 10))
    } else setDate(shiftDate(date, direction * (view === 'day' ? 1 : view === 'week' ? 7 : 30)))
  }

  return (
    <section className="grid min-w-0 gap-4" aria-labelledby="calendar-heading">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <h1 id="calendar-heading" className="text-2xl font-semibold">
          {t('calendar.title')}
        </h1>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            disabled={!writable || pending}
            onClick={(event) => {
              returnFocus.capture(event.currentTarget)
              setEventEditor({ event: null, date })
            }}
          >
            <Plus aria-hidden />
            {t('calendar.newEvent')}
          </Button>
          <Button
            variant="outline"
            disabled={!writable || pending}
            onClick={() => setImporting(true)}
          >
            <FileUp aria-hidden />
            {t('calendar.import')}
          </Button>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="outline" disabled={pending}>
                <MoreHorizontal aria-hidden />
                {t('calendar.manageCalendars')}
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onSelect={() => setCalendarEditor({ calendar: null })}>
                {t('calendar.newCalendar')}
              </DropdownMenuItem>
              {calendar ? (
                <DropdownMenuItem
                  disabled={!calendar.myRights.mayWriteAll}
                  onSelect={() => setCalendarEditor({ calendar })}
                >
                  {t('calendar.editCalendar')}
                </DropdownMenuItem>
              ) : null}
              {calendar ? (
                <DropdownMenuItem
                  variant="destructive"
                  disabled={!calendar.myRights.mayDelete || pending}
                  onSelect={() => setDeleteTarget({ kind: 'calendar', id: calendar.id })}
                >
                  {t('calendar.deleteCalendar')}
                </DropdownMenuItem>
              ) : null}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>
      <div className="flex flex-wrap items-end gap-4">
        <div className="grid gap-2">
          <Label htmlFor="calendar-choice">{t('calendar.calendar')}</Label>
          <Select value={calendar?.id ?? ''} onValueChange={setSelectedCalendar}>
            <SelectTrigger id="calendar-choice" className="w-full min-w-0 sm:w-72">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {calendars.data?.map((item) => (
                <SelectItem key={item.id} value={item.id}>
                  {item.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="grid gap-2">
          <Label htmlFor="calendar-date">{t('calendar.date')}</Label>
          <Input
            id="calendar-date"
            type="date"
            required
            value={date}
            onChange={(e) => {
              if (e.target.value) setDate(e.target.value)
            }}
          />
        </div>
        <div className="grid gap-2">
          <Label htmlFor="calendar-zone">{t('calendar.timezone')}</Label>
          <Combobox
            id="calendar-zone"
            value={zone}
            options={Array.from(new Set([zone, 'UTC', ...Intl.supportedValuesOf('timeZone')]))}
            onValueChange={setZone}
            searchLabel={t('calendar.searchTimezone')}
            emptyLabel={t('calendar.noTimezone')}
          />
        </div>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex items-center rounded-lg border bg-card p-1">
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label={t('calendar.previous')}
            onClick={() => navigate(-1)}
          >
            <ChevronLeft aria-hidden className="size-4" />
            <span className="sr-only">{t('calendar.previous')}</span>
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-8 px-3"
            onClick={() => setDate(zonedDate(new Date().toISOString(), zone))}
          >
            {t('calendar.today')}
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label={t('calendar.next')}
            onClick={() => navigate(1)}
          >
            <ChevronRight aria-hidden className="size-4" />
            <span className="sr-only">{t('calendar.next')}</span>
          </Button>
        </div>
        <SegmentedControl
          label={t('calendar.view')}
          value={view}
          onChange={setView}
          items={(['day', 'week', 'month', 'agenda'] as const).map((item) => ({
            value: item,
            label: t(`calendar.${item}`),
          }))}
        />
      </div>
      {error ? (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      ) : null}
      {calendars.error || events.error ? (
        <ErrorState
          error={calendars.error ?? events.error}
          onRetry={() => {
            for (const query of [calendars, events])
              if (query.isError) void query.refetch({ cancelRefetch: false })
          }}
        />
      ) : null}
      {calendars.isPending || (calendar && events.isPending) ? (
        <p role="status">{t('common.loading')}</p>
      ) : null}
      {calendars.isSuccess && !calendar ? <p>{t('calendar.noCalendars')}</p> : null}
      {calendar && validZone && (view === 'day' || view === 'week') ? (
        <div
          className="min-w-0 overflow-x-auto"
          tabIndex={0}
          role="region"
          aria-label={`${t('calendar.view')} (${zone})`}
        >
          <p className="text-xs text-muted-foreground">{zone}</p>
          <div
            className="grid gap-1"
            style={{
              minWidth: view === 'week' ? '56rem' : '16rem',
              gridTemplateColumns: `3.5rem repeat(${window.days.length}, minmax(0, 1fr))`,
            }}
          >
            <div className="break-all text-xs text-muted-foreground">
              {gridDays.find((item) => item.slots.length !== 24)?.day ?? date}
            </div>
            {window.days.map((day) => (
              <div key={day} className="min-w-0 text-center text-sm font-medium">
                {day}
              </div>
            ))}
            <div className="text-xs text-muted-foreground">{t('calendar.allDay')}</div>
            {window.days.map((day) => (
              <div key={day} className="grid content-start gap-1">
                {events.data
                  ?.filter((event) => event.showWithoutTime && occursOn(event, day, zone))
                  .map((event) => (
                    <Button
                      key={event.id}
                      variant="secondary"
                      className="h-auto min-w-0 justify-start whitespace-normal"
                      onClick={(click) => {
                        returnFocus.capture(click.currentTarget)
                        setDetail(event)
                      }}
                    >
                      {event.title ?? t('calendar.untitled')}
                    </Button>
                  ))}
              </div>
            ))}
            {(() => {
              const reference =
                gridDays.find((item) => item.slots.length !== 24) ??
                gridDays.find((item) => item.day === date) ??
                gridDays[0]
              if (!reference) return null
              const formatter = new Intl.DateTimeFormat('en-GB', {
                timeZone: zone,
                hour: '2-digit',
                minute: '2-digit',
                hourCycle: 'h23',
                timeZoneName: 'shortOffset',
              })
              return (
                <div
                  data-calendar-gutter={reference.day}
                  className="relative"
                  style={{ height: ((reference.end - reference.start) / 3600000) * 64 }}
                >
                  {reference.slots.map((instant, index) => {
                    const parts = formatter.formatToParts(new Date(instant))
                    return (
                      <span
                        key={instant}
                        data-calendar-slot
                        className="absolute right-1 text-right text-xs tabular-nums text-muted-foreground"
                        style={{ top: index * 64 }}
                      >
                        {parts
                          .filter((part) => part.type !== 'timeZoneName')
                          .map((part) => part.value)
                          .join('')
                          .trim()}{' '}
                        <span className="block">
                          {parts.find((part) => part.type === 'timeZoneName')?.value}
                        </span>
                      </span>
                    )
                  })}
                </div>
              )
            })()}
            {gridDays.map(({ day, start: dayStart, end: dayEnd, slots }) => (
              <div
                key={day}
                aria-label={day}
                data-slot-count={slots.length}
                className="relative border-x"
                style={{
                  height: ((dayEnd - dayStart) / 3600000) * 64,
                  backgroundImage:
                    'repeating-linear-gradient(to bottom, var(--border) 0, var(--border) 1px, transparent 1px, transparent 64px)',
                }}
              >
                {timeGridLanes(events.data ?? [], dayStart, dayEnd).map(
                  ({ event, start, end, lane, lanes }) => (
                    <button
                      key={event.id}
                      type="button"
                      className="absolute overflow-y-auto rounded border bg-secondary p-1 text-left text-xs break-words text-secondary-foreground focus-visible:z-10 focus-visible:outline-2 focus-visible:outline-ring"
                      style={{
                        top: (start * 64) / 60,
                        height: Math.max(32, ((end - start) * 64) / 60),
                        left: `${(lane * 100) / lanes}%`,
                        width: `${100 / lanes}%`,
                      }}
                      onClick={(click) => {
                        returnFocus.capture(click.currentTarget)
                        setDetail(event)
                      }}
                    >
                      <span className="block font-semibold">
                        {event.title ?? t('calendar.untitled')}
                      </span>
                      <span>
                        {new Intl.DateTimeFormat(lang, {
                          timeZone: zone,
                          hour: 'numeric',
                          minute: '2-digit',
                        }).format(new Date(event.utcStart))}
                      </span>
                    </button>
                  ),
                )}
              </div>
            ))}
          </div>
        </div>
      ) : calendar && validZone ? (
        <div className="overflow-x-auto" tabIndex={0} role="region" aria-label={t('calendar.view')}>
          <div
            className="grid gap-1.5"
            style={{
              minWidth: view === 'month' || view === 'week' ? '56rem' : undefined,
              gridTemplateColumns:
                view === 'month' || view === 'week' ? 'repeat(7, minmax(0, 1fr))' : '1fr',
            }}
          >
            {(view === 'month' || view === 'week') &&
              window.days.slice(0, 7).map((weekday) => (
                <p
                  key={weekday}
                  className="px-1 text-center text-xs font-medium tracking-wide text-muted-foreground uppercase"
                >
                  {new Intl.DateTimeFormat(lang, { weekday: 'short', timeZone: 'UTC' }).format(
                    new Date(`${weekday}T00:00:00Z`),
                  )}
                </p>
              ))}
            {window.days.map((day) => {
              const entries = events.data?.filter((event) => occursOn(event, day, zone)) ?? []
              if (view === 'agenda' && entries.length === 0) return null
              const dayDate = new Date(`${day}T00:00:00Z`)
              const dayNumber = dayDate.getUTCDate()
              const isToday = day === zonedDate(new Date().toISOString(), zone)
              const compact = view !== 'agenda'
              return (
                <section
                  key={day}
                  aria-label={day}
                  className={`group grid content-start gap-2 rounded-lg border bg-card p-2 ${compact ? 'min-h-28' : ''} ${isToday ? 'border-primary ring-2 ring-primary/20' : ''}`}
                >
                  <header className="flex min-w-0 items-start justify-between gap-1">
                    <h2 className="flex min-w-0 items-baseline gap-1.5">
                      {compact ? (
                        <>
                          <span className="text-lg leading-none font-semibold tabular-nums">
                            {dayNumber}
                          </span>
                          <span className="text-xs text-muted-foreground">
                            {new Intl.DateTimeFormat(lang, {
                              month: 'short',
                              timeZone: 'UTC',
                            }).format(dayDate)}
                          </span>
                        </>
                      ) : (
                        <span className="truncate text-sm font-medium">
                          {new Intl.DateTimeFormat(lang, {
                            weekday: 'short',
                            month: 'short',
                            day: 'numeric',
                            timeZone: 'UTC',
                          }).format(dayDate)}
                        </span>
                      )}
                    </h2>
                    {writable && compact ? (
                      <Button
                        size="icon-xs"
                        variant="ghost"
                        className="text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100 focus-visible:opacity-100 max-md:opacity-60"
                        aria-label={t('calendar.addOnDate', { date: day })}
                        title={t('calendar.addOnDate', { date: day })}
                        onClick={(event) => {
                          returnFocus.capture(event.currentTarget)
                          setEventEditor({ event: null, date: day })
                        }}
                      >
                        <Plus aria-hidden className="size-3.5" />
                      </Button>
                    ) : null}
                  </header>
                  {entries.map((event) => (
                    <article
                      key={event.id}
                      className="grid min-w-0 grid-cols-1 gap-2 rounded-md border-l-2 border-primary/60 bg-muted/60 p-2"
                    >
                      <h3 className="break-words text-sm font-semibold">
                        {event.title ?? t('calendar.untitled')}
                      </h3>
                      <p className="text-xs text-muted-foreground">
                        {event.showWithoutTime
                          ? t('calendar.allDay')
                          : new Intl.DateTimeFormat(lang, {
                              timeZone: zone,
                              hour: 'numeric',
                              minute: '2-digit',
                            }).format(new Date(event.utcStart))}
                      </p>
                      {event.isOrigin ? (
                        <div className="flex flex-wrap gap-1">
                          <Button
                            size={compact ? 'xs' : 'sm'}
                            variant="outline"
                            disabled={!writable || pending}
                            onClick={(reactEvent) => {
                              returnFocus.capture(reactEvent.currentTarget)
                              void edit(event)
                            }}
                          >
                            {t('common.edit')}
                          </Button>
                          <Button
                            size={compact ? 'xs' : 'sm'}
                            variant="outline"
                            disabled={!writable || pending}
                            onClick={() =>
                              setDeleteTarget({ kind: 'event', id: event.baseEventId ?? event.id })
                            }
                          >
                            {t('common.delete')}
                          </Button>
                        </div>
                      ) : (
                        <InviteActions event={event} onResponded={refresh} />
                      )}
                      <Button
                        size={compact ? 'xs' : 'sm'}
                        variant="outline"
                        className="h-auto w-full min-w-0 whitespace-normal"
                        disabled={exporting !== null}
                        onClick={() => void download(event)}
                      >
                        <FileDown aria-hidden />
                        {t(exporting === event.id ? 'common.loading' : 'calendar.export')}
                      </Button>
                    </article>
                  ))}
                </section>
              )
            })}
            {events.isSuccess && events.data.length === 0 ? <p>{t('calendar.noEvents')}</p> : null}
          </div>
        </div>
      ) : null}
      {detail ? (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open) {
              returnFocus.close()
              setDetail(null)
            }
          }}
        >
          <DialogContent onCloseAutoFocus={returnFocus.onCloseAutoFocus}>
            <DialogHeader>
              <DialogTitle>{detail.title ?? t('calendar.untitled')}</DialogTitle>
              <DialogDescription>
                {detail.showWithoutTime
                  ? t('calendar.allDay')
                  : `${new Intl.DateTimeFormat(lang, { timeZone: zone, dateStyle: 'medium', timeStyle: 'short' }).format(new Date(detail.utcStart))} (${zone})`}
              </DialogDescription>
            </DialogHeader>
            {detail.isOrigin ? (
              <div className="flex flex-wrap gap-2">
                <Button
                  variant="outline"
                  disabled={!writable || pending}
                  onClick={() => {
                    const event = detail
                    void edit(event)
                  }}
                >
                  {t('common.edit')}
                </Button>
                <Button
                  variant="outline"
                  disabled={!writable || pending}
                  onClick={() => {
                    setDeleteTarget({ kind: 'event', id: detail.baseEventId ?? detail.id })
                    setDetail(null)
                  }}
                >
                  {t('common.delete')}
                </Button>
              </div>
            ) : (
              <InviteActions
                event={detail}
                onResponded={() => {
                  returnFocus.close()
                  setDetail(null)
                  refresh()
                }}
              />
            )}
            <Button
              variant="outline"
              disabled={exporting !== null}
              onClick={() => void download(detail)}
            >
              <FileDown aria-hidden />
              {t(exporting === detail.id ? 'common.loading' : 'calendar.export')}
            </Button>
          </DialogContent>
        </Dialog>
      ) : null}
      {importing && calendar ? (
        <CalendarImportDialog
          source="file"
          calendars={calendars.data ?? []}
          defaultCalendar={calendar.id}
          onClose={() => setImporting(false)}
          onSettled={() => {
            void queryClient.invalidateQueries({ queryKey: ['mail-user', 'calendar'] })
          }}
          onImport={async (calendarId, content) => {
            const result = await importEvent(calendarId, content)
            if (result.outcome === 'alreadyImported') toast.info(t('calendar.alreadyImported'))
          }}
        />
      ) : null}
      {calendarEditor ? (
        <CalendarEditor
          calendar={calendarEditor.calendar}
          zone={zone}
          onClose={() => setCalendarEditor(null)}
          onSaved={refresh}
        />
      ) : null}
      {eventEditor && calendar ? (
        <EventEditor
          event={eventEditor.event}
          calendarId={
            eventEditor.event ? Object.keys(eventEditor.event.calendarIds)[0] : calendar.id
          }
          date={eventEditor.date}
          timeZone={zone}
          onClose={() => {
            returnFocus.close()
            setEventEditor(null)
          }}
          onSaved={() => {
            returnFocus.close()
            refresh()
          }}
          onCloseAutoFocus={returnFocus.onCloseAutoFocus}
        />
      ) : null}
      {deleteTarget ? (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open && !pending) setDeleteTarget(null)
          }}
        >
          <DialogContent>
            <DialogHeader>
              <DialogTitle>{t('calendar.confirmDelete')}</DialogTitle>
              <DialogDescription>
                {t(
                  deleteTarget.kind === 'calendar'
                    ? 'calendar.deleteEmptyOnly'
                    : 'calendar.deleteSeries',
                )}
              </DialogDescription>
            </DialogHeader>
            {error ? (
              <p role="alert" className="text-destructive">
                {error}
              </p>
            ) : null}
            <DialogFooter>
              <Button variant="outline" disabled={pending} onClick={() => setDeleteTarget(null)}>
                {t('common.cancel')}
              </Button>
              <Button variant="destructive" disabled={pending} onClick={() => void remove()}>
                {t(pending ? 'common.saving' : 'common.delete')}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      ) : null}
    </section>
  )
}
