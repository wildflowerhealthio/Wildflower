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
  /**
   * Follow again from the next content shown, wherever the reader had
   * scrolled to, as a send does; returns what puts following back as it was,
   * for a send that shows nothing new.
   */
  readonly followNext: () => () => void
}

/**
 * A scrolling region that follows its bottom, as a chat does. Following
 * means the region was at its bottom as the reader last saw it. While it
 * follows, the region scrolls to its bottom whenever one of `shown`, the
 * values it shows, is new since the last render, and whenever the region
 * itself changes size (the window, the on-screen keyboard). When its
 * children change size with nothing new shown (a fold the reader opens or
 * closes), nothing scrolls, and whether it follows is read again from where
 * the region now is: a fold opened at the bottom leaves it above the bottom,
 * so it stops following, and what was opened stays put. It starts following;
 * a scroll up that leaves the bottom stops it, and scrolling back to the
 * bottom or `followNext` starts it again.
 *
 * @remarks
 * A scroll down never stops it: the region's own scroll to the bottom can be
 * reported after more content has arrived beneath it. A scroll up stops it
 * only if it leaves the bottom, so content shrinking beneath the reader,
 * which moves `scrollTop` up to the new bottom, keeps it following. Whether
 * it follows is a ref, not state: nothing renders from it. The children
 * watched are the ones the region holds as it mounts.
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
    const observer = new ResizeObserver((entries) => {
      const regionResized = entries.some(({ target }) => target === region)
      if (regionResized && following.current) region.scrollTop = region.scrollHeight
      // Content shown new was already followed, in the render that showed it.
      if (entries.some(({ target }) => target !== region)) {
        following.current = !isAboveBottom(region)
      }
    })
    region.addEventListener('scroll', readFollowing, { passive: true })
    for (const watched of [region, ...region.children]) observer.observe(watched)
    return (): void => {
      region.removeEventListener('scroll', readFollowing)
      observer.disconnect()
    }
  }, [])

  const followNext = (): (() => void) => {
    const wasFollowing = following.current
    following.current = true
    return () => {
      following.current = wasFollowing
    }
  }

  return { regionRef, followNext }
}

export { useFollowBottom }
export type { FollowBottom }
