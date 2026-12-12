import * as React from 'react'
import { cn } from 'cn'

export interface ActionGroupProps extends React.ComponentProps<'div'> {
  align?: 'start' | 'end'
}

/** Actions wrap instead of shrinking, so every label and focus ring stays whole. */
function ActionGroup({ align = 'start', className, ...props }: ActionGroupProps) {
  return (
    <div
      data-slot="action-group"
      data-align={align}
      className={cn(
        'flex min-w-0 flex-wrap items-center gap-2',
        align === 'end' && 'justify-end',
        className,
      )}
      {...props}
    />
  )
}

export { ActionGroup }
