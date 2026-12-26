/**
 * Personal delivery-rules page for the mail-user surface.
 *
 * The rules are stored as the signed-in user's own Stalwart Sieve script; this page only edits
 * the panel's model through `./rules-api`. Personal identities and signatures are native and
 * not edited here. A foreign active script is shown read-only and is never overwritten unless
 * the user explicitly confirms replacing it; it is never destroyed by a save.
 *
 * Catalogue keys reuse the existing `rules.*` section where one exists; the keys this page adds
 * are listed in its change note.
 */
import { useEffect, useState } from 'react'
import { toast } from 'sonner'

import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { useI18n } from '@/i18n/provider'
import { basePath } from '@/lib/base-path'
import { formatUtcOffset, splitEntries } from '@/lib/format'

import { useUserSession } from './session'
import { deleteRules, getRules, saveRules } from './rules-api'
import type {
  AutoReply,
  DeliveryCondition,
  DeliveryRules,
  ForwardWindow,
  RulesView,
} from './rules-api'

/**
 * The form model. The generated `DeliveryRules` marks the array fields optional; the form always
 * holds them, so the page normalises once into a required shape instead of asserting at each use.
 */
type RulesForm = Required<Omit<DeliveryRules, 'forward_window' | 'condition' | 'auto_reply'>> & {
  forward_window: ForwardWindow | null
  condition: DeliveryCondition | null
  auto_reply: AutoReply | null
}

const EMPTY_FORM: RulesForm = {
  keep_copy: true,
  forward_to: [],
  blocked_attachment_extensions: [],
  quarantine_spam: false,
  forward_window: null,
  condition: null,
  auto_reply: null,
}

/** Canonical normalization of a (possibly partial) native model into the form shape. */
function toForm(model: DeliveryRules | null | undefined): RulesForm {
  return {
    keep_copy: model?.keep_copy ?? true,
    forward_to: model?.forward_to ?? [],
    blocked_attachment_extensions: model?.blocked_attachment_extensions ?? [],
    quarantine_spam: model?.quarantine_spam ?? false,
    forward_window: model?.forward_window ?? null,
    condition: model?.condition ?? null,
    auto_reply: model?.auto_reply ?? null,
  }
}

const EMPTY_WINDOW: ForwardWindow = { start_date: null, end_date: null }

function emptyAutoReply(offset?: string): AutoReply {
  return {
    subject: '',
    body: '',
    from: null,
    start_date: null,
    end_date: null,
    utc_offset: offset,
    interval_days: 0,
    extra_addresses: [],
  }
}

/** Canonical entry splitting, with case-insensitive de-duplication so a save sends no repeats. */
function normalizedExtensions(text: string): string[] {
  const seen = new Set<string>()
  const result: string[] = []
  for (const entry of splitEntries(text)) {
    const key = entry.toLowerCase()
    if (!seen.has(key)) {
      seen.add(key)
      result.push(entry)
    }
  }
  return result
}

function buildCondition(condition: DeliveryCondition): DeliveryCondition | null {
  const from = condition.from?.trim() || null
  const from_domain = condition.from_domain?.trim() || null
  const subject_contains = condition.subject_contains?.trim() || null
  if (!from && !from_domain && !subject_contains) return null
  return { from, from_domain, subject_contains }
}

export function RulesPage() {
  const { t, formatError } = useI18n()
  const session = useUserSession()
  const rulesAllowed = session.data?.can_manage_rules !== false
  const [view, setView] = useState<RulesView | null>(null)
  // The foreign/managed classification decides whether saving would overwrite a foreign script.
  // Until it is loaded, saving is impossible: an unknown classification must never request a
  // replacement, or a later success would silently deactivate a script the panel does not own.
  const [classification, setClassification] = useState<'loading' | 'ready' | 'error'>('loading')
  const [foreignAuthorized, setForeignAuthorized] = useState(false)
  const [rules, setRules] = useState<RulesForm>(EMPTY_FORM)
  const [forwardInput, setForwardInput] = useState('')
  const [extensions, setExtensions] = useState('')
  const [conditionEnabled, setConditionEnabled] = useState(false)
  const [condition, setCondition] = useState<DeliveryCondition>({
    from: null,
    from_domain: null,
    subject_contains: null,
  })
  const [windowEnabled, setWindowEnabled] = useState(false)
  const [window, setWindow] = useState<ForwardWindow>(EMPTY_WINDOW)
  const [replyEnabled, setReplyEnabled] = useState(false)
  const [reply, setReply] = useState<AutoReply>(emptyAutoReply())
  const [busy, setBusy] = useState(false)
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false)

  function apply(next: RulesView) {
    setView(next)
    // A freshly loaded classification invalidates any earlier replacement authorization.
    setClassification('ready')
    setForeignAuthorized(false)
    const model = toForm(next.rules)
    setRules(model)
    setExtensions(model.blocked_attachment_extensions.join(', '))
    setConditionEnabled(Boolean(model.condition))
    if (model.condition) setCondition(model.condition)
    setWindowEnabled(Boolean(model.forward_window))
    setWindow(model.forward_window ?? { ...EMPTY_WINDOW, utc_offset: next.default_utc_offset })
    setReplyEnabled(Boolean(model.auto_reply))
    setReply(model.auto_reply ?? emptyAutoReply(next.default_utc_offset))
  }

  useEffect(() => {
    if (!rulesAllowed) return
    let active = true
    getRules()
      .then((next) => {
        if (active) apply(next)
      })
      .catch((error: unknown) => {
        if (!active) return
        setClassification('error')
        toast.error(formatError(error))
      })
    return () => {
      active = false
    }
    // `apply` and `formatError` are stable for the life of the page.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rulesAllowed])

  if (!rulesAllowed) {
    return (
      <section
        aria-labelledby="rules-restricted-title"
        className="mx-auto flex w-full max-w-2xl flex-col gap-4"
      >
        <Alert>
          <AlertTitle id="rules-restricted-title">{t('rules.accessDeniedTitle')}</AlertTitle>
          <AlertDescription>{t('rules.accessDeniedDescription')}</AlertDescription>
        </Alert>
        <Button asChild variant="outline" className="self-start">
          <a href={basePath('/mail')}>{t('rules.backToMail')}</a>
        </Button>
      </section>
    )
  }

  async function onSave() {
    // Fail closed: an unloaded or failed classification cannot authorize any save.
    if (classification !== 'ready') {
      toast.error(t('common.error'))
      return
    }
    const normalizedCondition = conditionEnabled ? buildCondition(condition) : null
    if (conditionEnabled && normalizedCondition === null) {
      toast.error(t('rules.conditionRequired'))
      return
    }
    const replaceForeign = !view?.managed
    // Replacing a known foreign script needs the explicit confirmation, never a plain save.
    if (replaceForeign && !foreignAuthorized) {
      toast.error(formatError({ code: 'rules.foreign_script' }))
      return
    }
    const body: DeliveryRules = {
      keep_copy: rules.keep_copy,
      forward_to: rules.forward_to,
      blocked_attachment_extensions: normalizedExtensions(extensions),
      quarantine_spam: rules.quarantine_spam,
      condition: normalizedCondition,
      forward_window: rules.forward_to.length > 0 && windowEnabled ? window : null,
      auto_reply: replyEnabled ? reply : null,
    }
    setBusy(true)
    try {
      apply(await saveRules(body, replaceForeign))
      toast.success(t('rules.saved'))
    } catch (error) {
      toast.error(formatError(error))
    } finally {
      setBusy(false)
    }
  }

  async function onDelete() {
    if (!view || classification !== 'ready') return
    setBusy(true)
    try {
      await deleteRules()
      apply({
        rules: null,
        managed: true,
        other_active_script: null,
        script: null,
        default_utc_offset: view.default_utc_offset,
      })
      toast.success(t('rules.removed'))
      setConfirmDeleteOpen(false)
    } catch (error) {
      toast.error(formatError(error))
    } finally {
      setBusy(false)
    }
  }

  return (
    <section
      aria-labelledby="rules-title"
      className="mx-auto flex w-full max-w-3xl flex-col gap-5 pb-6"
    >
      <header>
        <h1 id="rules-title" className="text-xl font-semibold tracking-tight">
          {t('rules.title')}
        </h1>
        <p className="text-sm text-muted-foreground">{t('rules.personalIntro')}</p>
      </header>

      {view && !view.managed ? (
        <Alert variant="destructive">
          <AlertTitle>{t('rules.foreignTitle')}</AlertTitle>
          <AlertDescription>
            {t('rules.foreignBody', { name: view.other_active_script ?? '' })}
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="mt-2"
              disabled={foreignAuthorized}
              onClick={() => setForeignAuthorized(true)}
            >
              {t('rules.replace')}
            </Button>
          </AlertDescription>
        </Alert>
      ) : null}

      <div className="overflow-hidden rounded-lg border bg-card">
        <div className="border-b bg-muted/25 px-4 py-2.5">
          <h2 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
            {t('rules.sections.filtering')}
          </h2>
        </div>
        <div className="divide-y divide-border">
          <div className="flex items-center justify-between gap-4 px-4 py-3.5">
            <Label htmlFor="rules-keep-copy">{t('rules.keepCopy')}</Label>
            <Switch
              id="rules-keep-copy"
              checked={rules.keep_copy}
              onCheckedChange={(checked) => setRules({ ...rules, keep_copy: checked })}
            />
          </div>

          <div className="flex items-center justify-between gap-4 px-4 py-3.5">
            <div className="min-w-0 space-y-0.5">
              <Label htmlFor="rules-quarantine-spam">{t('rules.quarantineSpam')}</Label>
              <p id="rules-quarantine-hint" className="text-xs text-muted-foreground">
                {t('rules.spamQuarantineHint')}
              </p>
            </div>
            <Switch
              id="rules-quarantine-spam"
              aria-describedby="rules-quarantine-hint"
              checked={rules.quarantine_spam}
              onCheckedChange={(checked) => setRules({ ...rules, quarantine_spam: checked })}
            />
          </div>

          <div className="grid gap-2 px-4 py-3.5">
            <Label htmlFor="rules-extensions">{t('rules.attachmentExtensions')}</Label>
            <Input
              id="rules-extensions"
              value={extensions}
              onChange={(event) => setExtensions(event.target.value)}
              placeholder={t('rules.attachmentExtensionsPlaceholder')}
            />
            <p className="text-xs text-muted-foreground">{t('rules.attachmentExtensionsHint')}</p>
          </div>

          <div className="flex flex-col gap-3 px-4 py-3.5">
            <div className="flex items-center justify-between gap-4">
              <Label htmlFor="rules-condition">{t('rules.conditionActive')}</Label>
              <Switch
                id="rules-condition"
                checked={conditionEnabled}
                onCheckedChange={setConditionEnabled}
              />
            </div>
            {conditionEnabled ? (
              <div className="grid gap-2 pt-1">
                <Label htmlFor="rules-condition-from">{t('rules.conditionFrom')}</Label>
                <Input
                  id="rules-condition-from"
                  aria-label={t('rules.conditionFrom')}
                  value={condition.from ?? ''}
                  onChange={(event) =>
                    setCondition({ ...condition, from: event.target.value || null })
                  }
                />
                <Label htmlFor="rules-condition-domain">{t('rules.conditionDomain')}</Label>
                <Input
                  id="rules-condition-domain"
                  aria-label={t('rules.conditionDomain')}
                  value={condition.from_domain ?? ''}
                  onChange={(event) =>
                    setCondition({ ...condition, from_domain: event.target.value || null })
                  }
                />
                <Label htmlFor="rules-condition-subject">{t('rules.conditionSubject')}</Label>
                <Input
                  id="rules-condition-subject"
                  aria-label={t('rules.conditionSubject')}
                  value={condition.subject_contains ?? ''}
                  onChange={(event) =>
                    setCondition({ ...condition, subject_contains: event.target.value || null })
                  }
                />
              </div>
            ) : null}
          </div>
        </div>
      </div>

      <fieldset className="overflow-hidden rounded-lg border bg-card">
        <div className="border-b bg-muted/25 px-4 py-2.5">
          <legend className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
            {t('rules.sections.forwarding')}
          </legend>
        </div>
        <div className="divide-y divide-border">
          <div className="space-y-3 px-4 py-3.5">
            <Label htmlFor="rules-forward-input">{t('rules.forwardTo')}</Label>
            <div className="flex gap-2">
              <Input
                id="rules-forward-input"
                aria-label={t('rules.forwardTo')}
                value={forwardInput}
                onChange={(event) => setForwardInput(event.target.value)}
                placeholder={t('rules.forwardPlaceholder')}
              />
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  const address = forwardInput.trim()
                  if (!address || rules.forward_to.includes(address)) return
                  setRules({ ...rules, forward_to: [...rules.forward_to, address] })
                  setForwardInput('')
                }}
              >
                {t('rules.addForward')}
              </Button>
            </div>
            {rules.forward_to.length > 0 ? (
              <ul className="divide-y rounded-md border">
                {rules.forward_to.map((address) => (
                  <li
                    key={address}
                    className="flex items-center justify-between gap-2 px-3 py-2 text-sm"
                  >
                    <span className="truncate font-mono text-xs">{address}</span>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      aria-label={t('rules.removeForward')}
                      onClick={() =>
                        setRules({
                          ...rules,
                          forward_to: rules.forward_to.filter((item) => item !== address),
                        })
                      }
                    >
                      {t('rules.removeForward')}
                    </Button>
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
          {rules.forward_to.length > 0 ? (
            <div className="flex flex-col gap-3 px-4 py-3.5">
              <div className="flex items-center justify-between gap-4">
                <Label htmlFor="rules-window">{t('rules.forwardWindowEnable')}</Label>
                <Switch
                  id="rules-window"
                  checked={windowEnabled}
                  onCheckedChange={setWindowEnabled}
                />
              </div>
              {windowEnabled ? (
                <div className="grid gap-2 sm:grid-cols-2">
                  <Input
                    type="date"
                    aria-label={t('rules.startDate')}
                    value={window.start_date ?? ''}
                    onChange={(event) =>
                      setWindow({ ...window, start_date: event.target.value || null })
                    }
                  />
                  <Input
                    type="date"
                    aria-label={t('rules.endDate')}
                    value={window.end_date ?? ''}
                    onChange={(event) =>
                      setWindow({ ...window, end_date: event.target.value || null })
                    }
                  />
                  {view ? (
                    <p className="text-xs text-muted-foreground sm:col-span-2">
                      {t('rules.timeZoneHint', {
                        zone: formatUtcOffset(window.utc_offset ?? view.default_utc_offset),
                      })}
                    </p>
                  ) : null}
                </div>
              ) : null}
            </div>
          ) : null}
        </div>
      </fieldset>

      <div className="overflow-hidden rounded-lg border bg-card">
        <div className="border-b bg-muted/25 px-4 py-2.5">
          <h2 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
            {t('rules.sections.autoReply')}
          </h2>
        </div>
        <div className="flex flex-col gap-3 px-4 py-3.5">
          <div className="flex items-center justify-between gap-4">
            <Label htmlFor="rules-auto-reply">{t('rules.autoReply')}</Label>
            <Switch
              id="rules-auto-reply"
              checked={replyEnabled}
              onCheckedChange={setReplyEnabled}
            />
          </div>
          {replyEnabled ? (
            <div className="grid gap-2 pt-1">
              {view ? (
                <p className="text-xs text-muted-foreground">
                  {t('rules.timeZoneHint', {
                    zone: formatUtcOffset(reply.utc_offset ?? view.default_utc_offset),
                  })}
                </p>
              ) : null}
              <Label htmlFor="rules-reply-subject">{t('rules.subject')}</Label>
              <Input
                id="rules-reply-subject"
                value={reply.subject}
                onChange={(event) => setReply({ ...reply, subject: event.target.value })}
              />
              <Label htmlFor="rules-reply-body">{t('rules.body')}</Label>
              <Textarea
                id="rules-reply-body"
                value={reply.body}
                onChange={(event) => setReply({ ...reply, body: event.target.value })}
              />
            </div>
          ) : null}
        </div>
      </div>

      <div className="flex flex-wrap gap-2">
        <Button type="button" onClick={onSave} disabled={busy || classification !== 'ready'}>
          {t('rules.save')}
        </Button>
        <Button
          type="button"
          variant="outline"
          onClick={() => setConfirmDeleteOpen(true)}
          disabled={busy || classification !== 'ready'}
        >
          {t('rules.delete')}
        </Button>
      </div>

      <AlertDialog
        open={confirmDeleteOpen}
        onOpenChange={(next) => {
          // Cancel and Escape make no mutation; a pending delete cannot be dismissed.
          if (!next && !busy) setConfirmDeleteOpen(false)
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('rules.deleteConfirmTitle')}</AlertDialogTitle>
            <AlertDialogDescription>{t('rules.deleteConfirmDescription')}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busy}>{t('common.cancel')}</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={busy}
              onClick={(event) => {
                event.preventDefault()
                void onDelete()
              }}
            >
              {busy ? t('common.saving') : t('common.delete')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  )
}
