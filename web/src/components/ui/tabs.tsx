'use client'

import * as React from 'react'
import { cn } from 'cn'
import { Tabs as TabsPrimitive } from 'radix-ui'

const segmentListClass =
  'flex items-center justify-center rounded-lg bg-muted p-0.5 text-muted-foreground'
const segmentClass =
  'control-focus focus-visible:-outline-offset-2 focus-visible:border-transparent relative inline-flex min-h-8 pointer-coarse:min-h-11 shrink-0 items-center justify-center gap-1.5 rounded-md border border-transparent px-2.5 py-1 text-sm font-medium whitespace-nowrap text-muted-foreground motion-safe:transition-colors hover:text-foreground data-[state=active]:bg-background data-[state=active]:text-foreground data-[state=active]:shadow-sm disabled:pointer-events-none disabled:opacity-50 dark:text-muted-foreground dark:hover:text-foreground dark:data-[state=active]:border-input dark:data-[state=active]:bg-input/30 dark:data-[state=active]:text-foreground [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*="size-"])]:size-4'

export function SegmentedControl<T extends string>({
  label,
  items,
  value,
  onChange,
}: {
  label: string
  items: readonly { value: T; label: string }[]
  value: T
  onChange: (value: T) => void
}) {
  return (
    <div role="group" aria-label={label} className={cn(segmentListClass, 'flex-wrap')}>
      {items.map((item) => (
        <button
          key={item.value}
          type="button"
          className={cn(segmentClass, 'flex-1')}
          aria-pressed={item.value === value}
          data-state={item.value === value ? 'active' : 'inactive'}
          onClick={() => onChange(item.value)}
        >
          {item.label}
        </button>
      ))}
    </div>
  )
}

/**
 * Tabs keep one selected place per context. The trigger strip scrolls on its
 * own so the selected tab, its focus ring and a neighbouring close button stay
 * fully visible on a 320px screen; the page never scrolls sideways.
 */
function Tabs({ className, ...props }: React.ComponentProps<typeof TabsPrimitive.Root>) {
  return (
    <TabsPrimitive.Root
      data-slot="tabs"
      className={cn('flex min-w-0 flex-col gap-2', className)}
      {...props}
    />
  )
}

function revealTab(viewport: HTMLDivElement, tab: HTMLElement) {
  const bounds = viewport.getBoundingClientRect()
  const item = tab.getBoundingClientRect()
  if (item.left < bounds.left) {
    viewport.scrollBy({ left: item.left - bounds.left, behavior: 'instant' })
  } else if (item.right > bounds.right) {
    viewport.scrollBy({ left: item.right - bounds.right, behavior: 'instant' })
  }
}

function TabsList({ className, ...props }: React.ComponentProps<typeof TabsPrimitive.List>) {
  const viewportRef = React.useRef<HTMLDivElement>(null)

  React.useEffect(() => {
    const viewport = viewportRef.current
    const list = viewport?.firstElementChild
    if (!viewport || !list) return
    const reveal = () => {
      const focused = viewport.ownerDocument.activeElement?.closest<HTMLElement>('[role="tab"]')
      const current =
        focused && list.contains(focused)
          ? focused
          : list.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')
      if (current) revealTab(viewport, current)
    }
    reveal()
    const resize = new ResizeObserver(reveal)
    resize.observe(viewport)
    resize.observe(list)
    const selection = new MutationObserver(reveal)
    selection.observe(list, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ['aria-selected', 'data-state'],
    })
    return () => {
      resize.disconnect()
      selection.disconnect()
    }
  }, [])

  return (
    <div
      ref={viewportRef}
      data-slot="tabs-strip"
      className="w-full min-w-0 overflow-x-auto overscroll-x-contain"
    >
      <TabsPrimitive.List
        data-slot="tabs-list"
        className={cn(segmentListClass, 'w-max min-w-full', className)}
        {...props}
      />
    </div>
  )
}

function TabsTrigger({
  className,
  onMouseDown,
  onKeyDown,
  onBlur,
  ...props
}: React.ComponentProps<typeof TabsPrimitive.Trigger>) {
  return (
    <TabsPrimitive.Trigger
      data-slot="tabs-trigger"
      className={cn(segmentClass, 'data-pointer-focus:focus-visible:outline-none', className)}
      // Radix calls focus() before native mouse focus, which can match :focus-visible.
      onMouseDown={(event) => {
        if (event.button === 0 && !event.ctrlKey) event.currentTarget.dataset.pointerFocus = ''
        onMouseDown?.(event)
      }}
      onKeyDown={(event) => {
        delete event.currentTarget.dataset.pointerFocus
        onKeyDown?.(event)
      }}
      onBlur={(event) => {
        delete event.currentTarget.dataset.pointerFocus
        onBlur?.(event)
      }}
      {...props}
    />
  )
}

function TabsContent({ className, ...props }: React.ComponentProps<typeof TabsPrimitive.Content>) {
  return (
    <TabsPrimitive.Content
      data-slot="tabs-content"
      className={cn('min-w-0 flex-1 text-sm outline-none', className)}
      {...props}
    />
  )
}

export { Tabs, TabsList, TabsTrigger, TabsContent }
