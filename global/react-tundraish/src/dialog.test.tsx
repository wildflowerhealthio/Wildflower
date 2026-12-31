import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { useState, type JSX } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'

import { Dialog } from './dialog.tsx'

// jsdom does not implement the native <dialog> element. Stub the methods we
// rely on per-test and restore the original descriptors after so the patches
// don't leak across test files.
const originalShowModalDescriptor = Object.getOwnPropertyDescriptor(
  HTMLDialogElement.prototype,
  'showModal'
)
const originalCloseDescriptor = Object.getOwnPropertyDescriptor(
  HTMLDialogElement.prototype,
  'close'
)

const restoreOrDelete = (
  key: 'showModal' | 'close',
  descriptor: PropertyDescriptor | undefined
): void => {
  if (descriptor === undefined) {
    Reflect.deleteProperty(HTMLDialogElement.prototype, key)
  } else {
    Object.defineProperty(HTMLDialogElement.prototype, key, descriptor)
  }
}

beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function showModal(): void {
    this.setAttribute('open', '')
  }
  HTMLDialogElement.prototype.close = function close(): void {
    this.removeAttribute('open')
    this.dispatchEvent(new Event('close'))
  }
})

afterEach(() => {
  restoreOrDelete('showModal', originalShowModalDescriptor)
  restoreOrDelete('close', originalCloseDescriptor)
  document.body.innerHTML = ''
  vi.restoreAllMocks()
})

const ControlledDialog = ({
  initialOpen,
  onClose,
}: {
  readonly initialOpen: boolean
  readonly onClose?: () => void
}): JSX.Element => {
  const [open, setOpen] = useState(initialOpen)
  return (
    <Dialog
      open={open}
      onClose={() => {
        onClose?.()
        setOpen(false)
      }}
    >
      Body
    </Dialog>
  )
}

const ControlledDialogNonDismissable = ({
  initialOpen,
  onClose,
}: {
  readonly initialOpen: boolean
  readonly onClose?: () => void
}): JSX.Element => {
  const [open, setOpen] = useState(initialOpen)
  return (
    <Dialog
      open={open}
      dismissable={false}
      onClose={() => {
        onClose?.()
        setOpen(false)
      }}
    >
      Body
    </Dialog>
  )
}

/** The dialog named "Edit". */
const editDialog = (): HTMLDialogElement => {
  const dialog = screen.getByRole('dialog', { name: 'Edit' })
  if (!(dialog instanceof HTMLDialogElement)) throw new Error('expected a <dialog>')
  return dialog
}

describe('Dialog', () => {
  it('calls showModal when transitioning from closed to open', () => {
    // Arrange
    const showModal = vi.spyOn(HTMLDialogElement.prototype, 'showModal')
    const { rerender } = render(
      <Dialog open={false} onClose={vi.fn()}>
        Body
      </Dialog>
    )

    // Act
    rerender(
      <Dialog open={true} onClose={vi.fn()}>
        Body
      </Dialog>
    )

    // Assert
    expect(showModal).toHaveBeenCalledTimes(1)
  })

  it('calls close when transitioning from open to closed', () => {
    // Arrange
    const close = vi.spyOn(HTMLDialogElement.prototype, 'close')
    const { rerender } = render(
      <Dialog open={true} onClose={vi.fn()}>
        Body
      </Dialog>
    )
    close.mockClear() // ignore close() that may fire from initial mount under StrictMode

    // Act
    rerender(
      <Dialog open={false} onClose={vi.fn()}>
        Body
      </Dialog>
    )

    // Assert — close should be called at least once during the close transition
    expect(close).toHaveBeenCalled()
  })

  it('fires onClose exactly once when the user clicks the backdrop', () => {
    // Arrange
    const onClose = vi.fn()
    render(<ControlledDialog initialOpen={true} onClose={onClose} />)
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion
    const dialog = document.querySelector('dialog') as HTMLDialogElement

    // Act — clicking on the dialog itself (currentTarget === target) is the
    // backdrop in this component's model.
    fireEvent.click(dialog, { target: dialog })

    // Assert
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('forwards the cancel event to the onCancel prop', () => {
    // Arrange
    const onCancel = vi.fn()
    render(
      <Dialog open={true} onClose={vi.fn()} onCancel={onCancel}>
        Body
      </Dialog>
    )
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion
    const dialog = document.querySelector('dialog') as HTMLDialogElement

    // Act
    fireEvent(dialog, new Event('cancel', { bubbles: false, cancelable: true }))

    // Assert
    expect(onCancel).toHaveBeenCalledTimes(1)
  })

  it('takes neither the close nor the cancel of a dialog nested in it', () => {
    // Arrange
    const outer = { onClose: vi.fn(), onCancel: vi.fn() }
    const inner = { onClose: vi.fn(), onCancel: vi.fn() }
    render(
      <Dialog open={true} title="Outer" {...outer}>
        <Dialog open={true} title="Inner" {...inner}>
          Body
        </Dialog>
      </Dialog>
    )
    const innerDialog = screen.getByRole('dialog', { name: 'Inner' })

    // Act
    fireEvent(innerDialog, new Event('cancel', { bubbles: false, cancelable: true }))
    act(() => {
      fireEvent.click(within(innerDialog).getByRole('button', { name: 'Close' }))
    })

    // Assert
    expect({
      outer: [outer.onClose.mock.calls.length, outer.onCancel.mock.calls.length],
      inner: [inner.onClose.mock.calls.length, inner.onCancel.mock.calls.length],
    }).toEqual({ outer: [0, 0], inner: [1, 2] })
  })

  it('asks onCancel before its × or a backdrop click closes it, and stays open when refused', () => {
    // Arrange
    const onClose = vi.fn()
    const refusals: string[] = []
    render(
      <Dialog
        open={true}
        title="Edit"
        onClose={onClose}
        onCancel={(event) => {
          refusals.push(event.type)
          event.preventDefault()
        }}
      >
        Body
      </Dialog>
    )
    const dialog = screen.getByRole('dialog', { name: 'Edit' })

    // Act
    fireEvent.click(within(dialog).getByRole('button', { name: 'Close' }))
    fireEvent.click(dialog, { target: dialog })

    // Assert
    expect({
      refusals,
      closed: onClose.mock.calls.length,
      open: dialog.hasAttribute('open'),
    }).toEqual({
      refusals: ['cancel', 'cancel'],
      closed: 0,
      open: true,
    })
  })

  it('asks onCancel once the browser closes it without letting it be refused, and shows itself again when refused', () => {
    // Arrange
    const onClose = vi.fn()
    const asked: boolean[] = []
    render(
      <Dialog
        open={true}
        title="Edit"
        onClose={onClose}
        onCancel={(event) => {
          asked.push(event.cancelable)
          event.preventDefault()
        }}
      >
        Body
      </Dialog>
    )
    const dialog = editDialog()

    // Act — what Chromium does on ESC with no click or keystroke since the
    // last refusal: a cancel that cannot be refused, then the close.
    fireEvent(dialog, new Event('cancel', { bubbles: false, cancelable: false }))
    act(() => {
      dialog.close()
    })

    // Assert
    expect({ asked, closed: onClose.mock.calls.length, open: dialog.hasAttribute('open') }).toEqual(
      { asked: [true], closed: 0, open: true }
    )
  })

  it('closes, calling onClose once, when the browser closes it and onCancel lets it', () => {
    // Arrange
    const onClose = vi.fn()
    const onCancel = vi.fn()
    render(
      <Dialog open={true} title="Edit" onClose={onClose} onCancel={onCancel}>
        Body
      </Dialog>
    )
    const dialog = editDialog()

    // Act
    act(() => {
      dialog.close()
    })

    // Assert
    expect({
      asked: onCancel.mock.calls.length,
      closed: onClose.mock.calls.length,
      open: dialog.hasAttribute('open'),
    }).toEqual({ asked: 1, closed: 1, open: false })
  })

  it('shows itself again under a dialog shown over it that refused, when the browser closes both without letting them be refused', () => {
    // Arrange — a sheet, and an editor shown over it that has something to lose
    const sheetClosed = vi.fn()
    const editorClosed = vi.fn()
    render(
      <>
        <Dialog open={true} title="Sheet" onClose={sheetClosed}>
          Sheet
        </Dialog>
        <Dialog
          open={true}
          title="Editor"
          onClose={editorClosed}
          onCancel={(event) => {
            event.preventDefault()
          }}
        >
          Editor
        </Dialog>
      </>
    )
    const [sheet, editor] = ['Sheet', 'Editor'].map((name) => {
      const dialog = screen.getByRole('dialog', { name })
      if (!(dialog instanceof HTMLDialogElement)) throw new Error('expected a <dialog>')
      return dialog
    })
    if (sheet === undefined || editor === undefined) throw new Error('expected two dialogs')
    const shown: string[] = []
    // oxlint-disable-next-line typescript/unbound-method -- called on its element below
    const showModal = HTMLDialogElement.prototype.showModal
    vi.spyOn(HTMLDialogElement.prototype, 'showModal').mockImplementation(function (
      this: HTMLDialogElement
    ) {
      shown.push(this === sheet ? 'sheet' : 'editor')
      showModal.call(this)
    })

    // Act — what Chromium does with dialogs opened without a click or keystroke between: the topmost closes first
    act(() => {
      editor.close()
      sheet.close()
    })

    // Assert — the editor shows again, then the sheet, then the editor over it once more
    expect({
      open: [sheet.hasAttribute('open'), editor.hasAttribute('open')],
      closed: [sheetClosed.mock.calls.length, editorClosed.mock.calls.length],
      shown,
    }).toEqual({ open: [true, true], closed: [0, 0], shown: ['editor', 'sheet', 'editor'] })
  })

  it('puts focus back where it was in it when it shows itself again, not on the × showing it focuses', () => {
    // Arrange — showModal focuses the first control, as a browser's does
    vi.spyOn(HTMLDialogElement.prototype, 'showModal').mockImplementation(function (
      this: HTMLDialogElement
    ) {
      this.setAttribute('open', '')
      this.querySelector('button')?.focus()
    })
    render(
      <Dialog
        open={true}
        title="Edit"
        onClose={vi.fn()}
        onCancel={(event) => {
          event.preventDefault()
        }}
      >
        <textarea aria-label="JSON" />
      </Dialog>
    )
    const textarea = screen.getByRole('textbox', { name: 'JSON' })
    act(() => {
      textarea.focus()
    })

    // Act — the browser closes it without letting it be refused
    act(() => {
      editDialog().close()
    })

    // Assert
    expect({ open: editDialog().hasAttribute('open'), focused: document.activeElement }).toEqual({
      open: true,
      focused: textarea,
    })
  })

  it('shows itself again without asking when the close request closed a dialog shown over it first', () => {
    // Arrange — an editor with something to lose, and a confirm shown over it
    const asked = vi.fn()
    const confirmClosed = vi.fn()
    render(
      <>
        <Dialog
          open={true}
          title="Edit"
          onClose={vi.fn()}
          onCancel={(event) => {
            asked()
            event.preventDefault()
          }}
        >
          Editor
        </Dialog>
        <Dialog open={true} title="Confirm" onClose={confirmClosed}>
          Confirm
        </Dialog>
      </>
    )
    const confirm = screen.getByRole('dialog', { name: 'Confirm' })
    if (!(confirm instanceof HTMLDialogElement)) throw new Error('expected a <dialog>')

    // Act — Chromium closing both on one Escape, the confirm first
    act(() => {
      confirm.close()
      editDialog().close()
    })

    // Assert — the Escape was the confirm's: it closes, and the editor shows again unasked
    expect({
      asked: asked.mock.calls.length,
      confirmClosed: confirmClosed.mock.calls.length,
      editorOpen: editDialog().hasAttribute('open'),
    }).toEqual({ asked: 0, confirmClosed: 1, editorOpen: true })
  })

  it('counts no dialog that has left the page as over it', () => {
    // Arrange — a dialog shown over this one, then unmounted while open
    const onClose = vi.fn()
    const Host = ({ isOverShown }: { readonly isOverShown: boolean }): JSX.Element => (
      <>
        <Dialog open={true} title="Edit" onClose={onClose}>
          Editor
        </Dialog>
        {isOverShown ? (
          <Dialog open={true} title="Over" onClose={vi.fn()}>
            Over
          </Dialog>
        ) : null}
      </>
    )
    const { rerender } = render(<Host isOverShown={true} />)
    rerender(<Host isOverShown={false} />)
    const editor = editDialog()

    // Act — the browser closes it
    act(() => {
      editor.close()
    })

    // Assert — nothing is over it, and it has no onCancel: the close stands
    expect({ closed: onClose.mock.calls.length, open: editor.hasAttribute('open') }).toEqual({
      closed: 1,
      open: false,
    })
  })

  it('names the × close button "Close" for assistive tech', () => {
    // Arrange + Act
    render(
      <Dialog open={true} onClose={vi.fn()}>
        Body
      </Dialog>
    )

    // Assert — the glyph-only button carries an accessible name.
    expect(screen.getByRole('button', { name: 'Close' })).toBeDefined()
  })

  it('is named by its title for assistive tech', () => {
    // Arrange + Act
    render(
      <Dialog open={true} onClose={vi.fn()} title="Device Authorization">
        Body
      </Dialog>
    )

    // Assert
    expect(screen.getByRole('dialog', { name: 'Device Authorization' })).toBeDefined()
  })

  it('spans the screen unless asked to keep to the page column', () => {
    // Arrange + Act
    render(
      <>
        <Dialog open={true} onClose={vi.fn()} title="Screen">
          Body
        </Dialog>
        <Dialog open={true} onClose={vi.fn()} title="Column" width="column">
          Body
        </Dialog>
      </>
    )

    // Assert
    const widthClassOf = (name: string): readonly string[] =>
      [...screen.getByRole('dialog', { name }).classList].filter((c) => /dialog--/u.test(c))
    expect({ screen: widthClassOf('Screen'), column: widthClassOf('Column') }).toEqual({
      screen: [expect.stringContaining('dialog--screen')],
      column: [expect.stringContaining('dialog--column')],
    })
  })

  it('leaves ESC as a close request when dismissable', () => {
    // Arrange + Act
    render(
      <Dialog open={true} onClose={vi.fn()}>
        Body
      </Dialog>
    )

    // Assert
    expect(document.querySelector('dialog')?.hasAttribute('closedby')).toBe(false)
  })

  describe('non-dismissable (dismissable={false})', () => {
    it('omits the × close button', () => {
      // Arrange + Act
      render(
        <Dialog open={true} onClose={vi.fn()} dismissable={false}>
          Body
        </Dialog>
      )

      // Assert — the dismissable variant renders an `&#215;` text button.
      const closeButton = document.querySelector('button')
      expect(closeButton).toBeNull()
    })

    it('ignores backdrop clicks (no close, no onClose)', () => {
      // Arrange
      const onClose = vi.fn()
      const closeSpy = vi.spyOn(HTMLDialogElement.prototype, 'close')
      render(<ControlledDialogNonDismissable initialOpen={true} onClose={onClose} />)
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion
      const dialog = document.querySelector('dialog') as HTMLDialogElement
      closeSpy.mockClear()

      // Act
      fireEvent.click(dialog, { target: dialog })

      // Assert
      expect(closeSpy).not.toHaveBeenCalled()
      expect(onClose).not.toHaveBeenCalled()
    })

    it('preventDefaults the native cancel event and never calls onCancel', () => {
      // Arrange
      const onCancel = vi.fn()
      render(
        <Dialog open={true} onClose={vi.fn()} onCancel={onCancel} dismissable={false}>
          Body
        </Dialog>
      )
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion
      const dialog = document.querySelector('dialog') as HTMLDialogElement
      const cancelEvent = new Event('cancel', { bubbles: false, cancelable: true })

      // Act
      fireEvent(dialog, cancelEvent)

      // Assert
      expect(cancelEvent.defaultPrevented).toBe(true)
      expect(onCancel).not.toHaveBeenCalled()
    })

    it('opts out of close requests with closedby="none"', () => {
      // Arrange + Act
      render(
        <Dialog open={true} onClose={vi.fn()} dismissable={false}>
          Body
        </Dialog>
      )

      // Assert
      expect(document.querySelector('dialog')?.getAttribute('closedby')).toBe('none')
    })

    it('shows itself again, without calling onClose, when the browser closes it while open', () => {
      // Arrange
      const onClose = vi.fn()
      render(<ControlledDialogNonDismissable initialOpen={true} onClose={onClose} />)
      const dialog = document.querySelector('dialog')
      if (dialog === null) throw new Error('expected the dialog to render')

      // Act — what Chrome does on a second ESC with no activation between.
      act(() => dialog.close())

      // Assert
      expect(dialog.hasAttribute('open')).toBe(true)
      expect(onClose).not.toHaveBeenCalled()
    })

    it('closes, calling onClose once, when the consumer sets open to false', () => {
      // Arrange
      const onClose = vi.fn()
      const { rerender } = render(
        <Dialog open={true} onClose={onClose} dismissable={false}>
          Body
        </Dialog>
      )

      // Act
      rerender(
        <Dialog open={false} onClose={onClose} dismissable={false}>
          Body
        </Dialog>
      )

      // Assert
      expect(document.querySelector('dialog')?.hasAttribute('open')).toBe(false)
      expect(onClose).toHaveBeenCalledTimes(1)
    })
  })

  it('restores focus to the previously focused element on close', () => {
    // Arrange
    const opener = document.createElement('button')
    opener.textContent = 'Opener'
    document.body.appendChild(opener)
    opener.focus()
    expect(document.activeElement).toBe(opener)

    const { rerender } = render(
      <Dialog open={false} onClose={vi.fn()}>
        Body
      </Dialog>
    )
    rerender(
      <Dialog open={true} onClose={vi.fn()}>
        Body
      </Dialog>
    )

    // Act
    rerender(
      <Dialog open={false} onClose={vi.fn()}>
        Body
      </Dialog>
    )

    // Assert
    expect(document.activeElement).toBe(opener)
  })
})
