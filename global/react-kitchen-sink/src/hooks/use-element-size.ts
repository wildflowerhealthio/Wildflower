import { Option } from 'effect'
import { useEffect, useState } from 'react'

/** An element's border box, in CSS pixels. */
interface ElementSize {
  readonly width: number
  readonly height: number
}

/**
 * The size of `element`'s border box, kept current through a
 * `ResizeObserver`. None while there is no element, until the observer first
 * reports, and where there is no `ResizeObserver` (jsdom).
 *
 * @remarks
 * The element is a value, not a ref: hold it in state set by a callback ref,
 * so each mount and unmount renders, and runs the effect again.
 *
 * @example
 * ```tsx
 * const [card, setCard] = useState<HTMLDivElement | null>(null)
 * const cardSize = useElementSize(card)
 * <div ref={setCard} />
 * ```
 *
 * @param element - The element to measure, or `null` while there is none.
 * @returns Its border box's size, once known.
 */
const useElementSize = (element: Element | null): Option.Option<ElementSize> => {
  const [measured, setMeasured] = useState<Option.Option<readonly [Element, ElementSize]>>(
    Option.none()
  )
  useEffect(() => {
    if (element === null || typeof ResizeObserver === 'undefined') return undefined
    const observer = new ResizeObserver(([entry]) => {
      const borderBox = entry?.borderBoxSize[0]
      if (borderBox === undefined) return
      setMeasured(
        Option.some([element, { width: borderBox.inlineSize, height: borderBox.blockSize }])
      )
    })
    observer.observe(element, { box: 'border-box' })
    return () => {
      observer.disconnect()
    }
  }, [element])
  // Held beside the element it was measured on, so a swapped or removed
  // element has no size until its own observer reports.
  return measured.pipe(
    Option.filter(([measuredElement]) => measuredElement === element),
    Option.map(([, size]) => size)
  )
}

export { useElementSize }
export type { ElementSize }
