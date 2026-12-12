import type { ReactNode } from 'react'

import { cn } from 'cn'

import { ActionGroup } from '@/components/ui/action-group'

interface PageHeaderProps {
  /** Page title; a record's own address or name stands in for a generic label. */
  title: ReactNode
  /** One short line explaining the screen; omit it when the title is self-evident. */
  description?: ReactNode
  /** Page-level actions. They wrap under the title instead of shrinking or moving off-screen. */
  actions?: ReactNode
  /** Status or type markers shown next to the title, e.g. a lock badge. */
  badges?: ReactNode
  /** Extra classes for the title element, e.g. a break rule for a long identifier. */
  titleClassName?: string
  className?: string
}

/**
 * The single page-title composition for the administration surface: a 24/32 title,
 * an optional 14/20 hint and a wrapping action group. It keeps the long record
 * titles of detail pages inside the viewport and never hides an action at 320px.
 */
export function PageHeader({
  title,
  description,
  actions,
  badges,
  titleClassName,
  className,
}: PageHeaderProps) {
  return (
    <header
      data-slot="page-header"
      className={cn(
        'flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-2',
        className,
      )}
    >
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <h1
            className={cn(
              'min-w-0 text-2xl leading-8 font-semibold tracking-tight break-words',
              titleClassName,
            )}
          >
            {title}
          </h1>
          {badges}
        </div>
        {description ? (
          <p className="max-w-3xl text-sm break-words text-muted-foreground">{description}</p>
        ) : null}
      </div>
      {actions ? (
        <ActionGroup align="end" className="shrink-0">
          {actions}
        </ActionGroup>
      ) : null}
    </header>
  )
}
