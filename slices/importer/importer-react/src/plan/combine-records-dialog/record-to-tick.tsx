import { type PlanEntry, RecordReviewed } from '@wildflowerhealthio/importer-core/domain'
import type { Review } from '@wildflowerhealthio/importer-core/review'
import { cn } from '@wildflowerhealthio/react-kitchen-sink'
import { Chip } from '@wildflowerhealthio/react-tundraish'
import { Option } from 'effect'
import { type JSX, useId } from 'react'

import * as CombinedRecordText from '../wording/combined-record-text.ts'
import { KEPT_RECORD_TAG } from '../wording/plan-text.ts'
import { personDetailIfAny } from '../wording/row-text.ts'
import { RecordLine, RecordLines } from './record-lines.tsx'
import styles from './record-to-tick.module.css'

/** What {@link RecordToTick} shows and does. */
interface RecordToTickProps {
  readonly review: Pick<Review, 'readAt' | 'fileSets'>
  readonly entry: PlanEntry.Type
  /** The entries of the records combined into it; none when none is. */
  readonly otherConstituents: readonly PlanEntry.Type[]
  /** Whether it is the one the other ticked records are combined into, which tags it Kept. */
  readonly isKept: boolean
  /** Where the record goes now, when its list says so. */
  readonly whereItGoes: Option.Option<string>
  /** What else its list says of it, a line each, which its checkbox announces: why it is listed, or why it cannot be ticked. */
  readonly notes: readonly string[]
  readonly isTicked: boolean
  /** Whether it can be ticked: not one that goes to an existing record. */
  readonly canBeTicked: boolean
  readonly onToggle: () => void
}

/**
 * One imported record to tick as the same as others: a checkbox beside what
 * is said of it (`RecordLines`). The checkbox is named by the record and its
 * file, and announces with it (`aria-describedby`) its birth date and
 * gender, that it is kept, and the notes.
 */
const RecordToTick = ({
  review,
  entry,
  otherConstituents,
  isKept,
  whereItGoes,
  notes,
  isTicked,
  canBeTicked,
  onToggle,
}: RecordToTickProps): JSX.Element => {
  const domIdPrefix = useId()
  const detailDomId = `${domIdPrefix}-detail`
  const keptDomId = `${domIdPrefix}-kept`
  const noteDomIdOf = (index: number): string => `${domIdPrefix}-note-${index}`
  const detailIfAny = personDetailIfAny(review.readAt, RecordReviewed.reviewedResourceOf(entry))
  const describedBy = [
    ...(Option.isSome(detailIfAny) ? [detailDomId] : []),
    ...(isKept ? [keptDomId] : []),
    ...notes.map((_note, index) => noteDomIdOf(index)),
  ]
  return (
    <label
      className={cn(
        styles['record-to-tick'],
        !canBeTicked && styles['record-to-tick--cannot-be-ticked']
      )}
    >
      <input
        type="checkbox"
        className="checkbox-3"
        aria-label={CombinedRecordText.recordFromFileOf(review.readAt, review, entry)}
        aria-describedby={describedBy.length === 0 ? undefined : describedBy.join(' ')}
        checked={isTicked}
        disabled={!canBeTicked}
        onChange={onToggle}
      />
      <RecordLines
        review={review}
        entry={entry}
        otherConstituents={otherConstituents}
        detailIfAny={detailIfAny}
        detailDomId={detailDomId}
        chip={
          isKept ? (
            <span id={keptDomId}>
              <Chip>{KEPT_RECORD_TAG}</Chip>
            </span>
          ) : null
        }
      >
        {whereItGoes.pipe(
          Option.map((where) => <RecordLine key="where-it-goes">{where}</RecordLine>),
          Option.getOrNull
        )}
        {notes.map((note, index) => (
          <RecordLine key={note} id={noteDomIdOf(index)}>
            {note}
          </RecordLine>
        ))}
      </RecordLines>
    </label>
  )
}

export { RecordToTick }
