import { useLocation, useNavigate, useRouter } from '@tanstack/react-router'
import { useEffect, useRef, useState, type MouseEvent } from 'react'
import { toast } from 'sonner'

import type { TableQuery } from '@/api/endpoints'
import { useI18n } from '@/i18n/provider'
import { pageSize } from './pagination'
import { tableSearch } from './search-params'

declare module '@tanstack/react-router' {
  interface HistoryState {
    mailboxFrom?: string
    mailboxReturn?: string
  }
}

interface Visit {
  key: string
  search: TableQuery
  id: string
  index: number
  offset: number
  left: number
}

// History carries only the entry key. A reload or another tab has no matching visit.
const visits = new WeakMap<object, Visit>()

function viewport(link: HTMLAnchorElement) {
  const region = link.closest<HTMLElement>('ul, [data-slot="table-scroll"]')
  if (!region) return
  const box = region.getBoundingClientRect()
  const header = region.querySelector('thead')?.getBoundingClientRect()
  return {
    region,
    top: Math.max(0, header?.bottom ?? box.top, box.top) + 4,
    bottom: Math.min(window.innerHeight, box.bottom) - 4,
    left: Math.max(0, box.left) + 4,
    right: Math.min(window.innerWidth, box.right) - 4,
  }
}

export function useMailboxLinks(search: TableQuery) {
  const router = useRouter()
  const key = useLocation({ select: (location) => location.state.__TSR_key })
  return (id: string, index: number) => ({
    'data-mailbox-id': id,
    state: { mailboxFrom: key },
    onClick(event: MouseEvent<HTMLAnchorElement>) {
      if (!key || event.defaultPrevented || event.button !== 0) return
      if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return
      const view = viewport(event.currentTarget)
      if (!view) return
      const box = event.currentTarget.getBoundingClientRect()
      const visit = {
        key,
        search: tableSearch({ ...search }),
        id,
        index,
        offset: box.top - view.top,
        left: box.left - view.left,
      }
      visits.set(router, visit)
      const off = router.subscribe('onBeforeNavigate', ({ toLocation }) => {
        const state = toLocation.state
        if (state.mailboxFrom === key) return
        off()
        if (state.__TSR_key === key || state.mailboxReturn === key) return
        if (visits.get(router) === visit) visits.delete(router)
      })
    },
  })
}

export function useMailboxBack(id: string) {
  const router = useRouter()
  const from = useLocation({ select: (location) => location.state.mailboxFrom })
  const saved = visits.get(router)
  const visit = saved?.id === id && saved.key === from ? saved : undefined
  return {
    to: '/mailboxes' as const,
    search: visit?.search ?? {},
    state: { mailboxReturn: visit?.key },
  }
}

function showLink(link: HTMLAnchorElement, visit: Visit) {
  const view = viewport(link)
  if (!view) return false
  const box = link.getBoundingClientRect()
  const height = view.bottom - view.top - box.height
  const width = view.right - view.left - box.width
  if (height < 0 || width < 0) return false
  view.region.scrollTop += box.top - view.top - Math.max(0, Math.min(visit.offset, height))
  view.region.scrollLeft += box.left - view.left - Math.max(0, Math.min(visit.left, width))
  link.focus({ preventScroll: true })
  return document.activeElement === link
}

export function useMailboxReturn(search: TableQuery, total: number | undefined) {
  const router = useRouter()
  const navigate = useNavigate()
  const { t } = useI18n()
  const root = useRef<HTMLDivElement>(null)
  const [initial] = useState(() => {
    const visit = visits.get(router)
    const state = router.state.location.state
    if (visit && (state.__TSR_key === visit.key || state.mailboxReturn === visit.key)) {
      return visit
    }
  })
  const pending = useRef(initial)

  useEffect(() => {
    if (!initial) return
    if (visits.get(router) === initial) visits.delete(router)
    const cancel = () => {
      pending.current = undefined
    }
    const events = ['keydown', 'pointerdown', 'wheel', 'input', 'focusin']
    for (const event of events) document.addEventListener(event, cancel, true)
    return () => {
      for (const event of events) document.removeEventListener(event, cancel, true)
    }
  }, [initial, router])

  useEffect(() => {
    const visit = pending.current
    if (!visit) return
    if (JSON.stringify(visit.search) !== JSON.stringify(tableSearch({ ...search }))) {
      pending.current = undefined
      return
    }
    if (total === undefined) return
    const frame = requestAnimationFrame(() => {
      const page = root.current
      if (!page || pending.current !== visit) return
      const size = pageSize(search.per_page)
      const last = Math.max(0, Math.ceil(total / size) - 1)
      if ((search.page ?? 0) > last) {
        const next = { ...visit.search, page: last || undefined }
        pending.current = { ...visit, search: next, index: size - 1 }
        void navigate({ to: '/mailboxes', search: next, replace: true })
        return
      }
      pending.current = undefined
      const links = [...page.querySelectorAll<HTMLAnchorElement>('a[data-mailbox-id]')].filter(
        (link) => link.getBoundingClientRect().height > 0,
      )
      const match = links.find((link) => link.dataset.mailboxId === visit.id)
      const target = match ?? links[Math.min(visit.index, links.length - 1)]
      if (target && showLink(target, visit)) {
        if (!match) toast.info(t('mailboxes.returnNeighbor'))
        return
      }
      const heading = page.querySelector('h1')
      if (heading) {
        heading.tabIndex = -1
        heading.focus()
        toast.info(t('mailboxes.returnHeading'))
      }
    })
    return () => cancelAnimationFrame(frame)
  }, [navigate, search, t, total])

  return root
}
