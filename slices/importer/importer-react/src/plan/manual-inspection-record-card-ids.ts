/**
 * What a Needs a decision card is known by: its DOM id, a record's or a
 * same-person question's, which the write bar scrolls to, and a record's
 * React key.
 *
 * @packageDocumentation
 */
import {
  type ImportPlan,
  type RecordKey,
  RecordKeyed,
  SamePersonQuestion,
} from '@wildflowerhealthio/importer-core/domain'
import { Array as Arr, Match, Option } from 'effect'

/**
 * The DOM id of the card of the entry at `index` in its plan's entries.
 * The index is the entry's for as long as the plan is up: a choice makes a
 * new plan of the same entries in the same order.
 */
const manualInspectionRecordCardDomId = (index: number): string => `import-plan-record-${index}`

/** The DOM id of the card of the record of `plan` under `key`; `None` when the plan holds no entry for it. */
const manualInspectionRecordCardDomIdOf = (
  plan: ImportPlan.Type,
  key: RecordKey.Type
): Option.Option<string> =>
  Option.map(
    Arr.findFirstIndex(plan.entries, (entry) => RecordKeyed.sameKey(entry, key)),
    manualInspectionRecordCardDomId
  )

/** The DOM id of the card of the same-person question at `index` of its plan's questions, which an answer leaves in their order. */
const samePersonQuestionCardDomId = (index: number): string => `import-plan-question-${index}`

/** The DOM id of the card of the same-person question of `plan` that asks about the record under `key`; `None` when none does. */
const samePersonQuestionCardDomIdOf = (
  plan: ImportPlan.Type,
  key: RecordKey.Type
): Option.Option<string> =>
  Option.map(
    Arr.findFirstIndex(plan.samePersonQuestions, ({ question }) =>
      SamePersonQuestion.asksAbout(question, key)
    ),
    samePersonQuestionCardDomId
  )

/** `key` as text, one text per key: its kind, then what it keys by. */
const recordKeyText = (key: RecordKey.Type): string =>
  Match.value(key).pipe(
    Match.tagsExhaustive({
      BySourceRecordId: ({ logicalReferenceKey }) => `source-record-id:${logicalReferenceKey}`,
      BySourceUrl: ({ sourceUrl }) => `source-url:${sourceUrl}`,
      ByBatchScopedKey: ({ batchScopedKey }) => `importer:${batchScopedKey}`,
    })
  )

export {
  manualInspectionRecordCardDomId,
  manualInspectionRecordCardDomIdOf,
  recordKeyText,
  samePersonQuestionCardDomId,
  samePersonQuestionCardDomIdOf,
}
