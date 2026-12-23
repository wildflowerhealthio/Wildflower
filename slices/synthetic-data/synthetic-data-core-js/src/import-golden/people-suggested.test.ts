import {
  FileSetMember,
  fileSetRecordsOf,
  ImportPlan,
  IncomingResource,
  RecordChoice,
  RecordReviewed,
} from '@wildflowerhealthio/importer-core/domain'
import { formatRegistry } from '@wildflowerhealthio/importer-core/formats'
import {
  FindCandidates,
  FindExternalReferenceTargets,
  planImport,
  readPickedFiles,
} from '@wildflowerhealthio/importer-core/planning'
import { PositionedTextExtractor } from '@wildflowerhealthio/positioned-text'
import { Effect, Option } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import {
  AS_OF,
  dicomPick,
  lifeLabsPick,
  printedDocumentOf,
  rexallPick,
  shoppersPick,
} from './generated-picks.ts'

/**
 * The people golden pin: one person's files from every source, planned
 * together onto an empty server, and what is suggested for each Patient and
 * Practitioner they bring: why, what is chosen, and who each matches. A
 * golden that changes is a change to whom an import asks about. `vp test -u`
 * rewrites it.
 *
 * @remarks
 * The Shoppers Patient states no birth date, so she is asked about with
 * nothing chosen and the import cannot be run with every suggestion taken,
 * as the import golden pin runs its own.
 */

/** The plan of the person's Rexall, Shoppers, LifeLabs and DICOM files, onto an empty server. */
const planOfEverySource: Effect.Effect<ImportPlan.Type, unknown> = Effect.gen(function* () {
  const picks = yield* Effect.all([
    rexallPick('rexall.har', AS_OF),
    shoppersPick(),
    lifeLabsPick(),
    dicomPick(),
  ])
  const read = yield* readPickedFiles(formatRegistry, picks)
  return yield* planImport(
    fileSetRecordsOf(read),
    FindCandidates.nothingFound,
    FindExternalReferenceTargets.nothingFound
  )
}).pipe(
  Effect.provideService(PositionedTextExtractor, {
    extract: (bytes) => Effect.sync(() => printedDocumentOf(bytes)),
  })
)

/** A person's record as the golden names it: the name it states, and the file set it is from. */
const personText = (person: IncomingResource.Type & FileSetMember.Type): string => {
  const resource = IncomingResource.resourceOf(person)
  const [name] =
    resource.resourceType === 'Patient' || resource.resourceType === 'Practitioner'
      ? resource.name
      : []
  return `${name?.text ?? [...(name?.given ?? []), name?.family].join(' ')}, ${FileSetMember.takenFrom(person)}`
}

/** What `plan` suggests for each Patient and Practitioner, in plan order. */
const peopleSuggestedIn = (plan: ImportPlan.Type): readonly unknown[] => {
  const textUnder = (key: Parameters<typeof ImportPlan.get>[1]): string =>
    Option.match(ImportPlan.get(plan, key), { onNone: () => 'nobody', onSome: personText })
  return plan.entries
    .filter((entry) => ['Patient', 'Practitioner'].includes(IncomingResource.resourceTypeOf(entry)))
    .map((entry) => {
      const resource = IncomingResource.resourceOf(entry)
      return {
        person: personText(entry),
        resourceType: resource.resourceType,
        birthDate: resource.resourceType === 'Patient' ? resource.birthDate : null,
        reason: entry.suggestion.reason._tag,
        isAsked: RecordReviewed.isAskedOfReviewer(entry),
        chosen: Option.match(RecordReviewed.effectiveChoiceOf(entry), {
          onNone: () => null,
          onSome: (choice) =>
            Option.match(RecordChoice.incomingKeyIfMerge(choice), {
              onNone: () => choice._tag,
              onSome: (into) => `merge into ${textUnder(into)}`,
            }),
        }),
        matches: entry.incomingMatches.map(({ key, grade }) => `${grade}: ${textUnder(key)}`),
      }
    })
}

describe('one person’s files from every source, planned together', () => {
  it('suggests for each person what the golden pins', async () => {
    const plan = await Effect.runPromise(planOfEverySource)

    await expect(`${JSON.stringify(peopleSuggestedIn(plan), null, 2)}\n`).toMatchFileSnapshot(
      './__golden__/people-suggested.json'
    )
  })
})
