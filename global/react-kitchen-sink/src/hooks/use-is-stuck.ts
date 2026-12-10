import { useEffect, useState } from 'react'

/**
 * Whether `stickyElement`, a `position: sticky` element, is stuck to the top
 * of the viewport: its top edge at its sticky `top` with the page scrolled
 * past where it sits in the flow. Watched through an `IntersectionObserver`
 * whose viewport top is pulled down to one pixel below that `top`, so a stuck
 * element pokes out of it, and whose bottom is pushed far down, so an element
 * below the window is wholly inside it: only sticking cuts it off, and every
 * jump to or from stuck crosses a threshold (wholly in, or not at all) the
 * observer reports; false while there is no element, or it is not
 * sticky (its `position` read at each report, so a media query that turns
 * stickiness off counts), and where there is no `IntersectionObserver`
 * (jsdom), so a stuck look is only ever an extra.
 *
 * @remarks
 * The element is a value, not a ref: hold it in state set by a callback ref,
 * so each mount and unmount renders, and runs the effect again.
 *
 * @example
 * ```tsx
 * const [bar, setBar] = useState<HTMLDivElement | null>(null)
 * const isStuck = useIsStuck(bar)
 * <div ref={setBar} className={isStuck ? 'bar bar--stuck' : 'bar'} />
 * ```
 *
 * @param stickyElement - The sticky element to watch, or `null` while there is none.
 * @returns Whether it is stuck to the top now.
 */
/** How far below the window the observed area reaches: past any page's length. */
const FAR_BELOW_PX = 1_000_000

const useIsStuck = (stickyElement: Element | null): boolean => {
  const [stuckElement, setStuckElement] = useState<Element | null>(null)
  useEffect(() => {
    if (stickyElement === null || typeof IntersectionObserver === 'undefined') return undefined
    const stickyTop = Number.parseFloat(getComputedStyle(stickyElement).top) || 0
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry === undefined) return
        const isStuck =
          getComputedStyle(stickyElement).position === 'sticky' &&
          entry.intersectionRatio < 1 &&
          entry.boundingClientRect.top <= stickyTop + 1
        setStuckElement(isStuck ? stickyElement : null)
      },
      { threshold: [0, 1], rootMargin: `-${stickyTop + 1}px 0px ${FAR_BELOW_PX}px 0px` }
    )
    observer.observe(stickyElement)
    return () => {
      observer.disconnect()
    }
  }, [stickyElement])
  // Held as the element found stuck, so a swapped or removed element is
  // not stuck until its own observer says so.
  return stuckElement !== null && stuckElement === stickyElement
}

export { useIsStuck }
