import { useState } from 'react'

/** Where copying a text to the clipboard stands. */
type CopyOutcome = 'idle' | 'copied' | 'refused'

/** Copying one text to the clipboard: where it stands, and how to copy it. */
interface CopyToClipboard {
  readonly outcome: CopyOutcome
  readonly copy: () => Promise<void>
}

/**
 * Copies `text` to the clipboard on request, and says how the last copy of
 * it ended: `idle` before the first, and again once `text` changes.
 *
 * @remarks
 * The clipboard needs a focused, secure page and may still refuse, so a
 * caller shows the text itself, to copy by hand. `copy` never rejects.
 */
const useCopyToClipboard = (text: string): CopyToClipboard => {
  const [lastCopy, setLastCopy] = useState<{
    readonly text: string
    readonly outcome: CopyOutcome
  }>({ text, outcome: 'idle' })
  const copy = async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(text)
      setLastCopy({ text, outcome: 'copied' })
    } catch {
      setLastCopy({ text, outcome: 'refused' })
    }
  }
  return { outcome: lastCopy.text === text ? lastCopy.outcome : 'idle', copy }
}

export { useCopyToClipboard, type CopyOutcome, type CopyToClipboard }
