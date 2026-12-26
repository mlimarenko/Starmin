import { useQuery } from '@tanstack/react-query'
import { BookText, GitBranch } from 'lucide-react'
import { version } from '../../package.json'
import type { ReleaseUpdate } from '@/api/generated/types.gen'
import { useI18n } from '@/i18n/provider'

const repository = 'https://github.com/mlimarenko/Starmin'
const linkClass =
  'control-focus inline-flex min-h-6 items-center gap-1 rounded px-1.5 hover:text-foreground pointer-coarse:min-h-11'

export function AppFooter({
  check,
  apiUrl,
}: {
  check: (signal: AbortSignal) => Promise<ReleaseUpdate>
  apiUrl?: string
}) {
  const { t } = useI18n()
  const { data, isError } = useQuery({
    queryKey: ['release-update'],
    queryFn: ({ signal }) => check(signal),
    staleTime: 60 * 60 * 1000,
    retry: false,
  })
  const latest = data?.status === 'update_available' ? data.latest_version : null
  const unavailable = isError || data?.status === 'unavailable'
  return (
    <footer className="flex min-h-8 shrink-0 flex-wrap items-center justify-center gap-x-2 gap-y-0.5 border-t px-3 pt-0.5 pb-[max(0.125rem,env(safe-area-inset-bottom))] text-xs text-muted-foreground">
      <span
        aria-live="polite"
        className="inline-flex flex-wrap items-center justify-center gap-x-2 tabular-nums"
      >
        <span title={unavailable ? t('footer.unavailable') : undefined}>
          v{data?.current_version ?? version}
        </span>
        {latest && (
          <>
            <span aria-hidden>·</span>
            <a
              className={`${linkClass} font-medium text-foreground hover:underline`}
              href={`${repository}/releases/latest`}
              target="_blank"
              rel="noreferrer"
            >
              {t('footer.update', { version: `v${latest}` })}
            </a>
          </>
        )}
      </span>
      <span aria-hidden className={latest ? 'max-sm:hidden' : undefined}>
        ·
      </span>
      <span
        className={`inline-flex flex-wrap items-center justify-center gap-x-2 ${latest ? 'max-sm:basis-full' : ''}`}
      >
        <a className={linkClass} href={repository} target="_blank" rel="noreferrer">
          <GitBranch className="size-3" aria-hidden />
          GitHub
        </a>
        <span aria-hidden>·</span>
        <a
          className={linkClass}
          href={apiUrl ?? `${repository}/blob/main/backend/openapi-user.yaml`}
          target="_blank"
          rel="noreferrer"
        >
          <BookText className="size-3" aria-hidden />
          {t('footer.api')}
        </a>
      </span>
    </footer>
  )
}
