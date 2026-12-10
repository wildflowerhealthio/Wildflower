import type { SettingsStatus } from '@wildflowerhealthio/importer-core/import-machine'
import type { Review } from '@wildflowerhealthio/importer-core/review'
import { cn, useElementSize, useIsTopAboveViewport } from '@wildflowerhealthio/react-kitchen-sink'
import { Match, Option } from 'effect'
import { type JSX, type ReactNode, useEffect, useId, useLayoutEffect, useState } from 'react'

import { READING_AGAIN_MESSAGE, recordCountLine, recordGroupLine } from '../wording/plan-text.ts'
import { GoToRecordButton } from './go-to-record-button.tsx'
import { WriteButton } from './write-button.tsx'
import styles from './write-bar.module.css'

/** What {@link WriteBar} shows and does. */
interface WriteBarProps {
  /** The review, whose write is blocked or writes something. */
  readonly review: Review
  /** Whether the write is in flight: Import is busy. */
  readonly writeInFlight: boolean
  /** Whether the plan shown was read under the reviewer's settings: while it is read again Import waits. */
  readonly settingsStatus: SettingsStatus
}

/** What {@link WriteBarContent} shows and does. */
interface WriteBarContentProps extends WriteBarProps {
  /** Whether its text is announced as it changes: in the page's card only, so a change is said once. */
  readonly announcesChanges: boolean
}

/** What {@link DockedWriteBar} docks, and when. */
interface DockedWriteBarProps {
  /** Whether the page's card is scrolled past, so the docked bar shows. */
  readonly isShown: boolean
  /** The page's card: the docked bar is as wide, and hands focus to it as it leaves. */
  readonly card: HTMLElement | null
  /** The bar's content, docked. */
  readonly children: ReactNode
}

/**
 * The custom property on the document's root that holds the docked bar's
 * height, which the page's end and its scroll padding read.
 */
const DOCKED_HEIGHT_PROPERTY = '--write-bar-docked-height'

/** What {@link StatusLine} says, and whether it announces it. */
interface StatusLineProps {
  /** Its DOM id: Import, after it, is described by it. */
  readonly id: string
  /** Whether its text is announced as it changes. */
  readonly announcesChanges: boolean
  /** What it says of the write. */
  readonly children: ReactNode
}

/** The write bar's text while nothing is left to decide: what the write holds, or that the files are read again. */
const StatusLine = ({ id, announcesChanges, children }: StatusLineProps): JSX.Element => (
  <p id={id} role={announcesChanges ? 'status' : undefined} className={styles['write-bar__status']}>
    {children}
  </p>
)

/**
 * The write bar's content, in the page's card and docked alike: what
 * describes Import, then Import. What describes Import, first that applies:
 * while the files are read again under changed settings, that they are, and
 * Import waits; while a record has no choice, how many need a decision
 * (`GoToRecordButton`, which goes to the first), and Import waits; else what
 * the write holds, how many records on one line and what becomes of them
 * on the next. Import is described by
 * it through an id each rendering makes.
 */
const WriteBarContent = ({
  review,
  writeInFlight,
  settingsStatus,
  announcesChanges,
}: WriteBarContentProps): JSX.Element => {
  const descriptionId = useId()
  const isReadingAgain = settingsStatus._tag === 'ReadingAgain'
  return (
    <>
      {isReadingAgain ? (
        <StatusLine id={descriptionId} announcesChanges={announcesChanges}>
          {READING_AGAIN_MESSAGE}
        </StatusLine>
      ) : (
        Match.value(review.write).pipe(
          Match.tag('Blocked', ({ undecided }) => (
            <GoToRecordButton plan={review.plan} undecided={undecided} id={descriptionId} />
          )),
          Match.tag('Ready', () => (
            <StatusLine id={descriptionId} announcesChanges={announcesChanges}>
              <span className={styles['write-bar__record-count']}>
                {recordCountLine(review.totals.overall)}
              </span>{' '}
              <span className={styles['write-bar__record-labels']}>
                {recordGroupLine(review.totals.overall)}
              </span>
            </StatusLine>
          )),
          Match.exhaustive
        )
      )}
      <WriteButton
        disabled={isReadingAgain || review.write._tag === 'Blocked'}
        writeInFlight={writeInFlight}
        descriptionId={descriptionId}
      />
    </>
  )
}

/**
 * When `dockedBar` holds focus, focus the control at the same place in
 * `card`: the two render one content, so their controls line up.
 */
const handFocusToCard = (dockedBar: HTMLElement, card: HTMLElement | null): void => {
  const focusedIndex = Array.from(dockedBar.querySelectorAll('button')).findIndex(
    (control) => control === document.activeElement
  )
  if (focusedIndex === -1) return
  card?.querySelectorAll('button')[focusedIndex]?.focus()
}

/**
 * The write bar docked to the window's bottom edge while the page's card is
 * scrolled past: as wide as the card, over the content. It fades in as it
 * comes and out as it leaves; while it leaves it is inert, and it is gone
 * once its fade ends. Leaving while it holds focus, it hands focus to the
 * same control in the card. Its height is kept on the
 * document's root (`--write-bar-docked-height`) while it is on the page.
 */
const DockedWriteBar = ({ isShown, card, children }: DockedWriteBarProps): JSX.Element | null => {
  const [dockedBar, setDockedBar] = useState<HTMLDivElement | null>(null)
  const [isOnPage, setIsOnPage] = useState(isShown)
  if (isShown && !isOnPage) setIsOnPage(true)
  const isLeaving = isOnPage && !isShown
  const cardWidth = Option.map(useElementSize(card), ({ width }) => ({ width }))
  // The border box, so the home indicator's inset it is padded with counts.
  const dockedHeight = Option.getOrUndefined(
    Option.map(useElementSize(dockedBar), ({ height }) => `${height}px`)
  )
  useEffect(() => {
    if (dockedHeight === undefined) return undefined
    const rootStyle = document.documentElement.style
    rootStyle.setProperty(DOCKED_HEIGHT_PROPERTY, dockedHeight)
    return () => {
      rootStyle.removeProperty(DOCKED_HEIGHT_PROPERTY)
    }
  }, [dockedHeight])
  // Before the browser moves focus off the inert bar, at its next frame.
  // Not in a cleanup: React puts back after its commit the focus a cleanup
  // moves.
  useLayoutEffect(() => {
    if (dockedBar !== null && isLeaving) handFocusToCard(dockedBar, card)
  }, [dockedBar, card, isLeaving])
  useEffect(() => {
    if (dockedBar === null || !isLeaving) return undefined
    let isStillLeaving = true
    // No fade runs under reduced motion: none to wait for.
    void Promise.allSettled(dockedBar.getAnimations().map(({ finished }) => finished)).then(() => {
      if (isStillLeaving) setIsOnPage(false)
    })
    return () => {
      isStillLeaving = false
    }
  }, [dockedBar, isLeaving])
  return isOnPage ? (
    <div
      ref={setDockedBar}
      className={cn(
        styles['write-bar'],
        styles['write-bar--docked'],
        isLeaving && styles['write-bar--leaving']
      )}
      style={Option.getOrUndefined(cardWidth)}
      inert={isLeaving}
    >
      {children}
    </div>
  ) : null
}

/**
 * The write bar: a card in the page with {@link WriteBarContent}, what
 * describes Import at its start and Import at its end, which wraps below it
 * when the two do not fit on one row. The card stays where it is. Once its
 * top edge is scrolled past the window's, the same content docks to the
 * window's bottom edge ({@link DockedWriteBar}), after the card in the
 * document, and leaves once all of the card is back in the window. Only the card's
 * text is announced as it changes.
 */
const WriteBar = ({ review, writeInFlight, settingsStatus }: WriteBarProps): JSX.Element => {
  const [card, setCard] = useState<HTMLDivElement | null>(null)
  const isCardTopScrolledPast = useIsTopAboveViewport(card)
  return (
    <>
      <div ref={setCard} className={styles['write-bar']}>
        <WriteBarContent
          review={review}
          writeInFlight={writeInFlight}
          settingsStatus={settingsStatus}
          announcesChanges
        />
      </div>
      <DockedWriteBar isShown={isCardTopScrolledPast} card={card}>
        <WriteBarContent
          review={review}
          writeInFlight={writeInFlight}
          settingsStatus={settingsStatus}
          announcesChanges={false}
        />
      </DockedWriteBar>
    </>
  )
}

export { WriteBar }
export type { WriteBarProps }
