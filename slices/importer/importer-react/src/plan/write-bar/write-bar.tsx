import type { SettingsStatus } from '@wildflowerhealthio/importer-core/import-machine'
import type { Review } from '@wildflowerhealthio/importer-core/review'
import { cn, useIsWhollyInView } from '@wildflowerhealthio/react-kitchen-sink'
import { Match, Option } from 'effect'
import { type JSX, useEffect, useId, useState } from 'react'

import { fileSetLine, READING_AGAIN_MESSAGE } from '../wording/plan-text.ts'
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

/**
 * The custom property on the document's root that holds the card's height,
 * which the page's end and its scroll padding read.
 */
const CARD_HEIGHT_PROPERTY = '--write-bar-card-height'

/** The size of the write bar's place in the page, which the place keeps while its card is docked. */
interface PlaceSize {
  readonly width: number
  readonly height: number
}

/**
 * The write bar: a card with what describes Import at its start and Import
 * at its end, which wraps below it when the two do not fit on one row. What
 * describes Import, first that applies: while the files are read again
 * under changed settings, that they are, and Import waits; while a record
 * has no choice, how many need a decision (`GoToRecordButton`, which goes
 * to the first), and Import waits; else what the write holds, in the words
 * of a file set's line. Import is described by it through the id the bar
 * makes.
 *
 * The bar holds a place in the page. While that place is not wholly in
 * view, above the window or below it, the card docks to the window's bottom
 * edge (`write-bar--docked`), as wide as the place, and the place keeps its
 * size, so nothing around it moves. The card's height, docked or not, is
 * kept on the document's root (`--write-bar-card-height`), so the document
 * ends in room the docked card can cover, past whatever follows the page,
 * and what is focused or scrolled to stops clear of it.
 */
const WriteBar = ({ review, writeInFlight, settingsStatus }: WriteBarProps): JSX.Element => {
  const descriptionId = useId()
  const [place, setPlace] = useState<HTMLDivElement | null>(null)
  const [placeSize, setPlaceSize] = useState<Option.Option<PlaceSize>>(Option.none())
  const [card, setCard] = useState<HTMLDivElement | null>(null)
  const isPlaceInView = useIsWhollyInView(place)
  useEffect(() => {
    if (place === null || typeof ResizeObserver === 'undefined') return undefined
    // While the card is docked the place is held at its last size, so it
    // reports that size again.
    const observer = new ResizeObserver(([entry]) => {
      if (entry !== undefined) setPlaceSize(Option.some(entry.contentRect))
    })
    observer.observe(place)
    return () => {
      observer.disconnect()
    }
  }, [place])
  useEffect(() => {
    if (card === null || typeof ResizeObserver === 'undefined') return undefined
    const rootStyle = document.documentElement.style
    // The border box, so the home indicator's inset a docked card is padded
    // with counts.
    const observer = new ResizeObserver(([entry]) => {
      const cardHeight = entry?.borderBoxSize[0]?.blockSize
      if (cardHeight !== undefined) rootStyle.setProperty(CARD_HEIGHT_PROPERTY, `${cardHeight}px`)
    })
    observer.observe(card, { box: 'border-box' })
    return () => {
      observer.disconnect()
      rootStyle.removeProperty(CARD_HEIGHT_PROPERTY)
    }
  }, [card])
  const dockedPlaceSize = Option.filter(placeSize, () => !isPlaceInView)
  const isReadingAgain = settingsStatus._tag === 'ReadingAgain'
  const statusLine = (text: string): JSX.Element => (
    <p id={descriptionId} role="status" className={styles['write-bar__status']}>
      {text}
    </p>
  )
  return (
    <div
      ref={setPlace}
      className={cn(
        styles['write-bar'],
        Option.isSome(dockedPlaceSize) && styles['write-bar--docked']
      )}
      style={Option.getOrUndefined(Option.map(dockedPlaceSize, ({ height }) => ({ height })))}
    >
      <div
        ref={setCard}
        className={styles['write-bar__card']}
        style={Option.getOrUndefined(Option.map(dockedPlaceSize, ({ width }) => ({ width })))}
      >
        {isReadingAgain
          ? statusLine(READING_AGAIN_MESSAGE)
          : Match.value(review.write).pipe(
              Match.tag('Blocked', ({ undecided }) => (
                <GoToRecordButton plan={review.plan} undecided={undecided} id={descriptionId} />
              )),
              Match.tag('Ready', () => statusLine(fileSetLine(review.totals.overall))),
              Match.exhaustive
            )}
        <WriteButton
          disabled={isReadingAgain || review.write._tag === 'Blocked'}
          writeInFlight={writeInFlight}
          descriptionId={descriptionId}
        />
      </div>
    </div>
  )
}

export { WriteBar }
export type { WriteBarProps }
