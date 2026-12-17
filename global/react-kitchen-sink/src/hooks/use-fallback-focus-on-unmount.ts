import { type RefObject, useLayoutEffect } from 'react'

/** What {@link useFallbackFocusOnUnmount} watches and where it sends focus. */
interface FallbackFocusOnUnmount {
  /** The element whose focus is handed off when the component unmounts. */
  readonly element: RefObject<HTMLElement | null>
  /** Where focus goes when the component unmounts while `element` holds it: an element that stays, focusable from script. */
  readonly fallbackFocus: RefObject<HTMLElement | null>
}

/**
 * When the component unmounts while `element` holds focus, move focus to
 * `fallbackFocus`, so it is not left on `<body>`. An unmount while focus is
 * elsewhere moves nothing.
 *
 * @remarks
 * It hands focus off in a layout effect's cleanup, which React runs as the
 * component unmounts, while its DOM is still in the document and before the
 * browser paints: focus inside `element` can still be seen and moved. A
 * plain effect's cleanup runs after the DOM is gone, when focus has already
 * fallen to `<body>`. Both elements are read when the effect is set up, as a
 * ref read in a cleanup may already have changed.
 *
 * @example
 * ```tsx
 * useFallbackFocusOnUnmount({ element: rowRef, fallbackFocus: headingRef })
 * ```
 */
const useFallbackFocusOnUnmount = ({ element, fallbackFocus }: FallbackFocusOnUnmount): void => {
  useLayoutEffect(() => {
    const elementAsMounted = element.current
    const fallbackFocusAsMounted = fallbackFocus.current
    const handFocusToFallbackAsElementLeaves = (): void => {
      const elementHoldsFocus = elementAsMounted?.contains(document.activeElement) === true
      if (elementHoldsFocus) fallbackFocusAsMounted?.focus()
    }
    return handFocusToFallbackAsElementLeaves
  }, [element, fallbackFocus])
}

export { useFallbackFocusOnUnmount }
export type { FallbackFocusOnUnmount }
