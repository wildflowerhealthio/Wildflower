/**
 * SKETCH, not working code. The reviewer's answer to a same-person question.
 *
 * | Name | It is | It is not |
 * |---|---|---|
 * | SamePersonAnswer | who the reviewer said is one person | a choice of any one record |
 * | onePerson | the ticked records | everyone asked about |
 * | editOfCombined | what the reviewer typed in the JSON | the combined record as built |
 * | QuestionInPlan | a question beside its answer, if any | changed by a choice |
 *
 * @packageDocumentation
 */
import type { FhirResource } from '@wildflowerhealthio/fhir-r4/resources'
import type { Option } from 'effect'

import type * as RecordKey from '../records/record-key.ts'
import type * as SamePersonQuestion from './same-person-question.ts'

/** One answer settles its question: `onePerson` are one person, and everyone else asked about is saved as their own. */
interface Type {
  /** The ticked records: none, or two or more. One ticked alone says the same as none. */
  readonly onePerson: readonly RecordKey.Type[]
  /**
   * The combined record as the reviewer edited it. `None` while it is as
   * built from `onePerson`. `Some` is exactly when changing a tick asks
   * "Rebuild / Go back"; rebuilding makes it `None`.
   */
  readonly editOfCombined: Option.Option<FhirResource>
}

/** What `ImportPlan.Type` gains, one per question: `samePersonQuestions: readonly QuestionInPlan[]`. */
interface QuestionInPlan {
  readonly question: SamePersonQuestion.Type
  /** `None` until answered: everyone asked about is undecided, which blocks the import. */
  readonly answer: Option.Option<Type>
}

export type { QuestionInPlan, Type }
