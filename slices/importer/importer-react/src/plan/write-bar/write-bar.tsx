import { ImportPlan } from '@wildflowerhealthio/importer-core/domain'
import type { SettingsStatus } from '@wildflowerhealthio/importer-core/import-machine'
import type { Review } from '@wildflowerhealthio/importer-core/review'
import { cn, useElementSize, useIsTopAboveViewport } from '@wildflowerhealthio/react-kitchen-sink'
import { Array as Arr, Match, Option } from 'effect'
import { type JSX, type ReactNode, useEffect, useId, useLayoutEffect, useState } from 'react'

import {
  decisionsToMakeLabel,
  READING_AGAIN_MESSAGE,
  recordCountLine,
  recordGroupLine,
} from '../wording/plan-text.ts'
import { GoToRecordButton } from './go-to-record-button.tsx'
import { WriteButton } from './write-button.tsx'
import styles from './write-bar.module.css'

/** What {@link WriteBar} shows and does. */
interface WriteBarProps {
  /** The review, whose write is blocked or writes something. */
  readonly review: Review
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

/**
 * The write bar's content, in the page's card and docked alike: a status
 * line, which describes Import, then Import. The status line says, first
 * that applies: while the files are read again under changed settings, that
 * they are, and Import waits; while a decision is still to be made, how
 * many records need one (`ImportPlan.keysToDecide`), and Import waits; else what the write holds, how many records
 * on one line and what becomes of them on the next. It is there in every
 * state, so a change to what it says is announced. How many need a decision
 * is said by `GoToRecordButton`, which goes to the first, and so the line
 * that says it too is visually hidden. Import is described by the line
 * through an id each rendering makes.
 */
const WriteBarContent = ({
  review,
  settingsStatus,
  announcesChanges,
}: WriteBarContentProps): JSX.Element => {
  const descriptionId = useId()
  const isReadingAgain = settingsStatus._tag === 'ReadingAgain'
  const isBlocked = !isReadingAgain && review.write._tag === 'Blocked'
  const keysToDecide = ImportPlan.keysToDecide(review.plan)
  return (
    <>
      <p
        id={descriptionId}
        role={announcesChanges ? 'status' : undefined}
        className={cn(styles['write-bar__status'], isBlocked && 'sr-only')}
      >
        {isReadingAgain
          ? READING_AGAIN_MESSAGE
          : Match.value(review.write).pipe(
              Match.tag('Blocked', () => decisionsToMakeLabel(keysToDecide.length)),
              Match.tag('Ready', () => (
                <>
                  <span className={styles['write-bar__record-count']}>
                    {recordCountLine(review.totals.overall)}
                  </span>{' '}
                  <span className={styles['write-bar__record-labels']}>
                    {recordGroupLine(review.totals.overall)}
                  </span>
                </>
              )),
              Match.exhaustive
            )}
      </p>
      {isBlocked && Arr.isNonEmptyReadonlyArray(keysToDecide) ? (
        <GoToRecordButton plan={review.plan} keysToDecide={keysToDecide} />
      ) : null}
      <WriteButton disabled={isReadingAgain || isBlocked} descriptionId={descriptionId} />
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
 * status line is announced as it changes.
 */
const WriteBar = ({ review, settingsStatus }: WriteBarProps): JSX.Element => {
  const [card, setCard] = useState<HTMLDivElement | null>(null)
  const isCardTopScrolledPast = useIsTopAboveViewport(card)
  return (
    <>
      <div ref={setCard} className={styles['write-bar']}>
        <WriteBarContent review={review} settingsStatus={settingsStatus} announcesChanges />
      </div>
      <DockedWriteBar isShown={isCardTopScrolledPast} card={card}>
        <WriteBarContent review={review} settingsStatus={settingsStatus} announcesChanges={false} />
      </DockedWriteBar>
    </>
  )
}

export { WriteBar }
