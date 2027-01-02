import { type RefObject, useEffect, useLayoutEffect, useRef } from 'react'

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

/** What {@link useFollowBottom} gives: the region it watches, and the way back to its bottom. */
interface FollowBottom {
  /** The scrolling region, the element whose overflow scrolls. */
  readonly regionRef: RefObject<HTMLElement | null>
  /** Scroll the region to its bottom and follow it again, wherever the reader had scrolled to. */
  readonly returnToBottom: () => void
}

/**
 * A scrolling region that follows its bottom, as a chat does. While it
 * follows, the region scrolls to its bottom when it changes size itself
 * (the window, the on-screen keyboard), and when its children grow while
 * `contentArriving`; growth at other times is the reader's own (a fold they
 * opened), and stays where they opened it. It starts following; any scroll
 * up that leaves the bottom stops it, and scrolling back to the bottom or
 * `returnToBottom` starts it again.
 *
 * @remarks
 * Only a scroll upwards stops it. The region's own scroll to the bottom can
 * be reported after more content has arrived beneath it, and then no longer
 * reads as at the bottom, but it never moves up. Whether it follows is a
 * ref, not state: nothing renders from it. The children watched are the ones
 * the region holds as it mounts.
 */
const useFollowBottom = (contentArriving: boolean): FollowBottom => {
  const regionRef = useRef<HTMLElement>(null)
  const following = useRef(true)
  const followsContent = useRef(contentArriving)

  // Before layout, so the resize the same render causes reads it.
  useLayoutEffect(() => {
    followsContent.current = contentArriving
  }, [contentArriving])

  useEffect(() => {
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
      const followed = entries.some(({ target }) => target === region || followsContent.current)
      if (following.current && followed) region.scrollTop = region.scrollHeight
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
