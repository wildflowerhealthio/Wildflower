import type { FhirResourceWithId } from '@wildflowerhealthio/fhir-r4/resources'
import {
  type FileSetRecord,
  ImportPlan,
  type PlanEntry,
  RecordChoice,
  RecordKeyed,
  RecordReviewed,
} from '@wildflowerhealthio/importer-core/domain'
import {
  FindCandidates,
  FindExternalReferenceTargets,
  planImport,
} from '@wildflowerhealthio/importer-core/planning'
import {
  ImportWrite,
  type PlanResolution,
  resolvePlan,
} from '@wildflowerhealthio/importer-core/review'
import { Array as Arr, DateTime, Effect, HashSet, Option } from 'effect'

/**
 * An import onto an empty server with every suggestion taken, and every
 * person the plan asks about confirmed as the first of the import they match.
 * The plan chooses nothing for two people alike by name alone, and these
 * files are one person's.
 *
 * @packageDocumentation
 */

/** The merge that confirms `entry`'s person as the first of the import they match, taking no field; `None` for a record not asked about, or that matches no one. */
const confirmedMergeOf = (entry: PlanEntry.Type): Option.Option<RecordChoice.Type> =>
  Arr.head(entry.incomingMatches).pipe(
    Option.filter(
      () =>
        RecordReviewed.isAskedOfReviewer(entry) &&
        Option.isNone(RecordReviewed.effectiveChoiceOf(entry))
    ),
    Option.map(({ key }) =>
      RecordChoice.MergeIntoIncomingRecord({ into: key, fieldsTaken: HashSet.empty() })
    )
  )

/** `plan` with each person it asks about confirmed ({@link confirmedMergeOf}). */
const withPeopleConfirmed = (plan: ImportPlan.Type): ImportPlan.Type =>
  Arr.reduce(plan.entries, plan, (confirmed, entry) =>
    Option.match(confirmedMergeOf(entry), {
      onNone: () => confirmed,
      onSome: (choice) => ImportPlan.choose(confirmed, [RecordKeyed.keyOf(entry)], choice),
    })
  )

/**
 * `fileSetRecords` imported onto an empty server, each person asked about
 * confirmed: the resolution and the resources to write.
 *
 * @returns Fails when a record is still undecided
 */
const importConfirmingPeople = (
  fileSetRecords: readonly FileSetRecord.Type[]
): Effect.Effect<
  { readonly resolution: PlanResolution.Type; readonly resources: readonly FhirResourceWithId[] },
  unknown
> =>
  Effect.gen(function* () {
    const plan = yield* planImport(
      fileSetRecords,
      FindCandidates.nothingFound,
      FindExternalReferenceTargets.nothingFound
    )
    const resolution = resolvePlan(yield* DateTime.now, withPeopleConfirmed(plan))
    const resources = yield* ImportWrite.match(ImportWrite.of(resolution), {
      Ready: ({ resources: ready }) => Effect.succeed(ready),
      Blocked: ({ undecided }) => Effect.fail(`${undecided.length} records are undecided`),
    })
    return { resolution, resources }
  })

export { importConfirmingPeople }
