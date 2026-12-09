import { type RefObject, useEffect } from 'react'

/**
 * Call `onEnterView` whenever the element `intersectionTarget` holds scrolls
 * into the viewport, through an `IntersectionObserver`: the end of a list
 * that loads its next page as it comes into view, say.
 *
 * @remarks
 * The observer is built again whenever `onEnterView` changes, and an observer
 * reports whether its target is in view as soon as it starts observing. So a
 * callback whose identity follows what it depends on (a `useCallback` over
 * whether a page is loading) fires again once that changes while the target
 * is still in view: a list end still showing after a page lands loads the
 * next one. A caller that should sometimes do nothing says so inside the
 * callback.
 *
 * The element must be in the DOM when the effect runs: a ref that is filled
 * on a later render does not run it again, so render the target
 * unconditionally.
 *
 * @example
 * ```tsx
 * const listEndIntersectionTargetRef = useRef<HTMLDivElement | null>(null)
 * const handleListEndEntersView = useCallback(() => {
 *   if (hasNextPage && !isFetchingNextPage) void fetchNextPage()
 * }, [hasNextPage, isFetchingNextPage, fetchNextPage])
 * useElementEntersViewListener(listEndIntersectionTargetRef, handleListEndEntersView)
 * <div ref={listEndIntersectionTargetRef} aria-hidden="true" />
 * ```
 *
 * @param intersectionTarget - The ref holding the element to watch.
 * @param onEnterView - What to run each time the element enters the viewport.
 */
const useElementEntersViewListener = (
  intersectionTarget: RefObject<Element | null>,
  onEnterView: () => void
): void => {
  useEffect(() => {
    const element = intersectionTarget.current
    if (element === null) return undefined
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) onEnterView()
    })
    observer.observe(element)
    return () => {
      observer.disconnect()
    }
  }, [intersectionTarget, onEnterView])
}

export { useElementEntersViewListener }
