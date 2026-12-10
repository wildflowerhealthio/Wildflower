import { useEffect, useState } from 'react'

/**
 * Whether `element` is wholly inside the viewport, watched through an
 * `IntersectionObserver` whose one threshold is the whole element in view,
 * so every move into or out of wholly in view is reported. True while there
 * is no element, and where there is no `IntersectionObserver` (jsdom), so
 * whatever a caller shows only while an element is out of view is an extra.
 *
 * @remarks
 * The element is a value, not a ref: hold it in state set by a callback ref,
 * so each mount and unmount renders, and runs the effect again.
 *
 * @example
 * ```tsx
 * const [place, setPlace] = useState<HTMLDivElement | null>(null)
 * const isDocked = !useIsWhollyInView(place)
 * <div ref={setPlace} className={isDocked ? 'bar bar--docked' : 'bar'} />
 * ```
 *
 * @param element - The element to watch, or `null` while there is none.
 * @returns Whether it is wholly in view now.
 */
const useIsWhollyInView = (element: Element | null): boolean => {
  const [elementOutOfView, setElementOutOfView] = useState<Element | null>(null)
  useEffect(() => {
    if (element === null || typeof IntersectionObserver === 'undefined') return undefined
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry === undefined) return
        setElementOutOfView(entry.intersectionRatio < 1 ? element : null)
      },
      { threshold: 1 }
    )
    observer.observe(element)
    return () => {
      observer.disconnect()
    }
  }, [element])
  // Held as the element found out of view, so a swapped or removed element
  // is in view until its own observer says otherwise.
  return elementOutOfView === null || elementOutOfView !== element
}

export { useIsWhollyInView }
