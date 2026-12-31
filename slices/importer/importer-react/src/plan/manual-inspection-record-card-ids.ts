/**
 * What a Needs a decision card is known by, one record's or a same-person
 * question's: its DOM id, which the write bar scrolls to, and its React key.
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

/** The DOM id of the card of the same-person question whose first record is at `index` in its plan's entries, which a choice does not change. */
const samePersonQuestionCardDomId = (index: number): string => `import-plan-same-person-${index}`

/** The DOM id of the card of `question`, one of `plan`'s; `None` when the plan does not hold its first record. */
const samePersonQuestionCardDomIdOf = (
  plan: ImportPlan.Type,
  question: SamePersonQuestion.Type
): Option.Option<string> =>
  Option.map(
    Arr.findFirstIndex(plan.entries, (entry) =>
      RecordKeyed.sameKey(entry, RecordKeyed.keyOf(question.records[0].entry))
    ),
    samePersonQuestionCardDomId
  )

/**
 * The DOM id of the card where the record of `plan` under `key` is decided:
 * its question's while it waits for that answer
 * (`SamePersonQuestion.stillUndecidedOf`), else its own.
 */
const cardDomIdOfDecision = (plan: ImportPlan.Type, key: RecordKey.Type): Option.Option<string> =>
  SamePersonQuestion.questionAskingAbout(plan, key).pipe(
    Option.filter((question) =>
      SamePersonQuestion.stillUndecidedOf(plan, question).some((entry) =>
        RecordKeyed.sameKey(entry, key)
      )
    ),
    Option.flatMap((question) => samePersonQuestionCardDomIdOf(plan, question)),
    Option.orElse(() => manualInspectionRecordCardDomIdOf(plan, key))
  )

/** `key` as text, one text per key: its kind, then what it keys by. */
const recordKeyText = (key: RecordKey.Type): string =>
  Match.value(key).pipe(
    Match.tagsExhaustive({
      ByIdentifier: ({ logicalReferenceKey }) => `identifier:${logicalReferenceKey}`,
      BySourceUrl: ({ sourceUrl }) => `source-url:${sourceUrl}`,
      ByBatchScopedKey: ({ batchScopedKey }) => `importer:${batchScopedKey}`,
    })
  )

export {
  cardDomIdOfDecision,
  manualInspectionRecordCardDomId,
  recordKeyText,
  samePersonQuestionCardDomIdOf,
}
