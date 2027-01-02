/**
 * When a choice change is slow enough to apply that the page shows that it
 * is applying it first.
 *
 * @packageDocumentation
 */
import type { RecordKey } from '@wildflowerhealthio/importer-core/domain'
import { ReviewMachine } from '@wildflowerhealthio/importer-core/review'
import { HashSet, Option } from 'effect'

import type { ChoiceChangeEvent } from '../use-import-machine.ts'

/**
 * How many records whose references a choice change lands elsewhere
 * (`ReviewMachine.referrersRetargetedBy`) make it slow to apply. Each is
 * resolved again, at about 0.35 to 0.45 ms a record at 10,000 records
 * (#1566), so 300 of them take about the 100 ms a choice may take without
 * a sign that the page is working.
 */
const MANY_REFERRERS_RETARGETED = 300

/**
 * The records whose references `change` lands elsewhere in `state`'s plan
 * (`ReviewMachine.referrersRetargetedBy`), when there are
 * {@link MANY_REFERRERS_RETARGETED} or more; `None` when there are fewer.
 */
const referrersRetargetedIfMany = ({
  state,
  change,
}: {
  readonly state: ReviewMachine.State
  readonly change: ChoiceChangeEvent
}): Option.Option<HashSet.HashSet<RecordKey.Type>> =>
  Option.liftPredicate(
    ReviewMachine.referrersRetargetedBy({ state, event: change }),
    (referrers) => HashSet.size(referrers) >= MANY_REFERRERS_RETARGETED
  )

export { MANY_REFERRERS_RETARGETED, referrersRetargetedIfMany }
