import { useLayoutEffect, useState } from 'react'
import { useRouter } from '@tanstack/react-router'

type Position = { id: string | null; index: number; top: number }
type Place = {
  folder: string | null
  page: number
  search: string
  selected: string | null
  position: Position | null
  fromList: boolean
  missing: boolean
}

type History = ReturnType<typeof useRouter>['history']
const empty: Place = {
  folder: null,
  page: 0,
  search: '',
  selected: null,
  position: null,
  fromList: false,
  missing: false,
}

function objectId(value: unknown) {
  return typeof value === 'string' &&
    value.length > 0 &&
    !/\p{Cc}/u.test(value) &&
    new TextEncoder().encode(value).length <= 512
    ? value
    : null
}

function read(location: History['location'], owner: string, perPage: number): Place {
  const { mailReading } = location.state as { mailReading?: Record<string, unknown> }
  if (mailReading && mailReading.owner !== owner) return empty
  const params = new URLSearchParams(location.search)
  const folder = objectId(params.get('folder'))
  const search = typeof mailReading?.search === 'string' ? mailReading.search : ''
  if (mailReading && mailReading.perPage !== perPage) return { ...empty, folder, search }
  const number = Number(params.get('page'))
  const page = Number.isSafeInteger(number) && number > 0 && number <= 4294967295 ? number - 1 : 0
  const selected = objectId(params.get('message'))
  const saved = mailReading?.position as Partial<Position> | undefined
  const position =
    saved && typeof saved.index === 'number' && typeof saved.top === 'number'
      ? { id: objectId(saved.id), index: Math.max(0, saved.index), top: Math.max(0, saved.top) }
      : null
  return {
    folder,
    page,
    selected,
    search,
    position,
    fromList: !!selected && !!position && mailReading?.fromList === true,
    missing: mailReading?.missing === true,
  }
}

export function useMailHistory(owner: string, perPage: number) {
  const { history } = useRouter()
  const [path] = useState(() => history.location.pathname)
  const [place, setPlace] = useState(() => read(history.location, owner, perPage))

  useLayoutEffect(() => {
    return history.subscribe(({ action, location }) => {
      if (action.type === 'PUSH' || action.type === 'REPLACE' || location.pathname !== path) return
      const next = read(location, owner, perPage)
      setPlace((current) => {
        // A second row replaces the reader entry. Back still targets the last row read.
        if (
          current.fromList &&
          !next.selected &&
          next.position &&
          current.folder === next.folder &&
          current.page === next.page &&
          current.search === next.search
        ) {
          return { ...next, position: current.position, missing: current.missing }
        }
        return next
      })
    })
  }, [history, owner, path, perPage])

  useLayoutEffect(() => {
    if (history.location.pathname !== path) return
    if (!place.selected && place.fromList && history.canGoBack()) {
      history.back()
      return
    }
    function write(value: Place, push: boolean) {
      const params = new URLSearchParams()
      const folder = objectId(value.folder)
      const message = objectId(value.selected)
      if (folder) params.set('folder', folder)
      if (value.page) params.set('page', String(value.page + 1))
      if (message) params.set('message', message)
      const href = path + (params.size ? `?${params}` : '') + history.location.hash
      const mailReading = {
        owner,
        perPage,
        search: value.search,
        position: value.position,
        fromList: value.fromList,
        missing: value.missing,
      }
      if (push) history.push(href, { mailReading })
      else history.replace(href, { ...history.location.state, mailReading })
      // Browser history batches writes. Commit the list entry before pushing its reader.
      history.flush()
    }
    const opening = place.fromList && !new URLSearchParams(history.location.search).has('message')
    if (opening) write({ ...place, selected: null, fromList: false }, false)
    write(place, opening)
  }, [history, owner, path, perPage, place])

  function list(folder: string | null, search: string, page = 0) {
    setPlace({ ...empty, folder, search, page })
  }

  function open(folder: string | null, position: Position) {
    setPlace({
      ...place,
      folder,
      position,
      selected: position.id,
      fromList: !place.selected || place.fromList,
      missing: false,
    })
  }

  function dismiss(id: string | null, missing = false) {
    setPlace((current) => {
      if (!id || current.selected !== id) return current
      return {
        ...current,
        selected: null,
        fromList: current.fromList && history.canGoBack(),
        missing,
        position: current.position ?? { id: null, index: 0, top: 0 },
      }
    })
  }

  function close() {
    if (place.fromList && history.canGoBack()) history.back()
    else dismiss(place.selected)
  }

  return { place, setPlace, list, open, close, dismiss }
}
