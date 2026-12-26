import { useEffect, useRef, useState } from 'react'
import { getAttributes, getMarkRange, isActive, type Editor } from '@tiptap/core'
import { Fragment, Slice, type Node as ProseMirrorNode } from '@tiptap/pm/model'
import { TextSelection, type EditorState, type Selection } from '@tiptap/pm/state'
import { EditorContent, useEditor } from '@tiptap/react'
import StarterKit from '@tiptap/starter-kit'
import { Bold, Italic, Link2, List, ListOrdered, Unlink } from 'lucide-react'
import { Toolbar } from 'radix-ui'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Label } from '@/components/ui/label'
import { Input } from '@/components/ui/input'
import { Separator } from '@/components/ui/separator'
import { Textarea } from '@/components/ui/textarea'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip'
import { useI18n } from '@/i18n/provider'
import { parseSupportedLink, richToPlain, safeLinkHref, type BodyFormat } from './compose-markup'

type LinkMode = 'insert' | 'selection' | 'edit' | 'paste'
type LinkError = 'href' | 'paste'
type PastedContent = { template: HTMLTemplateElement; event: ClipboardEvent } | { slice: Slice }
type PasteRepair = { content: PastedContent; href: string }

function readPastedContent(event: ClipboardEvent, slice: Slice): PastedContent | undefined {
  // ProseMirror can also paste a parsed slice without exposing clipboard data.
  if (!event.clipboardData) return { slice }
  const html = event.clipboardData.getData('text/html')
  if (!html) return
  // Keep the source inert so even anchors dropped by the schema can be repaired.
  const template = document.createElement('template')
  template.innerHTML = html
  return { template, event }
}

function invalidPastedHref(content: PastedContent): string | undefined {
  if ('template' in content) {
    for (const anchor of content.template.content.querySelectorAll('a[href]')) {
      const href = anchor.getAttribute('href')!
      if (!safeLinkHref(href)) return href
    }
    return
  }

  let invalid: string | undefined
  content.slice.content.descendants((node) => {
    if (invalid !== undefined) return false
    for (const mark of node.marks) {
      if (mark.type.name !== 'link') continue
      const href = String(mark.attrs.href ?? '')
      if (!safeLinkHref(href)) {
        invalid = href
        return false
      }
    }
  })
  return invalid
}

function replacePastedHref(content: PastedContent, previous: string, href: string): PastedContent {
  if ('template' in content) {
    const template = content.template.cloneNode(true) as HTMLTemplateElement
    for (const anchor of template.content.querySelectorAll('a[href]')) {
      if (anchor.getAttribute('href') === previous) anchor.setAttribute('href', href)
    }
    return { ...content, template }
  }

  function replaceMarks(fragment: Fragment): Fragment {
    const nodes: ProseMirrorNode[] = []
    fragment.forEach((node) => {
      const next = node.isLeaf ? node : node.copy(replaceMarks(node.content))
      nodes.push(
        next.mark(
          node.marks.map((mark) =>
            mark.type.name === 'link' && String(mark.attrs.href ?? '') === previous
              ? mark.type.create({ ...mark.attrs, href })
              : mark,
          ),
        ),
      )
    })
    return Fragment.fromArray(nodes)
  }

  const { slice } = content
  return { slice: new Slice(replaceMarks(slice.content), slice.openStart, slice.openEnd) }
}

function getLinkMode(state: EditorState): LinkMode {
  const { empty, $from, from, to } = state.selection
  if (empty) return isActive(state, 'link') ? 'edit' : 'insert'

  // Only a selection within one link will expand to the whole link.
  const range = getMarkRange($from, state.schema.marks.link)
  return range && range.from <= from && range.to >= to ? 'edit' : 'selection'
}

function toolbarChain(editor: Editor, detail: number) {
  const chain = editor.chain()
  // Keyboard activation has no click count. Keep the toolbar focused until Escape.
  return detail === 0 ? chain : chain.focus()
}

interface RichEditorProps {
  html: string
  disabled: boolean
  onChange: (next: { html: string; text: string }) => void
  /** Imperative handle used by tests to drive real editor transactions. */
  editorRef?: (editor: Editor) => void
}

export function RichEditor({ html, disabled, onChange, editorRef }: RichEditorProps) {
  const { t } = useI18n()
  // Tiptap echoes an update while mounting the initial document. Seeding the last
  // serialization on create and comparing makes mount a no-op: only a real document
  // change (user edit) raises the text alternative, so the loaded draft is never
  // rewritten or autosaved.
  const lastHtml = useRef<string | null>(null)
  const [link, setLink] = useState('')
  const [linkError, setLinkError] = useState<LinkError | null>(null)
  const [linkOpen, setLinkOpen] = useState(false)
  const [linkMode, setLinkMode] = useState<LinkMode>('insert')
  const linkInput = useRef<HTMLInputElement>(null)
  const toolbar = useRef<HTMLDivElement>(null)
  const linkSelection = useRef<Selection | null>(null)
  const linkReturnButton = useRef<HTMLButtonElement | null>(null)
  const pendingPaste = useRef<PasteRepair | null>(null)
  const pastedAsText = useRef(false)
  const pasteReplay = useRef<{ slice?: Slice } | null>(null)

  function openLink(
    state: EditorState,
    trigger: HTMLButtonElement | null = null,
    repair: PasteRepair | null = null,
  ) {
    linkSelection.current = state.selection
    linkReturnButton.current = trigger
    pendingPaste.current = repair
    setLinkMode(repair ? 'paste' : getLinkMode(state))
    setLink(repair?.href ?? String(getAttributes(state, 'link').href ?? ''))
    setLinkError(repair ? 'href' : null)
    setLinkOpen(true)
  }

  function closeLink() {
    pendingPaste.current = null
    setLinkError(null)
    setLinkOpen(false)
  }

  const editor = useEditor(
    {
      editable: !disabled,
      shouldRerenderOnTransaction: true,
      extensions: [
        StarterKit.configure({
          link: {
            openOnClick: false,
            autolink: false,
            linkOnPaste: false,
            protocols: [],
            HTMLAttributes: { rel: 'noopener noreferrer', target: '_blank' },
            isAllowedUri: (url, { defaultValidate }) =>
              parseSupportedLink(url) !== null && Boolean(defaultValidate(url)),
          },
        }),
      ],
      // Initial content is the persisted draft, verbatim: mounting never rewrites it.
      content: html,
      editorProps: {
        transformPasted(slice, _view, plain) {
          pastedAsText.current = plain
          return slice
        },
        handlePaste(view, event, slice) {
          const plain = pastedAsText.current
          pastedAsText.current = false
          const replay = pasteReplay.current
          if (replay) {
            // Take the parsed slice without letting pasteHTML insert it or open another dialog.
            replay.slice = slice
            return true
          }
          if (!view.editable || plain) return false
          const content = readPastedContent(event, slice)
          if (!content) return false
          const href = invalidPastedHref(content)
          if (href === undefined) return false
          openLink(view.state, null, { content, href })
          return true
        },
        attributes: {
          id: 'compose-body',
          role: 'textbox',
          'aria-label': t('personalMail.body'),
          'aria-multiline': 'true',
          'aria-describedby': 'compose-format-hint',
          'aria-keyshortcuts': 'Alt+F10 Control+k Meta+k',
          'aria-readonly': String(disabled),
        },
      },
      onCreate: ({ editor }) => {
        lastHtml.current = editor.getHTML()
      },
      onUpdate: ({ editor }) => {
        const next = editor.getHTML()
        if (lastHtml.current === null) {
          lastHtml.current = next
          return
        }
        if (next === lastHtml.current) return
        lastHtml.current = next
        onChange({ html: next, text: editor.getText() })
      },
    },
    [],
  )

  useEffect(() => {
    editor?.setEditable(!disabled)
  }, [editor, disabled])

  useEffect(() => {
    if (editor) editorRef?.(editor)
  }, [editor, editorRef])

  if (!editor) return null
  const locked = disabled
  const linkTitle = {
    insert: t('personalMail.insertLinkAddress'),
    selection: t('personalMail.linkSelectedText'),
    edit: t('personalMail.editLinkAddress'),
    paste: t('personalMail.repairPastedLink'),
  }[linkMode]

  function restoreLinkSelection(target: Editor) {
    const saved = linkSelection.current
    if (!saved) return
    const { tr } = target.state
    // A pending paste only belongs to the document in which it was started.
    if (linkMode === 'paste' && saved.$anchor.doc !== tr.doc) return
    const selection = saved.$anchor.doc === tr.doc ? saved : saved.getBookmark().resolve(tr.doc)
    if (!selection.eq(tr.selection)) target.view.dispatch(tr.setSelection(selection))
  }

  function rejectLink(error: LinkError = 'href') {
    setLinkError(error)
    linkInput.current?.focus()
  }

  function applyPaste(target: Editor, href: string) {
    const pending = pendingPaste.current
    const selection = linkSelection.current
    if (!pending || !selection || selection.$anchor.doc !== target.state.doc) {
      closeLink()
      return
    }

    const content = replacePastedHref(pending.content, pending.href, href)
    const invalid = invalidPastedHref(content)
    if (invalid !== undefined) {
      // Keep each correction in the pending fragment, never in the message.
      pendingPaste.current = { content, href: invalid }
      setLink(invalid)
      rejectLink()
      return
    }

    let slice: Slice | undefined
    if ('template' in content) {
      // Paste parsing uses the current selection as context and honours data-pm-slice.
      restoreLinkSelection(target)
      const replay: { slice?: Slice } = {}
      pasteReplay.current = replay
      try {
        target.view.pasteHTML(content.template.innerHTML, content.event)
      } finally {
        pasteReplay.current = null
      }
      slice = replay.slice
    } else {
      slice = content.slice
    }

    const { tr } = target.state
    if (selection.$anchor.doc !== tr.doc) {
      closeLink()
      return
    }
    if (!slice?.size || invalidPastedHref({ slice }) !== undefined) {
      rejectLink('paste')
      return
    }

    tr.setSelection(selection).replaceSelection(slice)
    if (!tr.docChanged) {
      rejectLink('paste')
      return
    }
    target.view.dispatch(tr.scrollIntoView())
    // replaceSelection places the caret at the insertion end. Don't restore the old range.
    linkSelection.current = target.state.selection
    closeLink()
  }

  function applyLink() {
    if (!editor || disabled) return
    const href = link.trim()
    if (!safeLinkHref(href)) {
      rejectLink()
      return
    }
    if (linkMode === 'paste') {
      applyPaste(editor, href)
      return
    }
    restoreLinkSelection(editor)
    const insertAddress = linkMode === 'insert'
    const chain = editor.chain()
    if (linkMode === 'edit') chain.extendMarkRange('link')
    const applied = insertAddress
      ? chain
          .insertContent({ type: 'text', text: href, marks: [{ type: 'link', attrs: { href } }] })
          .run()
      : chain.setLink({ href }).run()
    if (!applied) {
      rejectLink()
      return
    }
    // Only inserting text moves the return position. extendMarkRange is for the command only.
    if (insertAddress) linkSelection.current = editor.state.selection
    linkReturnButton.current = null
    closeLink()
  }

  return (
    <div
      className="flex min-w-0 flex-col gap-2"
      onKeyDown={(event) => {
        if (disabled || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return
        if (!editor.view.dom.contains(event.target as Node)) return
        if (event.altKey && event.key === 'F10') {
          event.preventDefault()
          event.stopPropagation()
          toolbar.current?.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus()
        } else if (
          (event.ctrlKey || event.metaKey) &&
          !event.altKey &&
          (event.key.toLowerCase() === 'k' || event.code === 'KeyK')
        ) {
          event.preventDefault()
          event.stopPropagation()
          openLink(editor.state)
        }
      }}
    >
      <p id="compose-format-hint" className="sr-only">
        {t('personalMail.keyboardHint')}
      </p>
      <div className="overflow-hidden rounded-md border border-input bg-transparent focus-within:ring-2 focus-within:ring-ring">
        <TooltipProvider delayDuration={300}>
          <Toolbar.Root
            ref={toolbar}
            data-compose-toolbar=""
            loop
            aria-label={t('personalMail.format')}
            className="flex flex-wrap items-center gap-0.5 border-b border-border bg-muted/30 px-1.5 py-1"
            onKeyDown={(event) => {
              if (event.key !== 'Escape') return
              event.preventDefault()
              event.stopPropagation()
              editor.view.focus()
            }}
          >
            {(
              [
                ['bold', t('personalMail.bold'), Bold, false],
                ['italic', t('personalMail.italic'), Italic, false],
                ['bulletList', t('personalMail.bulletList'), List, true],
                ['orderedList', t('personalMail.numberedList'), ListOrdered, false],
              ] as const
            ).map(([command, label, Icon, separateBefore]) => (
              <div key={command} className="contents">
                {separateBefore ? <Separator orientation="vertical" className="mx-1 h-4" /> : null}
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Toolbar.Button asChild>
                      <Button
                        type="button"
                        variant={editor.isActive(command) ? 'secondary' : 'ghost'}
                        size="icon-sm"
                        disabled={locked}
                        aria-label={label}
                        aria-pressed={editor.isActive(command)}
                        onClick={(event) => {
                          const chain = toolbarChain(editor, event.detail)
                          if (command === 'bold') chain.toggleBold().run()
                          else if (command === 'italic') chain.toggleItalic().run()
                          else if (command === 'bulletList') chain.toggleBulletList().run()
                          else chain.toggleOrderedList().run()
                        }}
                      >
                        <Icon className="size-4" aria-hidden="true" />
                      </Button>
                    </Toolbar.Button>
                  </TooltipTrigger>
                  <TooltipContent side="bottom">{label}</TooltipContent>
                </Tooltip>
              </div>
            ))}
            <Separator orientation="vertical" className="mx-1 h-4" />
            <Tooltip>
              <TooltipTrigger asChild>
                <Toolbar.Button asChild>
                  <Button
                    type="button"
                    variant={editor.isActive('link') ? 'secondary' : 'ghost'}
                    size="icon-sm"
                    disabled={locked}
                    aria-label={t('personalMail.link')}
                    onClick={(event) => openLink(editor.state, event.currentTarget)}
                  >
                    <Link2 className="size-4" aria-hidden="true" />
                  </Button>
                </Toolbar.Button>
              </TooltipTrigger>
              <TooltipContent side="bottom">{t('personalMail.link')}</TooltipContent>
            </Tooltip>
            <Tooltip>
              <TooltipTrigger asChild>
                <Toolbar.Button asChild>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    disabled={locked}
                    aria-label={t('personalMail.removeLink')}
                    onClick={(event) => {
                      const { anchor, head } = editor.state.selection
                      toolbarChain(editor, event.detail)
                        .extendMarkRange('link')
                        .unsetLink()
                        .command(({ tr }) => {
                          // Removing a mark changes no text positions. Only the command needs the full link.
                          if (tr.selection.anchor !== anchor || tr.selection.head !== head) {
                            tr.setSelection(TextSelection.create(tr.doc, anchor, head))
                          }
                          return true
                        })
                        .run()
                    }}
                  >
                    <Unlink className="size-4" aria-hidden="true" />
                  </Button>
                </Toolbar.Button>
              </TooltipTrigger>
              <TooltipContent side="bottom">{t('personalMail.removeLink')}</TooltipContent>
            </Tooltip>
          </Toolbar.Root>
        </TooltipProvider>
        <div className="min-h-48 max-h-96 overflow-y-auto px-3 py-2 text-sm [&_.ProseMirror]:min-h-44 [&_.ProseMirror]:break-words [&_.ProseMirror]:outline-none [&_.ProseMirror_a]:text-primary [&_.ProseMirror_a]:underline [&_.ProseMirror_blockquote]:border-l-2 [&_.ProseMirror_blockquote]:pl-4 [&_.ProseMirror_h1]:text-xl [&_.ProseMirror_h2]:text-lg [&_.ProseMirror_ol]:list-decimal [&_.ProseMirror_ol]:pl-6 [&_.ProseMirror_ul]:list-disc [&_.ProseMirror_ul]:pl-6">
          <EditorContent editor={editor} />
        </div>
      </div>
      <Dialog
        open={linkOpen}
        onOpenChange={(open) => {
          if (!open) closeLink()
        }}
      >
        <DialogContent
          showCloseButton={false}
          onOpenAutoFocus={(event) => {
            event.preventDefault()
            linkInput.current?.focus()
          }}
          onCloseAutoFocus={(event) => {
            event.preventDefault()
            if (editor.isDestroyed) return
            restoreLinkSelection(editor)
            linkSelection.current = null
            const trigger = linkReturnButton.current
            linkReturnButton.current = null
            if (trigger?.isConnected && !trigger.disabled) trigger.focus()
            else editor.view.focus()
          }}
        >
          <DialogHeader>
            <DialogTitle>{linkTitle}</DialogTitle>
            <DialogDescription>
              {t(
                linkMode === 'paste'
                  ? 'personalMail.repairPastedLinkHint'
                  : 'personalMail.linkHint',
              )}
            </DialogDescription>
          </DialogHeader>
          <div className="flex min-w-0 flex-col gap-2">
            <Label htmlFor="compose-link">{t('personalMail.linkAddress')}</Label>
            <Input
              ref={linkInput}
              id="compose-link"
              disabled={locked}
              value={link}
              aria-invalid={linkError !== null}
              aria-describedby={linkError ? 'compose-link-error' : undefined}
              spellCheck={false}
              onChange={(event) => {
                setLink(event.target.value)
                setLinkError(null)
              }}
              onKeyDown={(event) => {
                if (
                  event.key !== 'Enter' ||
                  event.nativeEvent.isComposing ||
                  event.nativeEvent.keyCode === 229
                )
                  return
                event.preventDefault()
                event.stopPropagation()
                applyLink()
              }}
            />
            {linkError ? (
              <p id="compose-link-error" role="alert" className="text-sm text-destructive">
                {(() => {
                  if (linkError === 'paste') return t('personalMail.repairPastedLinkFailed')
                  return /^mailto:/i.test(link.trim())
                    ? t('personalMail.linkInvalidMailto')
                    : t('personalMail.linkInvalid')
                })()}
              </p>
            ) : null}
          </div>
          <div className="flex flex-wrap justify-end gap-2">
            <Button type="button" variant="ghost" onClick={closeLink}>
              {t('common.cancel')}
            </Button>
            <Button type="button" disabled={locked} onClick={applyLink}>
              {t(
                linkMode === 'paste'
                  ? 'personalMail.repairPastedLinkApply'
                  : 'personalMail.applyLink',
              )}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  )
}

export interface ComposeBodyProps {
  format: BodyFormat
  html: string | null
  text: string
  disabled: boolean
  blocked: boolean
  onChange: (next: { html: string | null; text: string }) => void
}

/** Unsupported markup never reaches the editor parser. Its inert text preview is read-only;
 * the compose model preserves the original HTML until an explicit conversion. */
export function ComposeBody({ format, html, text, disabled, blocked, onChange }: ComposeBodyProps) {
  if (blocked)
    return (
      <Textarea
        id="compose-body"
        className="min-h-48 sm:min-h-64"
        readOnly
        disabled={disabled}
        value={richToPlain(html ?? '')}
        rows={12}
      />
    )
  if (format === 'plain')
    return (
      <Textarea
        id="compose-body"
        className="min-h-48 sm:min-h-64"
        disabled={disabled}
        value={text}
        rows={12}
        onChange={(event) => onChange({ html: null, text: event.target.value })}
      />
    )
  return <RichEditor html={html ?? ''} disabled={disabled} onChange={onChange} />
}
