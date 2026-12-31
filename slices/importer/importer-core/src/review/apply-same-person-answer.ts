/**
 * A same-person answer applied: the plan once it is said which of the
 * question's records are one person.
 *
 * @packageDocumentation
 */
import type { FhirResource } from '@wildflowerhealthio/fhir-r4/resources'
import { Either, Option } from 'effect'

import { ImportPlan, RecordChoice, type RecordKey } from '../domain/index.ts'
import {
  combineIncomingRecords,
  type CombineRefusal,
  type RecordsToCombine,
} from './combine-incoming-records.ts'

/**
 * An answer to a `SamePersonQuestion`: the choices it makes.
 *
 * - `combination`: the records said to be one, with the edit of the terminal
 *   one, made of what they all say (`synthesizedCombinationOf`,
 *   `editOfTerminalFrom`); `None` when all are kept separate.
 * - `savedAsNew`: the question's other records the answer covers: those
 *   `SamePersonQuestion.savedAsNewBesideTicked` gives beside a combination,
 *   or every one still undecided when all are kept separate.
 */
interface SamePersonAnswer {
  readonly combination: Option.Option<
    RecordsToCombine & { readonly editOfTerminal: Option.Option<FhirResource> }
  >
  readonly savedAsNew: readonly RecordKey.Type[]
}

/**
 * `plan` with `combination` made (`combineIncomingRecords`), then Save as new
 * chosen for the records under `savedAsNew` (`ImportPlan.choose`). It is all
 * or nothing, so no question is left half answered.
 *
 * @returns Why the records are not combined, when they are not: then none is
 *   saved as new either
 */
const applySamePersonAnswer = (
  plan: ImportPlan.Type,
  { combination, savedAsNew }: SamePersonAnswer
): Either.Either<ImportPlan.Type, CombineRefusal> =>
  Option.match(combination, {
    onNone: () => Either.right(plan),
    onSome: (recordsToCombine) => combineIncomingRecords(plan, recordsToCombine),
  }).pipe(
    Either.map((combined) =>
      ImportPlan.choose(combined, savedAsNew, RecordChoice.SaveAsNewRecord())
    )
  )

export { applySamePersonAnswer }
export type { SamePersonAnswer }
