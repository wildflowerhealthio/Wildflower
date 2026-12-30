import type { BatchAsRead, PlanEntry } from '@wildflowerhealthio/importer-core/domain'
import { RadioCard } from '@wildflowerhealthio/react-tundraish'
import type { DateTime } from 'effect'
import type { JSX } from 'react'

import { Code } from '../../code.tsx'
import { IMPORTED_KICKER, MERGE_INTO_IMPORTED_LABEL } from '../../wording/plan-text.ts'
import * as RecordText from '../../wording/record-text.ts'
import { rowTitleOf } from '../../wording/row-text.ts'
import { OptionBody } from './option-body.tsx'

/**
 * The option card of the kept record a record is combined with, selected:
 * the kept record, read from its file. Where the merged record goes with
 * it is said over the card's options. It is shown only while that is the record's choice, which the
 * merge dialog makes, so selecting it changes nothing.
 */
const MergedIntoKeptOptionCard = ({
  name,
  now,
  fileSets,
  kept,
}: {
  readonly name: string
  readonly now: DateTime.Zoned
  /** The file sets of the batch, whose titles say which file the kept record is from. */
  readonly fileSets: BatchAsRead['fileSets']
  /** The entry of the kept record (`RecordReview`'s `terminalEntryIfCombined`). */
  readonly kept: PlanEntry.Type
}): JSX.Element => (
  <RadioCard
    name={name}
    value="merge-into-imported"
    checked
    onSelect={() => {}}
    label={MERGE_INTO_IMPORTED_LABEL}
  >
    <OptionBody
      kicker={[
        IMPORTED_KICKER,
        <Code key="file">{RecordText.fileTitleOf({ fileSets }, kept)}</Code>,
      ]}
      title={rowTitleOf(now, kept)}
      rows={[]}
      notes={null}
    />
  </RadioCard>
)

export { MergedIntoKeptOptionCard }
