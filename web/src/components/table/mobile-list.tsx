import type { ReactNode } from 'react'

import { useI18n } from '@/i18n/provider'

/**
 * Phone-width presentation for a dense table. The table itself stays the desktop
 * view; this list gives every record one readable block instead of a horizontal
 * scroll region that hides columns and actions off-screen.
 */
export function MobileList({ children }: { children: ReactNode }) {
  return (
    <ul className="flex flex-col divide-y overflow-hidden rounded-md border bg-card lg:hidden">
      {children}
    </ul>
  )
}

export function MobileListEmpty({ message }: { message?: ReactNode }) {
  const { t } = useI18n()
  return (
    <div className="rounded-md border px-4 py-8 text-center text-sm text-muted-foreground lg:hidden">
      <p>{message ?? t('common.noOptions')}</p>
      <p className="mt-1 text-xs">{t('common.emptyHint')}</p>
    </div>
  )
}
