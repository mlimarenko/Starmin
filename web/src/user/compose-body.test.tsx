// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import type { Editor } from '@tiptap/core'
import { TextSelection } from '@tiptap/pm/state'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ComposeBody, RichEditor } from './compose-body'

vi.mock('@/i18n/provider', () => ({
  useI18n: () => ({ t: (key: string) => key, formatError: () => 'translated error' }),
}))

let root: Root
let container: HTMLDivElement

async function settle() {
  await act(async () => {
    // Radix defers arrow navigation and focus restoration to the next task.
    await new Promise<void>((resolve) => setTimeout(resolve, 0))
  })
}

async function key(target: HTMLElement, value: string, modifiers: KeyboardEventInit = {}) {
  await act(async () => {
    const event = new KeyboardEvent('keydown', {
      key: value,
      bubbles: true,
      cancelable: true,
      ...modifiers,
    })
    const allowed = target.dispatchEvent(event)
    // jsdom omits the native button activation for an uncancelled Enter keydown.
    if (
      allowed &&
      event.key === 'Enter' &&
      target instanceof HTMLButtonElement &&
      target.type === 'button' &&
      target === document.activeElement &&
      !target.matches(':disabled')
    ) {
      target.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 0 }))
    }
  })
  await settle()
}

async function reachLinkButton(surface: HTMLElement) {
  expect(document.activeElement).toBe(surface)
  await key(surface, 'F10', { altKey: true })
  const toolbar = document.querySelector('[role="toolbar"]')!
  const buttons = [...toolbar.querySelectorAll('button')]
  const index = buttons.findIndex(
    (button) => (button.getAttribute('aria-label') ?? button.textContent) === 'personalMail.link',
  )
  expect(index).toBeGreaterThan(0)
  expect(document.activeElement).toBe(buttons[0])
  for (let i = 0; i < index; i++) {
    await key(buttons[i], 'ArrowRight')
    expect(document.activeElement).toBe(buttons[i + 1])
  }
  return { trigger: buttons[index], next: buttons[index + 1] }
}

function expectLinkTitle(input: HTMLElement, expected: string) {
  const titleId = input.closest('[role="dialog"]')?.getAttribute('aria-labelledby')
  expect(titleId && document.getElementById(titleId)?.textContent).toBe(expected)
}

async function render(node: React.ReactNode) {
  await act(async () => root.render(node))
  await settle()
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  // jsdom omits layout rect APIs triggered by ProseMirror selectionchange -> scrollToSelection.
  if (!('getClientRects' in Range.prototype)) {
    Object.defineProperty(Range.prototype, 'getClientRects', {
      configurable: true,
      value: () => [],
    })
  }
  if (!('getBoundingClientRect' in Range.prototype)) {
    Object.defineProperty(Range.prototype, 'getBoundingClientRect', {
      configurable: true,
      value: () => ({ left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 }),
    })
  }
  if (!('getClientRects' in Element.prototype)) {
    Object.defineProperty(Element.prototype, 'getClientRects', {
      configurable: true,
      value: () => [],
    })
  }
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
})

afterEach(async () => {
  await act(async () => root.unmount())
  container.remove()
  vi.clearAllMocks()
  vi.unstubAllGlobals()
})

describe('compose body', () => {
  const href = 'https://example.org/'
  const paddedIpv6Href = 'mailto:user@[IPv6:::ffff:192.000.002.001]?subject=Test'
  const middleDotHref = 'mailto:info@col%C2%B7legi.cat'
  const cursor = 7 + href.length
  it.each([
    { anchor: 1, head: 6, text: 'hello', expected: { anchor: 1, head: 6, from: 1, to: 6 } },
    { anchor: 6, head: 1, text: 'hello', expected: { anchor: 6, head: 1, from: 1, to: 6 } },
    {
      anchor: 7,
      head: 7,
      text: href,
      expected: { anchor: cursor, head: cursor, from: cursor, to: cursor },
    },
  ])(
    'restores focus and selection after link correction and cancellation ($anchor -> $head)',
    async ({ anchor, head, text, expected }) => {
      let editor!: Editor
      const onChange = vi.fn()
      await render(
        <RichEditor
          html="<p>hello world</p>"
          disabled={false}
          onChange={onChange}
          editorRef={(value) => {
            editor = value
          }}
        />,
      )
      const surface = editor.view.dom
      await act(async () => {
        const { tr } = editor.state
        editor.view.dispatch(tr.setSelection(TextSelection.create(tr.doc, anchor, head)))
        editor.view.focus()
      })
      expect(editor.state.selection).toMatchObject({ anchor, head })
      await key(surface, 'k', { ctrlKey: true })
      const input = document.getElementById('compose-link') as HTMLInputElement
      expect(document.activeElement).toBe(input)
      const title =
        anchor === head ? 'personalMail.insertLinkAddress' : 'personalMail.linkSelectedText'
      expectLinkTitle(input, title)
      const fill = async (value: string) => {
        await act(async () => {
          Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(
            input,
            value,
          )
          input.dispatchEvent(new Event('input', { bubbles: true }))
        })
      }
      await fill('javascript:alert(1)')
      await key(input, 'Enter')
      expect(input.getAttribute('aria-invalid')).toBe('true')
      expect(input.getAttribute('aria-describedby')).toBe('compose-link-error')
      expect(document.activeElement).toBe(input)
      expect(editor.getHTML()).toBe('<p>hello world</p>')
      await fill(href)
      expectLinkTitle(input, title)
      await key(input, 'Enter')
      expect(document.activeElement).toBe(surface)
      expect(editor.state.selection).toMatchObject(expected)
      expect(surface.querySelector('a')?.textContent).toBe(text)
      expect(surface.querySelector('a')?.getAttribute('href')).toBe(href)
      const html = editor.getHTML()
      onChange.mockClear()
      await key(surface, 'k', { ctrlKey: true })
      await key(document.getElementById('compose-link')!, 'Escape')
      expect(document.activeElement).toBe(surface)
      expect(editor.getHTML()).toBe(html)
      expect(editor.state.selection).toMatchObject(expected)
      expect(onChange).not.toHaveBeenCalled()
      await act(async () => {
        editor.view.dispatch(editor.state.tr.insertText('X'))
      })
      expect(editor.getText()).toBe(anchor === head ? `hello ${href}Xworld` : 'X world')
    },
  )

  it.each([
    { anchor: 3, head: 3, action: 'Enter', before: 'he', after: 'llo', twoInvalid: false },
    { anchor: 2, head: 5, action: 'Enter', before: 'h', after: 'o', twoInvalid: true },
    { anchor: 5, head: 2, action: 'Escape', before: 'h', after: 'o', twoInvalid: false },
    { anchor: 5, head: 2, action: 'Cancel', before: 'h', after: 'o', twoInvalid: false },
  ])(
    'repairs or cancels the pending HTML paste on $action ($anchor -> $head)',
    async ({ anchor, head, action, before, after, twoInvalid }) => {
      let editor!: Editor
      const onChange = vi.fn()
      await render(
        <RichEditor
          html={`<p><a href="${href}">hello</a> world</p>`}
          disabled={false}
          onChange={onChange}
          editorRef={(value) => {
            editor = value
          }}
        />,
      )
      const surface = editor.view.dom
      const original = editor.getHTML()
      await act(async () => {
        editor.view.setProps({ handleScrollToSelection: () => true })
        const { tr } = editor.state
        editor.view.dispatch(tr.setSelection(TextSelection.create(tr.doc, anchor, head)))
        editor.view.focus()
      })
      const invalid = 'mailto:ok@example.org?cc=a@example.org%2Cbad%2Cb@example.org'
      const invalidLast = 'mailto:last'
      const first = 'https://example.org/first'
      const last = 'mailto:last@example.org'
      const html = `<p><a href="${first}">first</a> <strong><a href="${invalid}">bad</a></strong> <a href="${twoInvalid ? invalidLast : last}">last</a></p>`
      const paste = new Event('paste', { bubbles: true, cancelable: true })
      Object.defineProperty(paste, 'clipboardData', {
        value: {
          types: ['text/html', 'text/plain'],
          files: [],
          getData: (type: string) => (type === 'text/html' ? html : 'first bad last'),
        },
      })
      await act(async () => {
        surface.dispatchEvent(paste)
      })
      await settle()
      expect(paste.defaultPrevented).toBe(true)
      const input = document.getElementById('compose-link') as HTMLInputElement
      expect(document.activeElement).toBe(input)
      expectLinkTitle(input, 'personalMail.repairPastedLink')
      const dialog = input.closest('[role="dialog"]')!
      const descriptionId = dialog.getAttribute('aria-describedby')!
      expect(document.getElementById(descriptionId)?.textContent).toBe(
        'personalMail.repairPastedLinkHint',
      )
      expect(input.value).toBe(invalid)
      expect(input.getAttribute('aria-invalid')).toBe('true')
      expect(input.getAttribute('aria-describedby')).toBe('compose-link-error')
      const error = document.getElementById('compose-link-error')
      expect(error?.getAttribute('role')).toBe('alert')
      expect(error?.textContent).toBe('personalMail.linkInvalidMailto')
      await key(input, 'Enter')
      expect(document.activeElement).toBe(input)
      expect(editor.getHTML()).toBe(original)
      expect(editor.state.selection).toMatchObject({ anchor, head })
      expect(onChange).not.toHaveBeenCalled()

      // Make restoring the captured paste position observable even if blur keeps the selection.
      await act(async () => {
        editor.commands.setTextSelection(7)
      })
      const corrected = invalid.replace('%2Cbad%2C', '%2Ccopy@example.org%2C')
      const fill = async (value: string) => {
        await act(async () => {
          Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(
            input,
            value,
          )
          input.dispatchEvent(new Event('input', { bubbles: true }))
        })
      }
      await fill(corrected)
      expect(input.hasAttribute('aria-describedby')).toBe(false)
      if (twoInvalid) {
        await key(input, 'Enter')
        expect(document.activeElement).toBe(input)
        expect(input.value).toBe(invalidLast)
        expect(input.getAttribute('aria-invalid')).toBe('true')
        expect(editor.getHTML()).toBe(original)
        expect(onChange).not.toHaveBeenCalled()
        await fill(last)
      }

      if (action === 'Cancel') {
        const cancel = [...dialog.querySelectorAll('button')].find(
          (button) => button.textContent === 'common.cancel',
        )!
        await act(async () => {
          cancel.focus()
          cancel.click()
        })
        await settle()
      } else {
        await key(input, action)
      }
      expect(document.getElementById('compose-link')).toBeNull()
      expect(document.activeElement).toBe(surface)

      const accepted = action === 'Enter'
      const inserted = 'first bad last'
      const end = Math.min(anchor, head) + inserted.length
      const returned = accepted ? { anchor: end, head: end } : { anchor, head }
      expect(editor.state.selection).toMatchObject(returned)
      if (accepted) {
        expect(editor.getText()).toBe(`${before}${inserted}${after} world`)
        expect(surface.querySelector('strong')?.textContent).toBe('bad')
        expect(
          [...surface.querySelectorAll('a')].map((a) => [a.textContent, a.getAttribute('href')]),
        ).toEqual([
          [before, href],
          ['first', first],
          ['bad', corrected],
          ['last', last],
          [after, href],
        ])
        expect(onChange).toHaveBeenCalledTimes(1)
        expect(onChange).toHaveBeenLastCalledWith({
          html: editor.getHTML(),
          text: editor.getText(),
        })
      } else {
        expect(editor.getHTML()).toBe(original)
        expect(surface.querySelector('a')?.getAttribute('href')).toBe(href)
        expect(onChange).not.toHaveBeenCalled()
      }

      const { trigger } = await reachLinkButton(surface)
      await key(trigger, 'Enter')
      const reopened = document.getElementById('compose-link') as HTMLInputElement
      expect(reopened.getAttribute('aria-invalid')).toBe('false')
      expect(document.getElementById('compose-link-error')).toBeNull()
      if (!accepted) {
        expectLinkTitle(reopened, 'personalMail.editLinkAddress')
        expect(reopened.value).toBe(href)
      }
      await key(reopened, 'Escape')
      expect(document.activeElement).toBe(trigger)
      await key(trigger, 'Escape')
      expect(document.activeElement).toBe(surface)
      expect(editor.state.selection).toMatchObject(returned)
      expect(onChange).toHaveBeenCalledTimes(accepted ? 1 : 0)
      await act(async () => {
        editor.view.dispatch(editor.state.tr.insertText('X'))
      })
      expect(editor.getText()).toBe(`${before}${accepted ? inserted : ''}X${after} world`)
      if (!accepted) {
        expect(surface.querySelector('a')?.textContent).toBe(`${before}X${after}`)
        expect(surface.querySelector('a')?.getAttribute('href')).toBe(href)
      }
      expect(onChange).toHaveBeenLastCalledWith({ html: editor.getHTML(), text: editor.getText() })
    },
  )

  it.each(['repair', 'cancel', 'plain', 'valid', 'valid-idn'])(
    'keeps clipboard slice whitespace and the next edit position on %s',
    async (mode) => {
      let editor!: Editor
      const onChange = vi.fn()
      const original = '<p>hello</p>'
      await render(
        <RichEditor
          html={original}
          disabled={false}
          onChange={onChange}
          editorRef={(value) => {
            editor = value
          }}
        />,
      )
      const surface = editor.view.dom
      const caret = 3
      await act(async () => {
        editor.view.setProps({ handleScrollToSelection: () => true })
        editor.commands.setTextSelection(caret)
        editor.view.focus()
      })

      const text = 'a  b'
      const invalid = 'mailto:bad'
      const valid = mode === 'valid' || mode === 'valid-idn'
      const corrected =
        mode === 'valid-idn' ? middleDotHref : valid ? paddedIpv6Href : 'mailto:user@example.org'
      const clipboardHref = valid ? corrected : invalid
      const html = `<strong data-pm-slice="0 0 []"><a href="${clipboardHref}">${text}</a></strong>`
      const paste = new Event('paste', { bubbles: true, cancelable: true })
      Object.defineProperty(paste, 'clipboardData', {
        value: {
          types: ['text/html', 'text/plain'],
          files: [],
          getData: (type: string) =>
            type === 'text/html' ? html : type === 'text/plain' ? text : '',
        },
      })
      // ProseMirror selects plain-text mode from the keydown that precedes the paste event.
      await key(surface, mode === 'plain' ? 'V' : 'v', {
        code: 'KeyV',
        keyCode: 86,
        ctrlKey: true,
        shiftKey: mode === 'plain',
      })
      await act(async () => {
        surface.dispatchEvent(paste)
      })
      await settle()
      expect(paste.defaultPrevented).toBe(true)

      if (mode === 'repair' || mode === 'cancel') {
        const input = document.getElementById('compose-link') as HTMLInputElement
        expect(document.activeElement).toBe(input)
        expectLinkTitle(input, 'personalMail.repairPastedLink')
        expect(input.value).toBe(invalid)
        expect(editor.getHTML()).toBe(original)
        expect(onChange).not.toHaveBeenCalled()
        if (mode === 'cancel') {
          await key(input, 'Escape')
        } else {
          await key(input, 'Enter')
          expect(document.activeElement).toBe(input)
          expect(input.getAttribute('aria-invalid')).toBe('true')
          expect(document.getElementById('compose-link-error')?.textContent).toBe(
            'personalMail.linkInvalidMailto',
          )
          expect(editor.getHTML()).toBe(original)
          expect(editor.state.selection).toMatchObject({ anchor: caret, head: caret })
          expect(onChange).not.toHaveBeenCalled()
          await act(async () => {
            Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(
              input,
              corrected,
            )
            input.dispatchEvent(new Event('input', { bubbles: true }))
          })
          await key(input, 'Enter')
        }
      }

      expect(document.getElementById('compose-link')).toBeNull()
      expect(document.activeElement).toBe(surface)
      const inserted = mode === 'cancel' ? '' : text
      const end = caret + inserted.length
      expect(editor.getText()).toBe(`he${inserted}llo`)
      expect(editor.state.selection).toMatchObject({ anchor: end, head: end })
      if (mode === 'repair' || valid) {
        expect(surface.querySelector('strong')?.textContent).toBe(text)
        expect(surface.querySelector('a')?.textContent).toBe(text)
        expect(surface.querySelector('a')?.getAttribute('href')).toBe(corrected)
      } else {
        expect(surface.querySelector('a, strong')).toBeNull()
      }

      const { trigger } = await reachLinkButton(surface)
      await key(trigger, 'Enter')
      const reopened = document.getElementById('compose-link') as HTMLInputElement
      expect(document.activeElement).toBe(reopened)
      expect(reopened.value).not.toBe(invalid)
      expect(reopened.getAttribute('aria-invalid')).toBe('false')
      expect(document.getElementById('compose-link-error')).toBeNull()
      const descriptionId = reopened.closest('[role="dialog"]')!.getAttribute('aria-describedby')!
      expect(document.getElementById(descriptionId)?.textContent).toBe('personalMail.linkHint')
      await key(reopened, 'Escape')
      expect(document.activeElement).toBe(trigger)
      await key(trigger, 'Escape')
      expect(document.activeElement).toBe(surface)
      expect(editor.state.selection).toMatchObject({ anchor: end, head: end })
      expect(onChange).toHaveBeenCalledTimes(mode === 'cancel' ? 0 : 1)
      await act(async () => {
        editor.view.dispatch(editor.state.tr.insertText('X'))
      })
      expect(editor.getText()).toBe(`he${inserted}Xllo`)
      expect(onChange).toHaveBeenLastCalledWith({ html: editor.getHTML(), text: editor.getText() })
    },
  )

  it.each([
    { anchor: 3, head: 3, expected: 'heXllo' },
    { anchor: 2, head: 5, expected: 'hXo' },
    { anchor: 5, head: 2, expected: 'hXo' },
  ])(
    'restores the original selection after editing an existing link ($anchor -> $head)',
    async ({ anchor, head, expected }) => {
      let editor!: Editor
      await render(
        <RichEditor
          html={`<p><a href="${href}">hello</a> world</p>`}
          disabled={false}
          onChange={vi.fn()}
          editorRef={(value) => {
            editor = value
          }}
        />,
      )
      const surface = editor.view.dom
      await act(async () => {
        const { tr } = editor.state
        editor.view.dispatch(tr.setSelection(TextSelection.create(tr.doc, anchor, head)))
        editor.view.focus()
      })
      await key(surface, 'k', { ctrlKey: true })
      const input = document.getElementById('compose-link') as HTMLInputElement
      expect(document.activeElement).toBe(input)
      expect(input.value).toBe(href)
      expectLinkTitle(input, 'personalMail.editLinkAddress')
      const nextHref = 'https://example.org/updated'
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(
          input,
          nextHref,
        )
        input.dispatchEvent(new Event('input', { bubbles: true }))
      })
      await key(input, 'Enter')
      expect(document.activeElement).toBe(surface)
      expect(editor.state.selection).toMatchObject({ anchor, head })
      expect(surface.querySelector('a')?.textContent).toBe('hello')
      expect(surface.querySelector('a')?.getAttribute('href')).toBe(nextHref)

      await act(async () => {
        editor.view.dispatch(editor.state.tr.insertText('X'))
      })
      expect(editor.getText()).toBe(`${expected} world`)
      expect(surface.querySelector('a')?.textContent).toBe(expected)
      expect(surface.querySelector('a')?.getAttribute('href')).toBe(nextHref)
    },
  )

  it.each(
    [
      { anchor: 3, head: 3, action: 'Enter', expected: 'heXllo' },
      { anchor: 2, head: 5, action: 'Enter', expected: 'hXo' },
      { anchor: 5, head: 2, action: 'Enter', expected: 'hXo' },
      { anchor: 5, head: 2, action: 'Escape', expected: 'hXo' },
    ].flatMap((fixture) =>
      ['mailto:user@[192.0.2.1]?subject=Test', paddedIpv6Href].map((updated) => ({
        ...fixture,
        updated,
      })),
    ),
  )(
    'keeps the next edit in the link after toolbar Enter and $action ($anchor -> $head, $updated)',
    async ({ anchor, head, action, expected, updated }) => {
      let editor!: Editor
      const onChange = vi.fn()
      await render(
        <RichEditor
          html={`<p><a href="${href}">hello</a> world</p>`}
          disabled={false}
          onChange={onChange}
          editorRef={(value) => {
            editor = value
          }}
        />,
      )
      const surface = editor.view.dom
      await act(async () => {
        const { tr } = editor.state
        editor.view.dispatch(tr.setSelection(TextSelection.create(tr.doc, anchor, head)))
        editor.view.focus()
      })
      const original = editor.getHTML()
      const { trigger } = await reachLinkButton(surface)
      expect(editor.state.selection).toMatchObject({ anchor, head })
      await key(trigger, 'Enter')
      const input = document.getElementById('compose-link') as HTMLInputElement
      expect(document.activeElement).toBe(input)
      expectLinkTitle(input, 'personalMail.editLinkAddress')
      expect(input.value).toBe(href)
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(
          input,
          updated,
        )
        input.dispatchEvent(new Event('input', { bubbles: true }))
      })
      await key(input, action)
      expect(document.getElementById('compose-link')).toBeNull()
      if (action === 'Escape') {
        expect(document.activeElement).toBe(trigger)
        expect(editor.getHTML()).toBe(original)
        expect(onChange).not.toHaveBeenCalled()
        await key(trigger, 'Escape')
      }
      const expectedHref = action === 'Enter' ? updated : href
      expect(document.activeElement).toBe(surface)
      expect(editor.state.selection).toMatchObject({ anchor, head })
      expect(surface.querySelector('a')?.textContent).toBe('hello')
      expect(surface.querySelector('a')?.getAttribute('href')).toBe(expectedHref)
      await act(async () => {
        editor.view.dispatch(editor.state.tr.insertText('X'))
      })
      expect(editor.getText()).toBe(`${expected} world`)
      expect(surface.querySelector('a')?.textContent).toBe(expected)
      expect(surface.querySelector('a')?.getAttribute('href')).toBe(expectedHref)
      expect(onChange).toHaveBeenLastCalledWith({ html: editor.getHTML(), text: editor.getText() })
    },
  )

  it.each([
    { anchor: 3, head: 3, expected: 'heXllo' },
    { anchor: 2, head: 5, expected: 'hXo' },
    { anchor: 5, head: 2, expected: 'hXo' },
  ])(
    'keeps the original selection for typing after toolbar unlink and Escape ($anchor -> $head)',
    async ({ anchor, head, expected }) => {
      let editor!: Editor
      const onChange = vi.fn()
      await render(
        <RichEditor
          html={`<p><a href="${href}">hello</a> world</p>`}
          disabled={false}
          onChange={onChange}
          editorRef={(value) => {
            editor = value
          }}
        />,
      )
      const surface = editor.view.dom
      await act(async () => {
        const { tr } = editor.state
        editor.view.dispatch(tr.setSelection(TextSelection.create(tr.doc, anchor, head)))
        editor.view.focus()
      })
      expect(surface.querySelector('a')?.textContent).toBe('hello')
      const { trigger, next: remove } = await reachLinkButton(surface)
      await key(trigger, 'ArrowRight')
      expect(document.activeElement).toBe(remove)
      expect(remove.getAttribute('aria-label')).toBe('personalMail.removeLink')
      await key(remove, 'Enter')
      await act(async () => {
        await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))
      })
      expect(document.activeElement).toBe(remove)
      expect(editor.state.selection).toMatchObject({ anchor, head })
      expect(surface.querySelector('a')).toBeNull()
      expect(editor.getHTML()).toBe('<p>hello world</p>')
      expect(onChange).toHaveBeenLastCalledWith({ html: '<p>hello world</p>', text: 'hello world' })

      await key(remove, 'Escape')
      expect(document.activeElement).toBe(surface)
      expect(editor.state.selection).toMatchObject({ anchor, head })
      await act(async () => {
        editor.view.dispatch(editor.state.tr.insertText('X'))
      })
      expect(editor.getText()).toBe(`${expected} world`)
      expect(editor.getHTML()).toBe(`<p>${expected} world</p>`)
      expect(onChange).toHaveBeenLastCalledWith({ html: editor.getHTML(), text: editor.getText() })

      onChange.mockClear()
      const position = editor.state.selection.head
      await key(surface, 'k', { ctrlKey: true })
      const input = document.getElementById('compose-link') as HTMLInputElement
      expect(document.activeElement).toBe(input)
      expectLinkTitle(input, 'personalMail.insertLinkAddress')
      expect(input.value).toBe('')
      await key(input, 'Escape')
      expect(document.activeElement).toBe(surface)
      expect(editor.state.selection).toMatchObject({ anchor: position, head: position })
      expect(onChange).not.toHaveBeenCalled()
    },
  )

  it.each(['Escape', 'Cancel'])(
    'returns to the Link button and preserves the backward selection on %s',
    async (action) => {
      let editor!: Editor
      const onChange = vi.fn()
      const html = '<p>hello world</p>'
      await render(
        <RichEditor
          html={html}
          disabled={false}
          onChange={onChange}
          editorRef={(value) => {
            editor = value
          }}
        />,
      )
      await act(async () => {
        const { tr } = editor.state
        editor.view.dispatch(tr.setSelection(TextSelection.create(tr.doc, 6, 1)))
        editor.view.focus()
      })
      const { trigger, next } = await reachLinkButton(editor.view.dom)
      expect(editor.state.selection).toMatchObject({ anchor: 6, head: 1 })
      await act(async () => trigger.click())
      const input = document.getElementById('compose-link')!
      expect(document.activeElement).toBe(input)
      // Make restoration observable even if the editor keeps its selection on blur.
      await act(async () => {
        editor.commands.setTextSelection(7)
      })
      expect(editor.state.selection).toMatchObject({ anchor: 7, head: 7 })
      if (action === 'Escape') {
        await key(input, 'Escape')
      } else {
        const cancel = [...document.querySelectorAll('[role="dialog"] button')].find(
          (button) => button.textContent === 'common.cancel',
        ) as HTMLButtonElement
        await act(async () => {
          cancel.focus()
          cancel.click()
        })
        await settle()
      }
      expect(document.getElementById('compose-link')).toBeNull()
      expect(document.activeElement).toBe(trigger)
      expect(editor.state.selection).toMatchObject({ anchor: 6, head: 1 })
      expect(editor.getHTML()).toBe(html)
      expect(onChange).not.toHaveBeenCalled()
      await key(trigger, 'ArrowRight')
      expect(document.activeElement).toBe(next)
    },
  )

  it.each([
    { anchor: 1, head: 6, command: 'bold', tag: 'strong' },
    { anchor: 1, head: 6, command: 'italic', tag: 'em' },
    { anchor: 6, head: 1, command: 'italic', tag: 'em' },
  ])(
    'keeps $command focused until Escape and replaces the selection on input ($anchor -> $head)',
    async ({ anchor, head, command, tag }) => {
      let editor!: Editor
      const onChange = vi.fn()
      await render(
        <RichEditor
          html="<p>hello world</p>"
          disabled={false}
          onChange={onChange}
          editorRef={(value) => {
            editor = value
          }}
        />,
      )
      const surface = editor.view.dom
      await act(async () => {
        const { tr } = editor.state
        editor.view.dispatch(tr.setSelection(TextSelection.create(tr.doc, anchor, head)))
        editor.view.focus()
      })
      expect(document.activeElement).toBe(surface)
      await key(surface, 'F10', { altKey: true })
      const toolbar = document.querySelector('[role="toolbar"]')!
      const buttons = [...toolbar.querySelectorAll('button')]
      expect(document.activeElement).toBe(buttons[0])
      expect(buttons.filter((button) => button.tabIndex === 0)).toHaveLength(1)
      if (command === 'italic') await key(buttons[0], 'ArrowRight')
      const trigger = buttons[command === 'italic' ? 1 : 0]
      expect(trigger.getAttribute('aria-label')).toBe(`personalMail.${command}`)
      expect(document.activeElement).toBe(trigger)
      await key(trigger, 'Enter')
      // Tiptap schedules focus on the next animation frame, after the click task.
      await act(async () => {
        await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))
      })
      expect(editor.getHTML()).toContain(`<${tag}>hello</${tag}> world`)
      expect(document.activeElement).toBe(trigger)
      expect(editor.state.selection).toMatchObject({ anchor, head, from: 1, to: 6 })
      await key(trigger, 'Escape')
      expect(document.activeElement).toBe(surface)
      expect(editor.state.selection).toMatchObject({ anchor, head, from: 1, to: 6 })
      await act(async () => {
        editor.view.dispatch(editor.state.tr.insertText('X'))
      })
      expect(editor.getText()).toBe('X world')
      expect(editor.getHTML()).toContain(`<${tag}>X</${tag}> world`)
      expect(onChange).toHaveBeenLastCalledWith({ html: editor.getHTML(), text: 'X world' })
    },
  )

  it('keeps the plain textarea and always sends html null', async () => {
    const onChange = vi.fn()
    await render(
      <ComposeBody
        format="plain"
        html={null}
        text="hello"
        disabled={false}
        blocked={false}
        onChange={onChange}
      />,
    )
    const textarea = document.getElementById('compose-body') as HTMLTextAreaElement
    expect(textarea.value).toBe('hello')
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(
        textarea,
        'hello there',
      )
      textarea.dispatchEvent(new Event('input', { bubbles: true }))
    })
    expect(onChange).toHaveBeenCalledWith({ html: null, text: 'hello there' })
  })

  it('mounts the rich editor without rewriting or autosaving the loaded draft', async () => {
    const onChange = vi.fn()
    await render(
      <RichEditor
        html="<p>Loaded <strong>rich</strong></p>"
        disabled={false}
        onChange={onChange}
      />,
    )
    const surface = document.querySelector('.ProseMirror') as HTMLElement
    expect(surface).toBeTruthy()
    expect(surface.getAttribute('contenteditable')).toBe('true')
    expect(surface.textContent).toContain('Loaded rich')
    // Mounting normalises nothing and schedules no save.
    expect(onChange).not.toHaveBeenCalled()
  })

  it('derives the HTML and text alternative from a real editor transaction', async () => {
    const onChange = vi.fn()
    let editor: Editor | undefined
    await render(
      <RichEditor
        html="<p>seed</p>"
        disabled={false}
        onChange={onChange}
        editorRef={(instance) => {
          editor = instance
        }}
      />,
    )
    expect(editor).toBeTruthy()
    await act(async () => {
      editor!.commands.setContent('<p>Edited <strong>rich</strong></p>')
    })
    expect(onChange).toHaveBeenCalled()
    const last = onChange.mock.calls.at(-1)![0]
    expect(last.html).toContain('Edited')
    expect(last.html).toContain('<strong>rich</strong>')
    expect(last.text).toContain('Edited rich')
  })

  it('renders an unsupported draft read-only and never raises a change', async () => {
    const onChange = vi.fn()
    await render(
      <ComposeBody
        format="rich"
        html='<table><tr><td>grid</td></tr></table><img src="https://example.org/pixel"><iframe src="https://example.org/frame"></iframe><script>alert(1)</script>'
        text=""
        disabled={false}
        blocked
        onChange={onChange}
      />,
    )
    const surface = document.getElementById('compose-body') as HTMLTextAreaElement
    expect(surface.readOnly).toBe(true)
    expect(surface.value).toBe('grid')
    expect(document.querySelector('.ProseMirror')).toBeNull()
    expect(document.querySelector('img,iframe,script')).toBeNull()
    expect(onChange).not.toHaveBeenCalled()
  })

  const overlongDomain = Array(5).fill('a'.repeat(63)).join('.')
  // Each decoded é label is seven ASCII octets (xn--9ca).
  const idnPrefix = Array(31).fill('%C3%A9').join('.')
  const mailboxPrefix = `mailto:${'%D1%8F'.repeat(32)}@${'a'.repeat(63)}.${'b'.repeat(63)}.`

  it.each([
    {
      invalid: 'mailto:info@co%C2%B7legi.cat',
      address: middleDotHref,
    },
    {
      invalid: `mailto:user@${overlongDomain}`,
      address: 'mailto:user@example.org',
    },
    {
      invalid: `mailto:ok@example.org?cc=first@example.org,bad@${overlongDomain},last@example.org`,
      address: 'mailto:ok@example.org?cc=first@example.org,copy@example.org,last@example.org',
    },
    {
      invalid: `mailto:user@${idnPrefix}.abcdef`,
      address: `mailto:user@${idnPrefix}.a`,
    },
    {
      invalid: `mailto:user@${idnPrefix}.abcde`,
      address: `mailto:user@${idnPrefix}.a`,
    },
    {
      // After IDN conversion .ab makes the mailbox 255 octets; .a makes it 254.
      invalid: `mailto:user@${idnPrefix}.ab?subject=A+B&body=x%26cc%3Dy`,
      address: `mailto:user@${idnPrefix}.a?subject=A+B&body=x%26cc%3Dy`,
    },
    ...['To', 'Cc', 'Bcc'].map((field) => ({
      invalid: `mailto:ok@example.org?${field}=first@example.org%2Cuser@${idnPrefix}.ab%2Clast@example.org`,
      address: `mailto:ok@example.org?${field}=first@example.org%2Cuser@${idnPrefix}.a%2Clast@example.org`,
    })),
    {
      invalid: `mailto:user@${'%C3%A9'.repeat(58)}.example.org`,
      address: `mailto:user@${'%C3%A9'.repeat(57)}.example.org`,
    },
    {
      invalid: `${mailboxPrefix}${'c'.repeat(62)}`,
      address: `${mailboxPrefix}${'c'.repeat(61)}`,
    },
    {
      invalid: 'mailto:user@[192.000.0002.001]',
      address: 'mailto:user@[192.000.002.001]',
    },
    {
      invalid: `mailto:ok@example.org?cc=a@example.org%2C${'a'.repeat(65)}@example.org%2Cb@example.org`,
      address: `mailto:ok@example.org?cc=a@example.org%2C${'a'.repeat(64)}@example.org%2Cb@example.org`,
    },
    {
      invalid: `mailto:${'%D1%8F'.repeat(32)}a@example.org`,
      address: `mailto:${'%D1%8F'.repeat(32)}@example.org`,
    },
    {
      invalid: `mailto:?to=${'a'.repeat(32)}.${'b'.repeat(32)}@example.org`,
      address: `mailto:?to=${'a'.repeat(32)}.${'b'.repeat(31)}@example.org`,
    },
    {
      invalid: `mailto:ok@example.org?bcc=%22${'%D1%8F'.repeat(30)}%40ba%22@example.org`,
      address: `mailto:ok@example.org?bcc=%22${'%D1%8F'.repeat(30)}%40b%22@example.org`,
    },
    {
      invalid: 'mailto:user@@example.org',
      address: 'mailto:user@example.org',
    },
    {
      invalid: 'mailto:user@%5BIPv6:2001:db8::1::2%5D?subject=Test',
      address: 'mailto:user@%5BIPv6:2001:db8::1%5D?subject=Test',
    },
    {
      invalid: 'mailto:?To=first@example.org,bad@[IPv6:1:2:3:4:5:6:7],last@example.org',
      address: 'mailto:?To=first@example.org,user@[IPv6:1:2:3:4:5:6:7:8],last@example.org',
    },
    {
      invalid: 'mailto:ok@example.org?Cc=a@[IPv6:::1],bad@[IPv6:2001:db8::12345],b@example.org',
      address: 'mailto:ok@example.org?Cc=a@[IPv6:::1],copy@[ipv6:2001:DB8::A],b@example.org',
    },
    {
      invalid:
        'mailto:ok@example.org?Bcc=a@example.org%2Cbad@%5BIPv6:::ffff:192.0.2.256%5D%2Cb@example.org',
      address:
        'mailto:ok@example.org?Bcc=a@example.org%2Ccopy@%5BIPv6:::ffff:192.0.2.1%5D%2Cb@example.org',
    },
    {
      invalid: 'mailto:user@[IPv6:::ffff:192.000.002.256]?subject=Test',
      address: paddedIpv6Href,
    },
    {
      invalid: 'mailto:user@[IPv6:::ffff:192.000.0002.001]?subject=Test',
      address: paddedIpv6Href,
    },
    {
      invalid: 'mailto:user@[IPv6:::1%5D:80%2Fextra%5B]',
      address: 'mailto:user@[IPv6:::1]',
    },
    {
      invalid: 'mailto:user@[192.0.2]?subject=Test',
      address: 'mailto:user@[192.0.2.1]?subject=Test',
    },
    {
      invalid: 'mailto:user@%5B192.0.2.1.0%5D?subject=Test',
      address: 'mailto:user@%5B192.0.2.1%5D?subject=Test',
    },
    {
      invalid: 'mailto:?To=user@[192.0.2.x]',
      address: 'mailto:?To=user@%5B192.0.2.1%5D',
    },
    {
      invalid: 'mailto:ok@example.org?Cc=first@[192.0.2.1],bad@[192.0.2.256],last@example.org',
      address: 'mailto:ok@example.org?Cc=first@[192.0.2.1],copy@[192.0.2.255],last@example.org',
    },
    {
      invalid: 'mailto:user@[192.0.2.1]?Bcc=ok@example.org%2Cbad@%5B256.0.2.1%5D',
      address: 'mailto:user@[192.0.2.1]?Bcc=ok@example.org%2Ccopy@%5B192.0.2.1%5D&subject=Test',
    },
    {
      invalid: 'mailto:%22a%20b@example.org?subject=Hello',
      address: 'mailto:%22a%20b%22@example.org?subject=Hello',
    },
    {
      invalid: 'mailto:ok@example.org?cc=%22a%5C%22@example.org',
      address: 'mailto:ok@example.org?cc=%22a%5C%22%2Cb%40c%22@example.org,copy@example.org',
    },
    {
      invalid: 'mailto:?to=%22a%22extra@example.org',
      address: 'mailto:?to=first@example.org%2C%22a%2Cb%40c%22%40example.org',
    },
    {
      invalid: 'mailto:ok@example.org?bcc=%22a%0Ab%22@example.org',
      address: 'mailto:ok@example.org?bcc=%22a%5C%5Cb%22@example.org',
    },
    {
      invalid: 'mailto:%22a%22@example.org%2C',
      address: 'mailto:%22a%22@example.org%2Cnext@example.org',
    },
    {
      invalid: 'mailto:ok@example.org?cc=user@@example.org',
      address: 'mailto:ok@example.org?cc=user+tag@example.org&subject=A+B&body=x%26cc%3Dy',
    },
    {
      invalid: 'mailto:?to=ok@example.org&To=user%40%40example.org',
      address: 'mailto:?to=ok@example.org',
    },
    {
      invalid: 'mailto:ok@example.org?to=first@example.org,user@@example.org',
      address: 'mailto:ok@example.org?to=first@example.org,user@example.org',
    },
    {
      invalid: 'mailto:ok@example.org?cc=a@example.org&C%63=b%40example.org%2Cbad',
      address: 'mailto:ok@example.org?cc=a@example.org&C%63=b%40example.org%2Cc%40example.org',
    },
    {
      invalid: 'mailto:ok@example.org?Bcc=user@@example.org&bcc=b@example.org',
      address: 'mailto:ok@example.org?Bcc=user%2Btag@example.org&bcc=b@example.org',
    },
    {
      invalid: 'mailto:ok@example.org?bcc=user%2540example.org',
      address: 'mailto:ok@example.org?bcc=user%2540tag@example.org&subject=100%25&body=a%0Ab',
    },
    {
      invalid: 'mailto:ok@example.org%2Cbad?to=user@example.org',
      address: 'mailto:ok@example.org%2Ca%40example.org?to=user@example.org',
    },
    {
      invalid: 'mailto:?cc=user@example.org',
      address: 'mailto:?TO=ok%40example.org&cc=user@example.org',
    },
  ])(
    'rejects $invalid at the cursor and inserts the corrected address',
    async ({ invalid, address }) => {
      let editor!: Editor
      const onChange = vi.fn()
      const html = '<p>hello world</p>'
      await render(
        <RichEditor
          html={html}
          disabled={false}
          onChange={onChange}
          editorRef={(value) => {
            editor = value
          }}
        />,
      )
      const surface = editor.view.dom
      await act(async () => {
        editor.commands.setTextSelection(7)
        editor.view.focus()
      })
      expect(editor.state.selection).toMatchObject({ anchor: 7, head: 7 })
      await key(surface, 'k', { ctrlKey: true })
      const input = document.getElementById('compose-link') as HTMLInputElement
      expectLinkTitle(input, 'personalMail.insertLinkAddress')
      const submit = async (value: string) => {
        await act(async () => {
          Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(
            input,
            value,
          )
          input.dispatchEvent(new Event('input', { bubbles: true }))
        })
        await key(input, 'Enter')
      }

      await submit(invalid)
      expect(input.value).toBe(invalid)
      expect(document.querySelector('[role="dialog"] #compose-link')).toBe(input)
      expect(document.activeElement).toBe(input)
      expect(input.getAttribute('aria-invalid')).toBe('true')
      expect(input.getAttribute('aria-describedby')).toBe('compose-link-error')
      const error = document.getElementById('compose-link-error')
      expect(error?.getAttribute('role')).toBe('alert')
      expect(error?.textContent).toBe('personalMail.linkInvalidMailto')
      expect(editor.getHTML()).toBe(html)
      expect(editor.getText()).toBe('hello world')
      expect(onChange).not.toHaveBeenCalled()

      await submit(address)
      expect(document.getElementById('compose-link')).toBeNull()
      expect(document.activeElement).toBe(surface)
      expect(surface.querySelector('a')?.textContent).toBe(address)
      expect(surface.querySelector('a')?.getAttribute('href')).toBe(address)
      expect(editor.getText()).toBe(`hello ${address}world`)
      expect(onChange).toHaveBeenCalledWith({ html: editor.getHTML(), text: editor.getText() })
      const cursor = 7 + address.length
      expect(editor.state.selection).toMatchObject({ anchor: cursor, head: cursor })
      await act(async () => {
        editor.view.dispatch(editor.state.tr.insertText('X'))
      })
      expect(editor.getText()).toBe(`hello ${address}Xworld`)
      expect(surface.querySelector('a')?.getAttribute('href')).toBe(address)

      const savedHtml = editor.getHTML()
      onChange.mockClear()
      await act(async () => {
        editor.commands.setTextSelection(8)
      })
      await key(surface, 'k', { ctrlKey: true })
      const reopened = document.getElementById('compose-link') as HTMLInputElement
      expect(document.activeElement).toBe(reopened)
      expectLinkTitle(reopened, 'personalMail.editLinkAddress')
      expect(reopened.value).toBe(address)
      expect(reopened.getAttribute('aria-invalid')).toBe('false')
      expect(reopened.hasAttribute('aria-describedby')).toBe(false)
      expect(document.getElementById('compose-link-error')).toBeNull()
      await key(reopened, 'Escape')
      expect(document.activeElement).toBe(surface)
      expect(editor.state.selection).toMatchObject({ anchor: 8, head: 8 })
      expect(editor.getHTML()).toBe(savedHtml)
      expect(onChange).not.toHaveBeenCalled()
    },
  )

  it('ignores physical KeyK without a shortcut modifier, with Alt or during IME input', async () => {
    const onChange = vi.fn()
    await render(<RichEditor html="<p>text</p>" disabled={false} onChange={onChange} />)
    const surface = document.querySelector('.ProseMirror') as HTMLElement
    await act(async () => surface.focus())
    for (const modifiers of [
      {},
      { ctrlKey: true, altKey: true },
      { metaKey: true, isComposing: true },
      { ctrlKey: true, keyCode: 229 },
    ]) {
      await key(surface, 'л', { code: 'KeyK', ...modifiers })
      expect(document.getElementById('compose-link')).toBeNull()
    }
    expect(onChange).not.toHaveBeenCalled()
  })

  it('renders icon-only formatting toolbar buttons and hides keyboard hint visually', async () => {
    await render(<RichEditor html="<p>text</p>" disabled={false} onChange={vi.fn()} />)
    expect(document.getElementById('compose-format-hint')?.className).toContain('sr-only')
    const toolbar = document.querySelector('[role="toolbar"]')!
    const buttons = [...toolbar.querySelectorAll('button')]
    expect(buttons).toHaveLength(6)
    for (const button of buttons) {
      expect(button.textContent).toBe('')
      expect(button.querySelector('svg')).not.toBeNull()
      expect(button.getAttribute('aria-label')).toBeTruthy()
    }
  })

  it('rejects an unsafe link address instead of inserting it', async () => {
    const onChange = vi.fn()
    await render(<RichEditor html="<p>text</p>" disabled={false} onChange={onChange} />)
    await act(async () => {
      ;[...document.querySelectorAll('button')]
        .find(
          (button) =>
            (button.getAttribute('aria-label') ?? button.textContent) === 'personalMail.link',
        )!
        .click()
    })
    const link = document.getElementById('compose-link') as HTMLInputElement
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(
        link,
        'javascript:alert(1)',
      )
      link.dispatchEvent(new Event('input', { bubbles: true }))
    })
    const apply = [...document.querySelectorAll('button')].find(
      (button) => button.textContent === 'personalMail.applyLink',
    )!
    await act(async () => apply.click())
    expect(document.body.textContent).toContain('personalMail.linkInvalid')
    expect((document.querySelector('.ProseMirror') as HTMLElement).innerHTML).not.toContain(
      'javascript:',
    )
  })
})
