import { cn } from '@wildflowerhealthio/react-kitchen-sink'
import {
  useId,
  useLayoutEffect,
  useRef,
  type JSX,
  type ReactNode,
  type SyntheticEvent,
} from 'react'

import styles from './dialog.module.css'

/**
 * How wide a {@link Dialog} is: `screen`, the viewport less a margin each
 * side; `column`, no wider than the page column (720px, `.page`'s cap).
 */
type DialogWidth = 'screen' | 'column'

type DialogProps = {
  readonly open: boolean
  readonly onClose: () => void
  /**
   * A dismissable dialog is asked to close: ESC, its × or a backdrop click,
   * each a cancelable `cancel` event. `preventDefault` keeps it open, so a
   * consumer with something to lose can ask first. A browser may close the
   * dialog without letting it be refused (Chromium does on ESC when there
   * has been no click or keystroke since the last refusal, and may close
   * dialogs opened since together): it is then asked once the dialog has
   * closed, and a refusal shows the dialog again. A dialog closed so while
   * one shown over it is still open shows again too, under it.
   */
  readonly onCancel?: (event: SyntheticEvent<HTMLDialogElement>) => void
  readonly title?: ReactNode
  readonly children: ReactNode
  readonly className?: string
  /** How wide the dialog is (`DialogWidth`). Defaults to `screen`. */
  readonly width?: DialogWidth
  /**
   * Whether the user may dismiss the dialog without an explicit
   * action. Defaults to `true` (regular dialog behaviour: backdrop
   * click closes, the × button is shown, the native `cancel` event —
   * including ESC — closes the dialog).
   *
   * `false` is for blocking flows where the host needs an answer
   * before the user can move on (the telemetry consent dialog in
   * particular). The × button is hidden, backdrop clicks are ignored,
   * the element carries `closedby="none"` so ESC is not a close
   * request, `cancel` is `preventDefault`'d, and `onCancel` is *not*
   * invoked — a non-dismissable dialog has nothing meaningful to do on
   * cancel, so forwarding the event would invite consumers to wire
   * deny/close logic into it accidentally. If the browser closes the
   * dialog anyway while `open` is still `true` (Chrome does on a second
   * ESC where `closedby` is unsupported), it is shown again and
   * `onClose` is not called: only the consumer setting `open` to
   * `false` closes it.
   */
  readonly dismissable?: boolean
}

/** The dialogs shown, in the order they were shown: of those still open, the last is on top. */
let shownInOrder: readonly HTMLDialogElement[] = []

/** Show `node` as a modal dialog, on top of every other. */
const showOnTop = (node: HTMLDialogElement): void => {
  node.showModal()
  shownInOrder = [...shownInOrder.filter((shown) => shown !== node && shown.isConnected), node]
}

/** The dialogs shown after `node` that are still open and on the page: those over it. */
const openOver = (node: HTMLDialogElement): readonly HTMLDialogElement[] =>
  shownInOrder
    .slice(shownInOrder.indexOf(node) + 1)
    .filter((shown) => shown.isConnected && shown.open)

/** The element that last had focus in each dialog, its own and not a dialog's nested in it. */
const lastFocusedIn = new WeakMap<HTMLDialogElement, HTMLElement>()

/** Show `node` on top again, focus back where it was in it: `showModal` focuses its first control. */
const showOnTopRefocused = (node: HTMLDialogElement): void => {
  // Read first: showing it focuses its first control, which this records.
  const focused = lastFocusedIn.get(node)
  showOnTop(node)
  if (focused !== undefined && focused.isConnected && node.contains(focused)) focused.focus()
}

/**
 * The dialogs that closed in the current task, and the ones after it: a
 * close request the browser applies to several dialogs at once closes them
 * one event after another.
 */
const closedJustNow = new Set<HTMLDialogElement>()

/** Note that `node` closed just now, for the closes that follow in the same close request. */
const noteClosed = (node: HTMLDialogElement): void => {
  closedJustNow.add(node)
  setTimeout(() => closedJustNow.delete(node), 0)
}

/** Whether a dialog shown after `node` closed just now: the close request was meant for it. */
const isOverClosedJustNow = (node: HTMLDialogElement): boolean =>
  shownInOrder.slice(shownInOrder.indexOf(node) + 1).some((shown) => closedJustNow.has(shown))

/** Dialogs closed only to be shown again on top ({@link showAgainUnder}): their next `close` is not a close. */
const reshown = new WeakSet<HTMLDialogElement>()

/**
 * Show `node` again under `over`, the dialogs that were open over it:
 * showing it puts it on top, so each of those is closed and shown again,
 * in the order they were, its `close` ignored. Each has focus back where
 * it last was in it, so the topmost keeps it, and a confirm opened over
 * `node` hands it back there.
 */
const showAgainUnder = (node: HTMLDialogElement, over: readonly HTMLDialogElement[]): void => {
  showOnTopRefocused(node)
  for (const dialog of over) {
    reshown.add(dialog)
    dialog.close()
    showOnTopRefocused(dialog)
  }
}

/** Ask a dialog's `onCancel` whether `node` may close, as a cancelable `cancel` event: true unless it is refused. */
const isCloseAllowed = (node: HTMLDialogElement): boolean =>
  node.dispatchEvent(new Event('cancel', { cancelable: true }))

const Dialog = ({
  open,
  onClose,
  onCancel,
  title,
  children,
  className,
  width = 'screen',
  dismissable = true,
}: DialogProps): JSX.Element => {
  const ref = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  const previouslyFocusedRef = useRef<HTMLElement | null>(null)
  /** Whether the close under way was asked for and not refused: a `cancel` `onCancel` let through. */
  const isCloseAllowedRef = useRef(false)

  /**
   * Close as ESC does: a cancelable `cancel` event first, which `onCancel`
   * may refuse, then the close.
   */
  const requestClose = (): void => {
    const node = ref.current
    if (node !== null && isCloseAllowed(node)) node.close()
  }

  useLayoutEffect(() => {
    const node = ref.current
    if (node === null) return undefined
    if (open && !node.open) {
      previouslyFocusedRef.current =
        document.activeElement instanceof HTMLElement ? document.activeElement : null
      showOnTop(node)
    } else if (!open && node.open) {
      node.close()
    }
    return undefined
  }, [open])

  return (
    <dialog
      ref={ref}
      className={cn(styles['dialog'], styles[`dialog--${width}`], className)}
      aria-labelledby={title === undefined ? undefined : titleId}
      closedby={dismissable ? undefined : 'none'}
      onClose={(event) => {
        // A dialog nested in this one closed: React passes its `close` up
        // the component tree, though the DOM event does not bubble.
        if (event.target !== event.currentTarget) return
        // Closed only to be shown again on top of the dialog it is in.
        if (reshown.delete(event.currentTarget)) return
        noteClosed(event.currentTarget)
        // A blocking dialog the browser closed on its own, while the
        // consumer still holds it open: show it again, as if nothing
        // happened. `open` here is this render's prop, so a close the
        // consumer asked for (`open` now false) passes through.
        if (!dismissable && open) {
          if (ref.current?.open === false) showOnTop(ref.current)
          return
        }
        // A close no `cancel` was let through for, while the consumer still
        // holds the dialog open: the browser closed it without letting it be
        // refused, maybe with the dialogs over it. Show it again, under
        // them, with focus back where it was. It stays if one of those is
        // still open (it refused, and showed again), or if asked now the
        // answer is no; it is asked while shown, so a confirm the consumer
        // opens goes over it and hands focus back there. Else it closes
        // again, that close ignored. With nothing over it and no
        // `onCancel` to ask, the close stands. When the close request closed
        // a dialog over it first, it was that one's: this one shows again.
        const node = ref.current
        const wasAllowed = isCloseAllowedRef.current
        if (open && !wasAllowed && node !== null) {
          const over = openOver(node)
          // A dialog over it closed in the same close request, which was
          // meant for that one: show this one again, asking nothing.
          if (isOverClosedJustNow(node)) {
            showAgainUnder(node, over)
            return
          }
          if (over.length > 0 || onCancel !== undefined) {
            showAgainUnder(node, over)
            if (over.length > 0 || !isCloseAllowed(node)) return
            reshown.add(node)
            node.close()
          }
        }
        isCloseAllowedRef.current = false
        previouslyFocusedRef.current?.focus()
        previouslyFocusedRef.current = null
        onClose()
      }}
      onCancel={(event) => {
        // A dialog nested in this one was cancelled: it is not this one's.
        if (event.target !== event.currentTarget) return
        // ESC / native cancel: blocking dialogs swallow it; regular
        // dialogs forward it to the consumer (which typically closes).
        if (!dismissable) {
          event.preventDefault()
          return
        }
        // A close request the browser will not let be refused: the close
        // that follows asks instead.
        if (!event.cancelable) {
          isCloseAllowedRef.current = false
          return
        }
        onCancel?.(event)
        isCloseAllowedRef.current = !event.isDefaultPrevented()
      }}
      onFocus={(event) => {
        // Where focus is in this dialog, not in one nested in it, to put it
        // back when the dialog shows again.
        if (
          event.target instanceof HTMLElement &&
          event.target.closest('dialog') === event.currentTarget
        )
          lastFocusedIn.set(event.currentTarget, event.target)
      }}
      onClick={(event) => {
        // Backdrop click closes only when dismissable, as ESC does.
        if (dismissable && event.target === event.currentTarget) requestClose()
      }}
    >
      <header className={styles['dialog__header']}>
        <h2 id={titleId} className={cn('text-heading-4', styles['dialog__title'])}>
          {title}
        </h2>
        {dismissable ? (
          <button
            type="button"
            aria-label="Close"
            className={styles['dialog__close']}
            onClick={requestClose}
          >
            &#215;
          </button>
        ) : null}
      </header>
      <div className={styles['dialog__body']}>{children}</div>
    </dialog>
  )
}

export { Dialog, type DialogProps, type DialogWidth }
