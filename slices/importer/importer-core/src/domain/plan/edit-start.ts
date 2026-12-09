/**
 * An edit start: where a reviewer's edit of a record starts, by the
 * record's choice.
 *
 * @packageDocumentation
 */
import { sameStoredResource } from '@wildflowerhealthio/fhir-r4/resources'
import { Data, type Equivalence, Option } from 'effect'

import * as RecordChoice from './record-choice.ts'

/**
 * Where an edit of a record starts: from what its merge writes into the
 * existing record (`MergedResult`), or from the record's own resource
 * (`OwnResource`), with no choice, Save as new or Don't add.
 *
 * @remarks
 * The review reads the resource itself (`editStartOf` in `review/`).
 */
type Type = Data.TaggedEnum<{
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  OwnResource: Record<never, never>
  MergedResult: {
    readonly merge: Data.TaggedEnum.Value<RecordChoice.Type, 'MergeIntoExistingRecord'>
  }
}>

const { OwnResource, MergedResult, $match: match } = Data.taggedEnum<Type>()

/** Where an edit of a record whose choice is `choice` starts: a merge's result, else the record's own resource. */
const ofChoice = (choice: Option.Option<RecordChoice.Type>): Type =>
  choice.pipe(
    Option.filter(RecordChoice.is('MergeIntoExistingRecord')),
    Option.match({
      onNone: (): Type => OwnResource(),
      onSome: (merge) => MergedResult({ merge }),
    })
  )

/**
 * Two edit starts are one when both are the record's own resource, or both
 * merge into one existing record (by literal reference), whatever fields
 * each takes: an edited record's fields taken are not laid over its edit
 * (`MergeSequence`).
 */
const equivalence: Equivalence.Equivalence<Type> = (left, right) =>
  left._tag === 'MergedResult' && right._tag === 'MergedResult'
    ? sameStoredResource(left.merge.existing, right.merge.existing)
    : left._tag === right._tag

export { equivalence, match, MergedResult, ofChoice, OwnResource }
export type { Type }
