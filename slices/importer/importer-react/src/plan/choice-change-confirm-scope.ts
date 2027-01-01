import {
  type RecordKey,
  RecordKeyed,
  SamePersonQuestion,
} from '@wildflowerhealthio/importer-core/domain'
import { Array as Arr, Data, Match, Option } from 'effect'

import type { ChoiceChangeEvent } from '../use-import-machine.ts'

/**
 * What a choice change that removes edits asks about before it is made: the
 * edits of the one record it changes (`Record`); of the several it changes
 * (`Records`, `editsRemoved` of them); of records after them that update
 * the same existing record, whose edits start from what the changed records
 * bring to it, and maybe of theirs too (`RecordsAndLaterRecords`); or of
 * records a same-person question's answer combines (`SamePersonAnswer`),
 * which the combined record is not made from.
 */
type ChoiceChangeConfirmScope = Data.TaggedEnum<{
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  Record: Record<never, never>
  Records: { readonly editsRemoved: number }
  RecordsAndLaterRecords: { readonly editsRemoved: number }
  SamePersonAnswer: { readonly editsRemoved: number }
}>

const ChoiceChangeConfirmScope = Data.taggedEnum<ChoiceChangeConfirmScope>()

/** The scope of a change to the choices of the records under `changed` that removes the edits of `editsRemoved`. */
const scopeOfChoices = (
  changed: readonly RecordKey.Type[],
  editsRemoved: Arr.NonEmptyReadonlyArray<RecordKey.Type>
): ChoiceChangeConfirmScope => {
  const isOfChangedOnly = editsRemoved.every((removed) =>
    changed.some((key) => RecordKeyed.sameKey(key, removed))
  )
  if (!isOfChangedOnly) {
    return ChoiceChangeConfirmScope.RecordsAndLaterRecords({ editsRemoved: editsRemoved.length })
  }
  return changed.length === 1
    ? ChoiceChangeConfirmScope.Record()
    : ChoiceChangeConfirmScope.Records({ editsRemoved: editsRemoved.length })
}

/**
 * What `change`, a choice change that removes the edits of `editsRemoved`
 * (`ReviewMachine.editsRemovedBy`), asks about before it is made; `None`
 * when it removes none, and so asks nothing.
 */
const makeConfirmScope = (
  change: ChoiceChangeEvent,
  editsRemoved: readonly RecordKey.Type[]
): Option.Option<ChoiceChangeConfirmScope> =>
  Option.map(Option.liftPredicate(editsRemoved, Arr.isNonEmptyReadonlyArray), (removed) =>
    Match.valueTags(change, {
      ChoiceMade: ({ keys }) => scopeOfChoices(keys, removed),
      ChoicesReset: ({ keys }) => scopeOfChoices(keys, removed),
      ExistingRecordPicked: ({ key }) => scopeOfChoices([key], removed),
      SamePersonQuestionAnswered: ({ answer }) => {
        const combinedByAnswer = SamePersonQuestion.keysCombinedBy(answer)
        const isOfCombinedOnly = removed.every((key) =>
          combinedByAnswer.some((combined) => RecordKeyed.sameKey(combined, key))
        )
        return isOfCombinedOnly
          ? ChoiceChangeConfirmScope.SamePersonAnswer({ editsRemoved: removed.length })
          : ChoiceChangeConfirmScope.RecordsAndLaterRecords({ editsRemoved: removed.length })
      },
    })
  )

export { ChoiceChangeConfirmScope, makeConfirmScope }
