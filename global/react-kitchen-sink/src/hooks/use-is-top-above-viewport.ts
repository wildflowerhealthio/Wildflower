import { useLayoutEffect, useState } from 'react'

/**
 * Whether `box`'s top edge is above the viewport's, which is 0 in client
 * coordinates. A box whose top edge is on the viewport's is not.
 */
const isBoxTopAboveViewport = (box: DOMRectReadOnly): boolean => box.top < 0

/**
 * Whether `element`'s top edge is above the viewport's: the reader has
 * begun to scroll past it, or has. False while all of it shows, while it is
 * still below the viewport, while there is no element, and where there is no
 * `IntersectionObserver` (jsdom), so whatever a caller shows only once an
 * element is being scrolled past is an extra.
 *
 * Read from the element's box as soon as it mounts, before the browser
 * paints, so a page restored already scrolled past it says so from its first
 * frame. Then kept current through an `IntersectionObserver` whose root runs
 * on without end below the viewport: everything below the viewport counts as
 * in it, so the element is cut off only by the viewport's top, and its top
 * edge crossing that is reported, a jump straight from below the viewport to
 * above it (End, Home, a link) included.
 *
 * @remarks
 * The element is a value, not a ref: hold it in state set by a callback ref,
 * so each mount and unmount renders, and runs the effect again.
 *
 * @example
 * ```tsx
 * const [card, setCard] = useState<HTMLDivElement | null>(null)
 * const isCardTopScrolledPast = useIsTopAboveViewport(card)
 * <div ref={setCard} />
 * ```
 *
 * @param element - The element to watch, or `null` while there is none.
 * @returns Whether its top edge is above the viewport's now.
 */
const useIsTopAboveViewport = (element: Element | null): boolean => {
  const [elementAbove, setElementAbove] = useState<Element | null>(null)
  useLayoutEffect(() => {
    if (element === null || typeof IntersectionObserver === 'undefined') return undefined
    const report = (box: DOMRectReadOnly): void => {
      setElementAbove(isBoxTopAboveViewport(box) ? element : null)
    }
    report(element.getBoundingClientRect())
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry !== undefined) report(entry.boundingClientRect)
      },
      // Wholly shown and wholly cut off, so each crossing of the top edge and
      // each jump past the whole element is reported.
      { rootMargin: '0px 0px 1000000% 0px', threshold: [0, 1] }
    )
    observer.observe(element)
    return () => {
      observer.disconnect()
    }
  }, [element])
  // Held as the element found above, so a swapped or removed element is not
  // above until its own reading says so.
  return elementAbove !== null && elementAbove === element
}

export { useIsTopAboveViewport }
