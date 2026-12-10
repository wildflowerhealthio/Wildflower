import { useLayoutEffect, useState } from 'react'

/**
 * Whether `box` lies wholly above the viewport, whose top is 0 in client
 * coordinates. An element touching the top edge from above is not.
 */
const isBoxAboveViewport = (box: DOMRectReadOnly): boolean => box.bottom < 0

/**
 * Whether `element` lies wholly above the viewport: the reader has scrolled
 * past it. False while it shows at all, while it is still below the
 * viewport, while there is no element, and where there is no
 * `IntersectionObserver` (jsdom), so whatever a caller shows only once an
 * element is scrolled past is an extra.
 *
 * Read from the element's box as soon as it mounts, before the browser
 * paints, so a page restored already scrolled past it says so from its first
 * frame. Then kept current through an `IntersectionObserver` whose root runs
 * on without end below the viewport: everything below the viewport counts as
 * in it, so the one crossing reported is the element's bottom passing the
 * viewport's top, a jump straight from below the viewport to above it (End,
 * Home, a link) included.
 *
 * @remarks
 * The element is a value, not a ref: hold it in state set by a callback ref,
 * so each mount and unmount renders, and runs the effect again.
 *
 * @example
 * ```tsx
 * const [card, setCard] = useState<HTMLDivElement | null>(null)
 * const isCardScrolledPast = useIsAboveViewport(card)
 * <div ref={setCard} />
 * ```
 *
 * @param element - The element to watch, or `null` while there is none.
 * @returns Whether it lies wholly above the viewport now.
 */
const useIsAboveViewport = (element: Element | null): boolean => {
  const [elementAbove, setElementAbove] = useState<Element | null>(null)
  useLayoutEffect(() => {
    if (element === null || typeof IntersectionObserver === 'undefined') return undefined
    const report = (box: DOMRectReadOnly): void => {
      setElementAbove(isBoxAboveViewport(box) ? element : null)
    }
    report(element.getBoundingClientRect())
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry !== undefined) report(entry.boundingClientRect)
      },
      { rootMargin: '0px 0px 1000000% 0px' }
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

export { useIsAboveViewport }
