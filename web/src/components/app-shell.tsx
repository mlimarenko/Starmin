import { useState } from 'react'

import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useTheme } from 'next-themes'
import { Link, Outlet, useNavigate, useRouter } from '@tanstack/react-router'
import {
  Building2,
  ChevronDown,
  ClipboardList,
  LayoutDashboard,
  ListOrdered,
  LogOut,
  Mail,
  Menu,
  ScrollText,
  Send,
  ShieldAlert,
  Palette,
  Users,
  KeyRound,
  Server,
} from 'lucide-react'

import { setCsrfToken, unwrap } from '@/api/client'
import { releaseUpdate } from '@/api/generated/sdk.gen'
import { basePath } from '@/lib/base-path'
import { authLogout } from '@/api/endpoints'
import type { Me } from '@/api/endpoints'
import { BrandLogo } from '@/components/branding-provider'
import { AppFooter } from '@/components/app-footer'
import { PreferenceGroup, ThemeMenu } from '@/components/preference-menus'
import { useBrandName } from '@/lib/branding'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Sheet, SheetContent, SheetTitle, SheetTrigger } from '@/components/ui/sheet'
import { useI18n } from '@/i18n/provider'
import type { Language } from '@/i18n'

interface NavItem {
  to: string
  labelKey: string
  icon: typeof Mail
  /** Match only the exact path; the root dashboard must not stay active on every page. */
  exact?: boolean
}

const NAV: NavItem[] = [
  { to: '/', labelKey: 'nav.dashboard', icon: LayoutDashboard, exact: true },
  { to: '/mailboxes', labelKey: 'nav.mailboxes', icon: Mail },
  { to: '/lists', labelKey: 'nav.lists', icon: ListOrdered },
  { to: '/native-directory', labelKey: 'nav.nativeDirectory', icon: Building2 },
  { to: '/queue', labelKey: 'nav.queue', icon: Send },
  { to: '/tasks', labelKey: 'nav.tasks', icon: ClipboardList },
  { to: '/spam', labelKey: 'nav.spam', icon: ShieldAlert },
  { to: '/server', labelKey: 'nav.server', icon: Server },
  { to: '/audit', labelKey: 'nav.audit', icon: ScrollText },
  { to: '/branding', labelKey: 'nav.branding', icon: Palette },
  { to: '/access', labelKey: 'nav.access', icon: Users },
  { to: '/tokens', labelKey: 'nav.tokens', icon: KeyRound },
]

function visibleNav(me: Me): NavItem[] {
  return NAV.filter((item) => {
    if (item.to === '/') return me.can_view_metrics
    if (item.to === '/queue') return me.can_view_queue
    if (item.to === '/spam') return me.can_view_spam
    if (item.to === '/server' || item.to === '/tasks') return me.can_view_server
    if (item.to === '/audit') return me.can_view_audit
    if (item.to === '/branding') return me.can_manage_branding
    if (item.to === '/access') return me.can_manage_users
    return true
  })
}

function NavLinks({
  items,
  compact = false,
  onNavigate,
}: {
  items: NavItem[]
  compact?: boolean
  onNavigate?: () => void
}) {
  const { t } = useI18n()
  const name = useBrandName()
  return (
    <nav className="flex flex-col gap-1" aria-label={name}>
      {items.map((item) => (
        <Link
          key={item.to}
          to={item.to}
          activeOptions={item.exact ? { exact: true } : undefined}
          onClick={onNavigate}
          title={compact ? t(item.labelKey) : undefined}
          className={`control-focus flex items-center gap-2 rounded-md px-2 py-1.5 text-sm text-sidebar-foreground transition-colors hover:bg-sidebar-accent hover:text-sidebar-accent-foreground pointer-coarse:min-h-11 [&.active]:bg-sidebar-accent [&.active]:font-medium [&.active]:text-sidebar-accent-foreground ${compact ? 'justify-center' : ''}`}
        >
          <item.icon className="size-4 shrink-0" aria-hidden />
          <span className={compact ? 'sr-only' : undefined}>{t(item.labelKey)}</span>
        </Link>
      ))}
    </nav>
  )
}

const ADMIN_LANGUAGES: { code: Language; label: string }[] = [
  { code: 'en', label: 'English' },
  { code: 'ru', label: 'Русский' },
]

function UserMenu({ me }: { me: Me }) {
  const { t, lang, setLang } = useI18n()
  const { theme, setTheme } = useTheme()
  const navigate = useNavigate()
  const router = useRouter()
  const queryClient = useQueryClient()
  const logout = useMutation({
    mutationFn: authLogout,
    onSuccess: () => {
      setCsrfToken(null)
      queryClient.clear()
      void router.invalidate()
      void navigate({ to: '/login' })
    },
  })

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="sm" className="ml-auto gap-1.5 pointer-coarse:min-h-11">
          <span className="max-w-32 truncate">{me.name || me.login}</span>
          <ChevronDown className="size-4" aria-hidden />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-56 max-w-[calc(100vw-1rem)]">
        <DropdownMenuLabel className="font-normal">
          <span className="block truncate text-sm font-medium">{me.name || me.login}</span>
          <span className="block text-xs text-muted-foreground">{t(`user.roles.${me.role}`)}</span>
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        <ThemeMenu value={theme ?? 'system'} onSelect={setTheme} />
        <DropdownMenuSeparator />
        <PreferenceGroup
          label={t('common.language')}
          value={lang}
          choices={ADMIN_LANGUAGES}
          onSelect={(code) => setLang(code as Language)}
        />
        <DropdownMenuSeparator />
        <DropdownMenuItem
          className="pointer-coarse:min-h-11"
          onSelect={() => logout.mutate()}
          disabled={logout.isPending}
        >
          <LogOut className="size-4" aria-hidden />
          {t('common.signOut')}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

const sidebarKey = 'starmin.sidebar.compact'

export function AppShell({ me }: { me: Me }) {
  const { t } = useI18n()
  const [menuOpen, setMenuOpen] = useState(false)
  const [compact, setCompact] = useState(() => localStorage.getItem(sidebarKey) === 'true')
  const toggleLabel = t(compact ? 'nav.expand' : 'nav.collapse')
  const items = visibleNav(me)

  return (
    <div className="flex h-dvh w-full overflow-hidden bg-background">
      <a
        href={`${location.pathname}${location.search}#main`}
        className="sr-only focus:not-sr-only focus:absolute focus:top-2 focus:left-2 focus:z-50 focus:rounded-md focus:bg-background focus:px-3 focus:py-2 focus:text-sm focus:shadow"
      >
        {t('common.skipToContent')}
      </a>
      <aside
        className={`hidden min-h-0 shrink-0 flex-col border-r bg-sidebar md:flex ${compact ? 'w-16' : 'w-56'}`}
      >
        <button
          type="button"
          aria-expanded={!compact}
          aria-controls="sidebar-nav"
          aria-label={toggleLabel}
          title={toggleLabel}
          className={`control-focus flex h-12 shrink-0 items-center border-b px-3 text-sm font-semibold tracking-tight hover:bg-sidebar-accent focus-visible:-outline-offset-2 ${compact ? 'justify-center' : ''}`}
          onClick={() => {
            setCompact(!compact)
            localStorage.setItem(sidebarKey, String(!compact))
          }}
        >
          <BrandLogo compact={compact} />
        </button>
        <div id="sidebar-nav" className="min-h-0 overflow-y-auto p-2">
          <NavLinks items={items} compact={compact} />
        </div>
      </aside>

      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <header className="z-10 flex h-12 shrink-0 items-center gap-2 border-b bg-background/95 px-2 backdrop-blur md:px-3">
          <Sheet open={menuOpen} onOpenChange={setMenuOpen}>
            <SheetTrigger asChild>
              <Button
                variant="ghost"
                size="icon-sm"
                className="size-11 md:hidden"
                aria-label={t('nav.menu')}
              >
                <Menu className="size-5" aria-hidden />
              </Button>
            </SheetTrigger>
            <SheetContent side="left" className="w-64 p-3">
              <SheetTitle className="pr-8 pb-2 text-sm">
                <button
                  type="button"
                  className="control-focus flex min-h-11 max-w-full items-center rounded-md px-2 hover:bg-sidebar-accent"
                  aria-label={t('nav.collapse')}
                  onClick={() => setMenuOpen(false)}
                >
                  <BrandLogo />
                </button>
              </SheetTitle>
              <NavLinks items={items} onNavigate={() => setMenuOpen(false)} />
            </SheetContent>
          </Sheet>
          <UserMenu me={me} />
        </header>
        <main id="main" className="min-h-0 min-w-0 flex-1 overflow-auto p-3 md:p-4">
          <Outlet />
        </main>
        <AppFooter
          apiUrl={basePath('/api/v1/docs/')}
          check={async (signal) => unwrap(await releaseUpdate({ signal }))}
        />
      </div>
    </div>
  )
}
