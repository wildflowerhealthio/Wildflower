/**
 * Native dialog test helpers: jsdom has no `<dialog>` `showModal` or
 * `close`, which `Dialog` calls, and no inert page behind a modal one. A
 * test file that opens one stubs them for each of its tests, and puts
 * jsdom's own back after.
 *
 * @packageDocumentation
 */
import { afterEach, beforeEach } from 'vite-plus/test'

/** The dialogs `showModal` opened, the topmost last. */
let modalDialogs: HTMLDialogElement[] = []

/** The modal dialog on top, if one is open and still on the page. */
const topmostModalDialog = (): HTMLDialogElement | undefined =>
  modalDialogs.filter((dialog) => dialog.isConnected && dialog.open).at(-1)

/** `showModal` as a test needs it: the dialog is open, and the page behind it inert. */
function showModal(this: HTMLDialogElement): void {
  this.setAttribute('open', '')
  modalDialogs = [...modalDialogs.filter((dialog) => dialog !== this), this]
}

/** `close` as a test needs it: the dialog is closed, the page no longer inert, and it says so. */
function closeDialog(this: HTMLDialogElement): void {
  this.removeAttribute('open')
  modalDialogs = modalDialogs.filter((dialog) => dialog !== this)
  this.dispatchEvent(new Event('close'))
}

// oxlint-disable-next-line typescript-eslint/unbound-method -- called on its element below
const jsdomFocus = HTMLElement.prototype.focus

/** `focus` as a browser's: nothing happens on the page behind the topmost modal dialog. */
function focusUnlessInert(this: HTMLElement, options?: FocusOptions): void {
  const topmost = topmostModalDialog()
  if (topmost === undefined || topmost.contains(this)) jsdomFocus.call(this, options)
}

/**
 * Stub `showModal` and `close` on every `<dialog>` for each test of the
 * calling file or `describe`. While a modal dialog is open, `focus()` on an
 * element outside the topmost one does nothing, as a browser's does on the
 * inert page.
 */
const stubNativeDialogPerTest = (): void => {
  const dialogOriginals = (['showModal', 'close'] as const).map(
    (key) => [key, Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, key)] as const
  )
  const originalFocus = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'focus')
  beforeEach(() => {
    modalDialogs = []
    HTMLDialogElement.prototype.showModal = showModal
    HTMLDialogElement.prototype.close = closeDialog
    HTMLElement.prototype.focus = focusUnlessInert
  })
  afterEach(() => {
    modalDialogs = []
    for (const [key, descriptor] of dialogOriginals) {
      if (descriptor === undefined) Reflect.deleteProperty(HTMLDialogElement.prototype, key)
      else Object.defineProperty(HTMLDialogElement.prototype, key, descriptor)
    }
    if (originalFocus !== undefined)
      Object.defineProperty(HTMLElement.prototype, 'focus', originalFocus)
  })
}

export { stubNativeDialogPerTest }
