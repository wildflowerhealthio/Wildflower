import { type RefObject, useEffect, useRef } from 'react'

/**
 * How far above the bottom, in CSS pixels, a scrolling region still counts
 * as at the bottom: a reader a line's breadth short of it has not scrolled
 * away, and a fractional `scrollTop` is never exactly at it.
 */
const AT_BOTTOM_SLACK_PX = 24

/** The part of an element's scroll position that says whether it is at the bottom. */
type ScrollPosition = Pick<HTMLElement, 'scrollTop' | 'scrollHeight' | 'clientHeight'>

/** Whether `position` is scrolled to its bottom, within {@link AT_BOTTOM_SLACK_PX}. */
const isAtBottom = ({ scrollTop, scrollHeight, clientHeight }: ScrollPosition): boolean =>
  scrollHeight - scrollTop - clientHeight <= AT_BOTTOM_SLACK_PX

/** What {@link useFollowBottom} gives: the region it watches, and the way back to its bottom. */
interface FollowBottom {
  /** The scrolling region, the element whose overflow scrolls. */
  readonly regionRef: RefObject<HTMLElement | null>
  /** Scroll the region to its bottom and follow it again, wherever the reader had scrolled to. */
  readonly returnToBottom: () => void
}

/**
 * A scrolling region that follows its bottom, as a chat does: whenever the
 * region or one of its children changes size, the region scrolls to its
 * bottom if it is following, and stays put if the reader has scrolled up. It
 * starts following; scrolling up stops it, and scrolling back to the bottom
 * or `returnToBottom` starts it again.
 *
 * @remarks
 * Only a scroll upwards stops it. The region's own scroll to the bottom can
 * be reported after more content has arrived beneath it, and then no longer
 * reads as at the bottom, but it never moves up. Whether it follows is a
 * ref, not state: nothing renders from it. The children watched are the ones
 * the region holds as it mounts.
 */
const useFollowBottom = (): FollowBottom => {
  const regionRef = useRef<HTMLElement>(null)
  const following = useRef(true)

  useEffect(() => {
    const region = regionRef.current
    if (region === null) return undefined
    let lastScrollTop = region.scrollTop
    const readFollowing = (): void => {
      const scrolledUp = region.scrollTop < lastScrollTop
      lastScrollTop = region.scrollTop
      following.current = isAtBottom(region) || (following.current && !scrolledUp)
    }
    const observer = new ResizeObserver(() => {
      if (following.current) region.scrollTop = region.scrollHeight
    })
    region.addEventListener('scroll', readFollowing, { passive: true })
    for (const watched of [region, ...region.children]) observer.observe(watched)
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
