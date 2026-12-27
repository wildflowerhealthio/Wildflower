import { DerivationPlan } from '@wildflowerhealthio/derivation-core'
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
 * What a page shows of a read, dimmed and busy while `staleLine` says why it
 * may already be out of date, with that line above it when `saysLine`; a
 * block inside a region that already says it is only dimmed.
 */
const StaleBlock = ({
  staleLine,
  saysLine,
  children,
}: {
  readonly staleLine: Option.Option<string>
  readonly saysLine: boolean
  readonly children: ReactNode
}): JSX.Element => (
  <>
    {staleLine.pipe(
      Option.filter(() => saysLine),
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

/**
 * Whether the rule's notice on the same page already says `read`'s stale
 * line: it says Generate is saving whenever it is, and that the record is
 * read again only while the plan in hand is not current.
 */
const noticeSaysStaleLine = (read: ReadPlanReading): boolean =>
  GenerateProgress.$is('Saving')(read.generateProgress) ||
  (GenerateOffer.$is('ReadingAgain')(read.generateOffer) && !DerivationPlan.isCurrent(read.plan))

/**
 * Everything a page shows of the plan's reading, in one region: dimmed and
 * busy while Generate saves or the record is read again, with the one line
 * that says why above it, unless the rule's notice on the page
 * (`besideNotice`) already says it.
 */
const StaleRegion = ({
  read,
  besideNotice = false,
  children,
}: {
  readonly read: ReadPlanReading
  readonly besideNotice?: boolean
  readonly children: ReactNode
}): JSX.Element => {
  const staleLine = staleLineOf(read)
  return (
    <StaleBlock
      staleLine={staleLine}
      saysLine={Option.isSome(staleLine) && !(besideNotice && noticeSaysStaleLine(read))}
    >
      {children}
    </StaleBlock>
  )
}

export { StaleBlock, staleLineOf, StaleRegion }
export type { ReadPlanReading }
