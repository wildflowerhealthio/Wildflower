/**
 * Native dialog test helpers: jsdom has no `<dialog>` `showModal` or
 * `close`, which `Dialog` calls. A test file that opens one stubs them for
 * each of its tests, and puts jsdom's own back after.
 *
 * @packageDocumentation
 */
import { afterEach, beforeEach } from 'vite-plus/test'

/** `showModal` as a test needs it: the dialog is open. */
function showModal(this: HTMLDialogElement): void {
  this.setAttribute('open', '')
}

/** `close` as a test needs it: the dialog is closed, and says so. */
function closeDialog(this: HTMLDialogElement): void {
  this.removeAttribute('open')
  this.dispatchEvent(new Event('close'))
}

/** Stub `showModal` and `close` on every `<dialog>` for each test of the calling file. */
const stubNativeDialogPerTest = (): void => {
  const originals = (['showModal', 'close'] as const).map(
    (key) => [key, Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, key)] as const
  )
  beforeEach(() => {
    HTMLDialogElement.prototype.showModal = showModal
    HTMLDialogElement.prototype.close = closeDialog
  })
  afterEach(() => {
    for (const [key, descriptor] of originals) {
      if (descriptor === undefined) Reflect.deleteProperty(HTMLDialogElement.prototype, key)
      else Object.defineProperty(HTMLDialogElement.prototype, key, descriptor)
    }
  })
}

export { stubNativeDialogPerTest }
