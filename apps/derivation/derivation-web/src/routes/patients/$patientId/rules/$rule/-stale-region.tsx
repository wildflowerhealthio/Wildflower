import {
  type DerivationPlanReading,
  GENERATE_SAVING_LINE,
  GenerateOffer,
  GenerateProgress,
  RECORD_READING_AGAIN_LINE,
} from '@wildflowerhealthio/derivation-react'
import { cn } from '@wildflowerhealthio/react-kitchen-sink'
import { Option } from 'effect'
import type { JSX, ReactNode } from 'react'

import styles from './-stale-region.module.css'

/** A reading that is read: its plan, its sources, and where Generate stands. */
type ReadPlanReading = Extract<DerivationPlanReading, { readonly _tag: 'Read' }>

/**
 * Why what `read` shows may already be out of date, in the notice's own
 * words: Generate is saving, or the record is being read again. None while
 * it is current.
 */
const staleLineOf = (read: ReadPlanReading): Option.Option<string> => {
  if (GenerateProgress.$is('Saving')(read.generateProgress)) {
    return Option.some(GENERATE_SAVING_LINE)
  }
  if (GenerateOffer.$is('ReadingAgain')(read.generateOffer)) {
    return Option.some(RECORD_READING_AGAIN_LINE)
  }
  return Option.none()
}

/**
 * What a page shows of a read, with `staleLine`, why it may already be out
 * of date, above it, and dimmed and busy while there is one.
 */
const StaleBlock = ({
  staleLine,
  children,
}: {
  readonly staleLine: Option.Option<string>
  readonly children: ReactNode
}): JSX.Element => (
  <>
    {staleLine.pipe(
      Option.map((line) => (
        <p key="stale" className="text-body-3" role="status">
          {line}
        </p>
      )),
      Option.getOrNull
    )}
    <div
      aria-busy={Option.isSome(staleLine)}
      className={cn(
        styles['stale-region'],
        Option.isSome(staleLine) ? styles['stale-region--stale'] : null
      )}
    >
      {children}
    </div>
  </>
)

/** What a page shows of the plan's reading, said stale while Generate saves or it is read again. */
const StaleRegion = ({
  read,
  children,
}: {
  readonly read: ReadPlanReading
  readonly children: ReactNode
}): JSX.Element => <StaleBlock staleLine={staleLineOf(read)}>{children}</StaleBlock>

export { StaleBlock, StaleRegion }
export type { ReadPlanReading }
