// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CalendarPage } from './calendar'
import type { CalendarEvent } from './calendar-api'

const api = vi.hoisted(() => ({
  listCalendars: vi.fn(),
  listEvents: vi.fn(),
  getEvent: vi.fn(),
  createEvent: vi.fn(),
  updateEvent: vi.fn(),
  deleteEvent: vi.fn(),
  createCalendar: vi.fn(),
  updateCalendar: vi.fn(),
  deleteCalendar: vi.fn(),
  respondToEvent: vi.fn(),
}))
vi.mock('./calendar-api', () => api)
vi.mock('@/i18n/provider', () => ({
  useI18n: () => ({ lang: 'en', t: (key: string) => key, formatError: () => 'safe-error' }),
}))

const calendar = {
  id: 'a',
  name: 'Personal',
  color: '#2563eb',
  timeZone: 'America/New_York',
  isDefault: true,
  myRights: {
    mayReadItems: true,
    mayWriteAll: true,
    mayWriteOwn: true,
    mayRSVP: true,
    mayDelete: true,
  },
}
const event: CalendarEvent = {
  id: 'e',
  baseEventId: null,
  title: 'Meeting',
  description: '',
  start: '2026-03-08T09:00:00',
  duration: 'PT1H',
  timeZone: 'America/New_York',
  showWithoutTime: false,
  isOrigin: true,
  utcStart: '2026-03-08T13:00:00Z',
  utcEnd: '2026-03-08T14:00:00Z',
  calendarIds: { a: true },
}
let root: Root | undefined
let client: QueryClient | undefined

function setInput(input: HTMLInputElement, value: string) {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value)
  input.dispatchEvent(new Event('input', { bubbles: true }))
}
async function chooseZone(container: HTMLElement, value: string) {
  await act(async () => container.querySelector<HTMLButtonElement>('#calendar-zone')!.click())
  const option = [...document.querySelectorAll<HTMLElement>('[cmdk-item]')].find(
    (item) => item.textContent === value,
  )
  expect(option).toBeDefined()
  await act(async () => option!.click())
}
async function mount() {
  const container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
  client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  await act(async () =>
    root!.render(
      <QueryClientProvider client={client!}>
        <CalendarPage />
      </QueryClientProvider>,
    ),
  )
  // Query notifications are asynchronous; bounded fake-clock advancement is not a readiness loop.
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1)
  })
  return container
}
beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-03-08T14:00:00Z'))
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  for (const mock of Object.values(api)) mock.mockReset()
  api.listCalendars.mockResolvedValue([calendar])
  api.listEvents.mockResolvedValue([event])
  api.getEvent.mockResolvedValue(event)
  api.createEvent.mockResolvedValue({ id: 'new' })
})
afterEach(async () => {
  if (root) await act(async () => root!.unmount())
  root = undefined
  client?.clear()
  document.body.innerHTML = ''
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('calendar civil dates and native instants', () => {
  it('places overlapping timed meetings in separate lanes in the selected zone', async () => {
    const later = {
      ...event,
      id: 'later',
      title: 'Later',
      utcStart: '2026-03-08T13:30:00Z',
      utcEnd: '2026-03-08T14:30:00Z',
    }
    api.listEvents.mockResolvedValue([event, later])
    const container = await mount()
    await chooseZone(container, 'America/New_York')
    await act(async () => {
      ;[...container.querySelectorAll('button')]
        .find((button) => button.textContent === 'calendar.day')!
        .click()
      await vi.advanceTimersByTimeAsync(1)
    })
    const day = container.querySelector('[aria-label="2026-03-08"]')!
    const first = [...day.querySelectorAll('button')].find((button) =>
      button.textContent?.includes('Meeting'),
    )!
    const second = [...day.querySelectorAll('button')].find((button) =>
      button.textContent?.includes('Later'),
    )!
    expect([first.style.top, first.style.height, first.style.left, first.style.width]).toEqual([
      '512px',
      '64px',
      '0%',
      '50%',
    ])
    expect([second.style.top, second.style.height, second.style.left, second.style.width]).toEqual([
      '544px',
      '64px',
      '50%',
      '50%',
    ])
    expect(first.parentElement).toBe(day)
    await act(async () => {
      ;[...container.querySelectorAll('button')]
        .find((button) => button.textContent === 'calendar.week')!
        .click()
    })
    const gutter = container.querySelector<HTMLElement>('[data-calendar-gutter]')!
    expect(container.querySelectorAll('[data-calendar-gutter]')).toHaveLength(1)
    expect(gutter.parentElement?.style.gridTemplateColumns).toBe('3.5rem repeat(7, minmax(0, 1fr))')
    expect(
      container.querySelector('[aria-label="2026-03-08"]')?.querySelector('[data-calendar-slot]'),
    ).toBeNull()
  })
  it('renders elapsed-hour slots and event positions across Berlin DST transitions', async () => {
    api.listEvents.mockResolvedValue([
      {
        ...event,
        title: 'Repeated hour',
        utcStart: '2026-10-25T00:30:00Z',
        utcEnd: '2026-10-25T01:30:00Z',
      },
    ])
    const container = await mount()
    await chooseZone(container, 'Europe/Berlin')
    await act(async () => {
      setInput(container.querySelector('#calendar-date')!, '2026-10-25')
      ;[...container.querySelectorAll('button')]
        .find((button) => button.textContent === 'calendar.day')!
        .click()
    })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1)
    })
    let day = container.querySelector<HTMLElement>('[aria-label="2026-10-25"]')!
    let labels = [...container.querySelectorAll('[data-calendar-gutter] [data-calendar-slot]')].map(
      (slot) => slot.textContent!,
    )
    expect(day.dataset.slotCount).toBe('25')
    expect(labels).toHaveLength(25)
    expect(labels.filter((label) => label.startsWith('02:00'))).toEqual([
      '02:00 GMT+2',
      '02:00 GMT+1',
    ])
    const meeting = [...day.querySelectorAll('button')].find((button) =>
      button.textContent?.includes('Repeated hour'),
    )!
    expect([meeting.style.top, meeting.style.height]).toEqual(['160px', '64px'])
    expect(day.style.height).toBe('1600px')

    api.listEvents.mockResolvedValue([
      {
        ...event,
        title: 'After jump',
        utcStart: '2026-03-29T01:30:00Z',
        utcEnd: '2026-03-29T02:30:00Z',
      },
    ])
    await act(async () => {
      setInput(container.querySelector('#calendar-date')!, '2026-03-29')
    })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1)
    })
    day = container.querySelector<HTMLElement>('[aria-label="2026-03-29"]')!
    labels = [...container.querySelectorAll('[data-calendar-gutter] [data-calendar-slot]')].map(
      (slot) => slot.textContent!,
    )
    expect(day.dataset.slotCount).toBe('23')
    expect(labels).toHaveLength(23)
    expect(labels.some((label) => label.startsWith('02:00'))).toBe(false)
    expect(day.style.height).toBe('1472px')
    const afterJump = [...day.querySelectorAll('button')].find((button) =>
      button.textContent?.includes('After jump'),
    )!
    expect([afterJump.style.top, afterJump.style.height]).toEqual(['160px', '64px'])
    await act(async () => {
      ;[...container.querySelectorAll('button')]
        .find((button) => button.textContent === 'calendar.week')!
        .click()
    })
    expect(
      container.querySelector('[aria-label="2026-03-29"]')?.getAttribute('data-slot-count'),
    ).toBe('23')
    expect(
      container.querySelector('[data-calendar-gutter]')?.getAttribute('data-calendar-gutter'),
    ).toBe('2026-03-29')
    expect(container.querySelectorAll('[data-calendar-gutter] [data-calendar-slot]')).toHaveLength(
      23,
    )
  })
  it.each([
    ['America/Sao_Paulo', '2018-11-04', 23, ['01:00 GMT-2']],
    ['America/Havana', '2020-11-01', 25, ['00:00 GMT-4', '00:00 GMT-5']],
  ])('resolves skipped or repeated midnight in %s', async (zone, date, count, firstLabels) => {
    const container = await mount()
    await chooseZone(container, zone)
    await act(async () => {
      setInput(container.querySelector('#calendar-date')!, date)
      ;[...container.querySelectorAll('button')]
        .find((button) => button.textContent === 'calendar.day')!
        .click()
    })
    const day = container.querySelector(`[aria-label="${date}"]`)!
    const labels = [
      ...container.querySelectorAll('[data-calendar-gutter] [data-calendar-slot]'),
    ].map((slot) => slot.textContent!)
    expect(day.getAttribute('data-slot-count')).toBe(String(count))
    expect(labels).toHaveLength(count)
    if (zone === 'America/Havana') expect(labels.slice(0, 2)).toEqual(firstLabels)
    else expect(labels[0]).toBe(firstLabels[0])
  })
  it('uses native wall-time windows across DST and leap days', async () => {
    const container = await mount()
    const click = async (key: string) =>
      act(async () =>
        [...container.querySelectorAll('button')]
          .find((button) => button.textContent === key)!
          .click(),
      )
    await click('calendar.week')
    expect(api.listEvents).toHaveBeenLastCalledWith(
      expect.objectContaining({ after: '2026-03-02T00:00:00', before: '2026-03-09T00:00:00' }),
    )
    await act(async () => setInput(container.querySelector('#calendar-date')!, '2028-02-28'))
    await click('calendar.day')
    await click('calendar.next')
    expect(api.listEvents).toHaveBeenLastCalledWith(
      expect.objectContaining({ after: '2028-02-29T00:00:00', before: '2028-03-01T00:00:00' }),
    )
    await act(async () => setInput(container.querySelector('#calendar-date')!, '2026-11-01'))
    expect(api.listEvents).toHaveBeenLastCalledWith(
      expect.objectContaining({ after: '2026-11-01T00:00:00', before: '2026-11-02T00:00:00' }),
    )
  })
  it('places UTC instants on the selected civil day with exclusive midnight ends', async () => {
    api.listEvents.mockResolvedValue([
      { ...event, utcStart: '2026-03-09T00:30:00Z', utcEnd: '2026-03-09T04:00:00Z' },
    ])
    const container = await mount()
    await chooseZone(container, 'America/New_York')
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1)
    })
    expect(container.querySelector('[aria-label="2026-03-08"]')?.textContent).toContain('Meeting')
    expect(container.querySelector('[aria-label="2026-03-09"]')?.textContent).not.toContain(
      'Meeting',
    )
  })
  it('all-day dates span calendar days without timezone conversion', async () => {
    api.listEvents.mockResolvedValue([
      {
        ...event,
        start: '2026-03-08T00:00:00',
        duration: 'P2D',
        showWithoutTime: true,
      },
    ])
    const container = await mount()
    await chooseZone(container, 'Pacific/Honolulu')
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1)
    })
    expect(container.querySelector('[aria-label="2026-03-08"]')?.textContent).toContain('Meeting')
    expect(container.querySelector('[aria-label="2026-03-09"]')?.textContent).toContain('Meeting')
    expect(container.querySelector('[aria-label="2026-03-10"]')?.textContent).not.toContain(
      'Meeting',
    )
  })
})

describe('CalendarPage', () => {
  it('recovers a failed calendar list through Retry before enabling its event read', async () => {
    api.listCalendars.mockRejectedValue(new Error('offline'))
    const container = await mount()
    const retry = [...container.querySelectorAll('button')].find(
      (button) => button.textContent === 'common.retry',
    )
    expect(retry).toBeDefined()
    expect(retry!.type).toBe('button')
    expect(api.listCalendars).toHaveBeenCalledTimes(1)
    expect(api.listEvents).not.toHaveBeenCalled()
    api.listCalendars.mockResolvedValue([calendar])
    await act(async () => {
      retry!.click()
      await vi.advanceTimersByTimeAsync(2)
    })
    expect(api.listCalendars).toHaveBeenCalledTimes(2)
    expect(api.listEvents).toHaveBeenCalledTimes(1)
    expect(container.textContent).toContain('Meeting')
    expect(container.querySelector('[role="alert"]')).toBeNull()
    for (const method of [api.createEvent, api.updateEvent, api.deleteEvent, api.createCalendar])
      expect(method).not.toHaveBeenCalled()
  })
  it('retries only a failed event read and preserves the current window and cached calendar', async () => {
    api.listEvents.mockRejectedValue(new Error('offline'))
    const container = await mount()
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1)
    })
    const retry = [...container.querySelectorAll('button')].find(
      (button) => button.textContent === 'common.retry',
    )
    expect(retry).toBeDefined()
    const window = api.listEvents.mock.calls[0][0]
    api.listEvents.mockResolvedValue([event])
    await act(async () => {
      retry!.click()
      await vi.advanceTimersByTimeAsync(1)
    })
    expect(api.listCalendars).toHaveBeenCalledTimes(1)
    expect(api.listEvents).toHaveBeenCalledTimes(2)
    expect(api.listEvents).toHaveBeenLastCalledWith(window)
    expect(container.textContent).toContain('Meeting')
    expect(container.querySelector('[role="alert"]')).toBeNull()
  })
  it('does not assert missing calendars after a failed list read', async () => {
    api.listCalendars.mockRejectedValue(new Error('offline'))
    const container = await mount()
    expect(container.querySelector('[role="alert"]')?.textContent).toContain('safe-error')
    expect(container.textContent).not.toContain('calendar.noCalendars')
    expect(container.textContent).not.toContain('calendar.noEvents')
    expect(api.listEvents).not.toHaveBeenCalled()
  })
  it('asserts missing calendars only after a successful empty list', async () => {
    api.listCalendars.mockResolvedValue([])
    const container = await mount()
    expect(container.textContent).toContain('calendar.noCalendars')
    expect(container.textContent).not.toContain('calendar.noEvents')
    expect(api.listEvents).not.toHaveBeenCalled()
  })
  it('hides a cached empty event assertion when its refresh fails', async () => {
    api.listEvents.mockResolvedValue([])
    const container = await mount()
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1)
    })
    expect(container.textContent).toContain('calendar.noEvents')
    api.listEvents.mockRejectedValue(new Error('offline'))
    await act(async () => {
      await client!.invalidateQueries({ queryKey: ['mail-user', 'calendar', 'events'] })
      await vi.advanceTimersByTimeAsync(1)
    })
    expect(container.querySelector('[role="alert"]')?.textContent).toContain('safe-error')
    expect(container.textContent).not.toContain('calendar.noEvents')
  })
  it('starts a constrained viewport with a readable agenda rather than offscreen month columns', async () => {
    vi.stubGlobal(
      'matchMedia',
      vi.fn(() => ({ matches: true })),
    )
    const container = await mount()
    const agenda = [...container.querySelectorAll('button')].find(
      (button) => button.textContent === 'calendar.agenda',
    )!
    expect(agenda.getAttribute('aria-pressed')).toBe('true')
    expect(container.querySelector('[aria-label="2026-03-08"]')?.textContent).toContain('Meeting')
    expect(container.querySelectorAll('h2')).toHaveLength(1)
  })
  it('puts every protected calendar query under the logout-erasure namespace', async () => {
    await mount()
    const queries = client!.getQueryCache().getAll()
    expect(queries.length).toBeGreaterThanOrEqual(2)
    for (const query of queries) expect(query.queryKey[0]).toBe('mail-user')
    await act(async () => root!.unmount())
    root = undefined
    await client!.cancelQueries({ queryKey: ['mail-user'] })
    client!.removeQueries({ queryKey: ['mail-user'] })
    expect(client!.getQueryCache().getAll()).toHaveLength(0)
  })
  it('loads native expanded events with no account selector and switches views', async () => {
    const container = await mount()
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1)
    })
    expect(api.listEvents).toHaveBeenCalledWith(
      expect.objectContaining({ calendar_id: 'a', time_zone: expect.any(String) }),
    )
    expect(api.listEvents.mock.calls[0][0]).not.toHaveProperty('accountId')
    expect(container.textContent).toContain('Meeting')
    const day = [...container.querySelectorAll('button')].find(
      (button) => button.textContent === 'calendar.day',
    )!
    await act(async () => day.click())
    expect(api.listEvents).toHaveBeenLastCalledWith(
      expect.objectContaining({ after: '2026-03-08T00:00:00', before: '2026-03-09T00:00:00' }),
    )
    expect(day.getAttribute('aria-pressed')).toBe('true')
  })
  it('creates an all-day event with whole-day duration and safe scheduling input', async () => {
    const container = await mount()
    await act(async () =>
      [...container.querySelectorAll('button')]
        .find((button) => button.textContent === 'calendar.newEvent')!
        .click(),
    )
    await act(async () => {
      setInput(document.querySelector('#event-title')!, 'Day off')
      document.querySelector<HTMLInputElement>('[role="dialog"] input[type="checkbox"]')!.click()
    })
    await act(async () =>
      document.querySelector<HTMLFormElement>('[role="dialog"] form')!.requestSubmit(),
    )
    expect(api.createEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        title: 'Day off',
        all_day: true,
        start: '2026-03-08T00:00:00',
        duration_minutes: 1440,
      }),
    )
    expect(api.createEvent.mock.calls[0][0]).not.toHaveProperty('organizerCalendarAddress')
  })
  it('steps event fields within their limits without submitting the form', async () => {
    const container = await mount()
    await act(async () =>
      [...container.querySelectorAll('button')]
        .find((button) => button.textContent === 'calendar.newEvent')!
        .click(),
    )
    const dialog = document.querySelector('[role="dialog"]')!
    const duration = dialog.querySelector<HTMLInputElement>('#event-duration')!
    const decreaseDuration = dialog.querySelector<HTMLButtonElement>(
      'button[aria-controls="event-duration"][aria-label="common.decreaseNumber"]',
    )!
    const increaseDuration = dialog.querySelector<HTMLButtonElement>(
      'button[aria-controls="event-duration"][aria-label="common.increaseNumber"]',
    )!
    await act(async () => {
      setInput(dialog.querySelector('#event-title')!, 'Two recurring days')
      dialog.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click()
    })
    expect(duration.valueAsNumber).toBe(1)
    expect(decreaseDuration.disabled).toBe(true)
    await act(async () => increaseDuration.click())
    expect(duration.valueAsNumber).toBe(2)

    const recurrence = dialog.querySelector<HTMLButtonElement>('#event-recurrence')!
    const scrollIntoView = Element.prototype.scrollIntoView
    Element.prototype.scrollIntoView = () => undefined
    try {
      await act(async () =>
        recurrence.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true })),
      )
      const daily = [...document.querySelectorAll<HTMLElement>('[role="option"]')].find(
        (option) => option.textContent === 'calendar.daily',
      )
      expect(daily).toBeDefined()
      await act(async () => daily!.click())
    } finally {
      Element.prototype.scrollIntoView = scrollIntoView
    }
    const count = dialog.querySelector<HTMLInputElement>('#event-count')!
    const increaseCount = dialog.querySelector<HTMLButtonElement>(
      'button[aria-controls="event-count"][aria-label="common.increaseNumber"]',
    )!
    await act(async () => setInput(count, '999'))
    await act(async () => increaseCount.click())
    expect(count.valueAsNumber).toBe(1000)
    expect(increaseCount.disabled).toBe(true)
    expect(api.createEvent).not.toHaveBeenCalled()

    await act(async () => dialog.querySelector<HTMLFormElement>('form')!.requestSubmit())
    expect(api.createEvent).toHaveBeenCalledOnce()
    expect(api.createEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        all_day: true,
        duration_minutes: 2880,
        recurrence: { frequency: 'daily', interval: 1, count: 1000 },
      }),
    )
  })
  it('defaults a new event to no recurrence and no reminder', async () => {
    const container = await mount()
    await act(async () =>
      [...container.querySelectorAll('button')]
        .find((button) => button.textContent === 'calendar.newEvent')!
        .click(),
    )
    expect(document.querySelector('#event-recurrence')?.textContent).toBe('calendar.none')
    expect(document.querySelector('#event-alert')?.textContent).toBe('calendar.none')
    await act(async () => setInput(document.querySelector('#event-title')!, 'Standup'))
    await act(async () =>
      document.querySelector<HTMLFormElement>('[role="dialog"] form')!.requestSubmit(),
    )
    expect(api.createEvent).toHaveBeenCalledWith(
      expect.objectContaining({ recurrence: null, clear_recurrence: true, alert_minutes: 0 }),
    )
  })
  it('resolves the base series for editing instead of patching an expanded occurrence', async () => {
    api.listEvents.mockResolvedValue([{ ...event, id: 'instance', baseEventId: 'e' }])
    const container = await mount()
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1)
    })
    await act(async () =>
      [...container.querySelectorAll('button')]
        .find((button) => button.textContent === 'common.edit')!
        .click(),
    )
    expect(api.getEvent).toHaveBeenCalledWith('e')
    // Participants are not editable through the panel; the note states that they are kept.
    expect(document.querySelector('#event-attendees')).toBeNull()
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain(
      'calendar.attendeesPreserved',
    )
    await act(async () =>
      document.querySelector<HTMLFormElement>('[role="dialog"] form')!.requestSubmit(),
    )
    expect(api.updateEvent).toHaveBeenCalledWith(
      'e',
      expect.objectContaining({ recurrence: null, alert_minutes: null, attendees: null }),
    )
  })
  it('does not offer organizer editing for received invitations', async () => {
    api.listEvents.mockResolvedValue([{ ...event, isOrigin: false }])
    const container = await mount()
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1)
    })
    expect(container.textContent).toContain('calendar.accepted')
    expect(
      [...container.querySelectorAll('button')].some(
        (button) => button.textContent === 'common.edit',
      ),
    ).toBe(false)
    expect(
      [...container.querySelectorAll('button')].some(
        (button) => button.textContent === 'common.delete',
      ),
    ).toBe(false)
    await act(async () =>
      [...container.querySelectorAll('button')]
        .find((button) => button.textContent === 'calendar.day')!
        .click(),
    )
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1)
    })
    await act(async () =>
      [...container.querySelectorAll('button')]
        .find((button) => button.textContent?.includes('Meeting'))!
        .click(),
    )
    const dialog = document.querySelector('[role="dialog"]')!
    expect(dialog.textContent).not.toContain('common.edit')
    expect(dialog.textContent).not.toContain('common.delete')
  })
})
