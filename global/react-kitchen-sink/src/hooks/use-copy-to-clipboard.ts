import { useEffect, useState } from 'react'

/** Where copying a text to the clipboard stands. */
type CopyOutcome = 'idle' | 'copied' | 'refused'

/** Copying one text to the clipboard: where it stands, and how to copy it. */
interface CopyToClipboard {
  readonly outcome: CopyOutcome
  /** How many times a text has been copied, so an animation keyed by it plays again on each copy. */
  readonly copies: number
  readonly copy: () => Promise<void>
}

interface CopyToClipboardOptions {
  /** How long `copied` lasts before `idle` again, in milliseconds; until the next copy when left out. */
  readonly copiedForMs?: number
}

/** The last copy: the text it was of, how it ended, and how many have been made. */
interface LastCopy {
  readonly text: string
  readonly outcome: CopyOutcome
  readonly copies: number
}

/**
 * Copies `text` to the clipboard on request, and says how the last copy of
 * it ended: `idle` before the first, and again once `text` changes or
 * `copiedForMs` has passed since it was copied.
 *
 * @remarks
 * The clipboard needs a focused, secure page and may still refuse, so a
 * caller shows the text itself, to copy by hand. `copy` never rejects.
 */
const useCopyToClipboard = (
  text: string,
  { copiedForMs }: CopyToClipboardOptions = {}
): CopyToClipboard => {
  const [lastCopy, setLastCopy] = useState<LastCopy>({ text, outcome: 'idle', copies: 0 })
  useEffect(() => {
    if (lastCopy.outcome !== 'copied' || copiedForMs === undefined) return undefined
    const timer = setTimeout(() => {
      setLastCopy((previous) => ({ ...previous, outcome: 'idle' }))
    }, copiedForMs)
    return () => {
      clearTimeout(timer)
    }
  }, [lastCopy, copiedForMs])
  const copy = async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(text)
      setLastCopy(({ copies }) => ({ text, outcome: 'copied', copies: copies + 1 }))
    } catch {
      setLastCopy(({ copies }) => ({ text, outcome: 'refused', copies }))
    }
  }
  return {
    outcome: lastCopy.text === text ? lastCopy.outcome : 'idle',
    copies: lastCopy.copies,
    copy,
  }
}

export { useCopyToClipboard, type CopyOutcome, type CopyToClipboard }
