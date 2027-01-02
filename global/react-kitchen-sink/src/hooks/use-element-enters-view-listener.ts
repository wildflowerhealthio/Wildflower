import { useEffect } from 'react'

/**
 * Call `onEnterView` whenever `intersectionTarget` scrolls into the viewport,
 * through an `IntersectionObserver`: the end of a list that loads its next
 * page as it comes into view, say.
 *
 * @remarks
 * The observer is built again whenever either argument changes, and an
 * observer reports whether its target is in view as soon as it starts
 * observing. So the element can mount, unmount or be replaced at any render,
 * and a new element is checked at once. A caller that should sometimes do
 * nothing says so inside the callback.
 *
 * A list that should look again once each page lands (an end still in view
 * loads the next page) keys its end on the pages loaded, so each page mounts
 * a new element. Not on the callback changing as a read starts and stops: a
 * page that lands before React renders the read as started leaves the
 * callback as it was, and the list stalls with its end in view.
 *
 * The element is a value, not a ref: hold it in state set by a callback ref,
 * so each mount and unmount renders, and runs the effect again.
 *
 * @example
 * ```tsx
 * const [listEndIntersectionTarget, setListEndIntersectionTarget] =
 *   useState<HTMLDivElement | null>(null)
 * const handleListEndEntersView = useCallback(() => {
 *   if (!isFetchingNextPage) void fetchNextPage()
 * }, [isFetchingNextPage, fetchNextPage])
 * useElementEntersViewListener(listEndIntersectionTarget, handleListEndEntersView)
 * {hasNextPage ? (
 *   <div key={data?.pages.length} ref={setListEndIntersectionTarget} aria-hidden="true" />
 * ) : null}
 * ```
 *
 * @param intersectionTarget - The element to watch, or `null` while there is none.
 * @param onEnterView - What to run each time the element enters the viewport.
 */
const useElementEntersViewListener = (
  intersectionTarget: Element | null,
  onEnterView: () => void
): void => {
  useEffect(() => {
    if (intersectionTarget === null) return undefined
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) onEnterView()
    })
    observer.observe(intersectionTarget)
    return () => {
      observer.disconnect()
    }
  }, [intersectionTarget, onEnterView])
}

export { useElementEntersViewListener }
