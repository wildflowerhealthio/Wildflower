import { type RefObject, useLayoutEffect, useRef } from 'react'

/**
 * How far above the bottom, in CSS pixels, a reader scrolling down still
 * counts as back at the bottom: a line's breadth short of it is close enough,
 * and a fractional `scrollTop` is never exactly at it.
 */
const AT_BOTTOM_SLACK_PX = 24

/** The part of an element's scroll position that says where its bottom is. */
type ScrollPosition = Pick<HTMLElement, 'scrollTop' | 'scrollHeight' | 'clientHeight'>

/** Whether `position` is scrolled to its bottom, within {@link AT_BOTTOM_SLACK_PX}. */
const isNearBottom = ({ scrollTop, scrollHeight, clientHeight }: ScrollPosition): boolean =>
  scrollHeight - scrollTop - clientHeight <= AT_BOTTOM_SLACK_PX

/** Whether `position` is short of its very bottom, by more than a rounding. */
const isAboveBottom = ({ scrollTop, scrollHeight, clientHeight }: ScrollPosition): boolean =>
  scrollTop < scrollHeight - clientHeight - 1

/** What {@link useFollowBottom} gives: the region it scrolls, and the way back to its bottom. */
interface FollowBottom {
  /** The scrolling region, the element whose overflow scrolls. */
  readonly regionRef: RefObject<HTMLElement | null>
  /** Scroll the region to its bottom and follow it again, wherever the reader had scrolled to. */
  readonly returnToBottom: () => void
}

/**
 * A scrolling region that follows its bottom, as a chat does. While it
 * follows, the region scrolls to its bottom whenever one of `shown`, the
 * values it shows, is new since the last render, and whenever the region itself changes size (the window,
 * the on-screen keyboard). What grows without a new `shown`, a fold the
 * reader opens, stays where they opened it. It starts following; any scroll
 * up that leaves the bottom stops it, and scrolling back to the bottom or
 * `returnToBottom` starts it again.
 *
 * @remarks
 * Only a scroll upwards stops it. The region's own scroll to the bottom can
 * be reported after more content has arrived beneath it, and then no longer
 * reads as at the bottom, but it never moves up. Whether it follows is a
 * ref, not state: nothing renders from it.
 */
const useFollowBottom = (shown: readonly unknown[]): FollowBottom => {
  const regionRef = useRef<HTMLElement>(null)
  const following = useRef(true)
  const lastShown = useRef(shown)

  // Each render, after the new content is in the DOM and before it is painted.
  useLayoutEffect(() => {
    const arrived = shown.some((value, index) => value !== lastShown.current[index])
    lastShown.current = shown
    const region = regionRef.current
    if (arrived && following.current && region !== null) region.scrollTop = region.scrollHeight
  })

  // At commit, so the first resize the browser reports already finds it.
  useLayoutEffect(() => {
    const region = regionRef.current
    if (region === null) return undefined
    let lastScrollTop = region.scrollTop
    const readFollowing = (): void => {
      const scrolledUp = region.scrollTop < lastScrollTop
      lastScrollTop = region.scrollTop
      following.current =
        scrolledUp && isAboveBottom(region) ? false : following.current || isNearBottom(region)
    }
    const observer = new ResizeObserver(() => {
      if (following.current) region.scrollTop = region.scrollHeight
    })
    region.addEventListener('scroll', readFollowing, { passive: true })
    observer.observe(region)
    return (): void => {
      region.removeEventListener('scroll', readFollowing)
      observer.disconnect()
    }
  }, [])

  const returnToBottom = (): void => {
    following.current = true
    const region = regionRef.current
    if (region !== null) region.scrollTop = region.scrollHeight
  }

  return { regionRef, returnToBottom }
}

export { useFollowBottom }
export type { FollowBottom }
