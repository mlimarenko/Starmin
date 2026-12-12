import type { SettingsView } from '@/api/endpoints'
import { LocalDataTable } from '@/components/table/controls'
import { useI18n } from '@/i18n/provider'

export function ServerListeners({ data }: { data: SettingsView }) {
  const { t } = useI18n()
  return (
    <section className="flex min-w-0 flex-col gap-4">
      <div className="flex flex-col gap-1">
        <h2 className="text-base font-semibold">{t('server.listeners')}</h2>
        <p className="text-sm text-muted-foreground">{t('server.listenersHint')}</p>
      </div>
      <LocalDataTable
        data={data.listeners.map((listener, index) => ({ ...listener, rowKey: String(index) }))}
        rowKey={(listener) => listener.rowKey}
        emptyMessage={t('server.noListeners')}
        columns={[
          { id: 'protocol', header: t('server.protocol') },
          {
            id: 'bindings',
            header: t('server.bindings'),
            dataType: 'string-array',
            accessor: (listener) => listener.bindings,
            cell: (listener) => <span className="break-all">{listener.bindings.join(', ')}</span>,
          },
          {
            id: 'use_tls',
            header: t('server.tls'),
            className: 'hidden md:table-cell',
            dataType: 'boolean',
            filterLabel: (value) => t(value === 'true' ? 'common.yes' : 'common.no'),
          },
          {
            id: 'implicit_tls',
            header: t('server.implicitTls'),
            className: 'hidden lg:table-cell',
            dataType: 'boolean',
            filterLabel: (value) => t(value === 'true' ? 'common.yes' : 'common.no'),
          },
          {
            id: 'max_connections',
            header: t('server.maxConnections'),
            className: 'hidden xl:table-cell',
            dataType: 'number',
            cell: (listener) => listener.max_connections ?? t('common.none'),
          },
        ]}
        mobileRow={(listener) => (
          <div className="flex flex-col gap-1">
            <div className="flex items-start justify-between gap-2">
              <span className="font-medium">{listener.protocol}</span>
              <span className="text-xs text-muted-foreground">
                {t(listener.use_tls ? 'common.yes' : 'common.no')}
              </span>
            </div>
            <span className="text-xs break-all text-muted-foreground">
              {listener.bindings.join(', ')}
            </span>
            <span className="text-xs text-muted-foreground">
              {t('server.implicitTls')}: {t(listener.implicit_tls ? 'common.yes' : 'common.no')} ·{' '}
              {t('server.maxConnections')}: {listener.max_connections ?? t('common.none')}
            </span>
          </div>
        )}
      />
    </section>
  )
}
