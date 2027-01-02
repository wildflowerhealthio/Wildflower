import type { FhirResourceWithId } from '@wildflowerhealthio/fhir-r4/resources'
import { fileSetRecordsOf, ImportPlan } from '@wildflowerhealthio/importer-core/domain'
import { formatRegistry } from '@wildflowerhealthio/importer-core/formats'
import { importWithSuggestions } from '@wildflowerhealthio/importer-core/import-with-suggestions'
import {
  FindCandidates,
  FindExternalReferenceTargets,
  planImport,
  readPickedFiles,
} from '@wildflowerhealthio/importer-core/planning'
import {
  answerSamePersonQuestion,
  ImportWrite,
  resolvePlan,
} from '@wildflowerhealthio/importer-core/review'
import type { PickedFile } from '@wildflowerhealthio/importer-fundamentals'
import { Array as Arr, Effect, Option } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import {
  AS_OF,
  dicomPick,
  extractorReadingPrintedText,
  LATER_AS_OF,
  lifeLabsPick,
  rexallPick,
} from './generated-picks.ts'

/**
 * Covers two files of one format imported together. The file-set records of
 * one source record, read from each, are written as the later file has them,
 * whichever is picked first. Two Patients with no source record id that the reviewer says are one
 * person are written as the file picked first has them: the record a
 * same-person answer keeps is the first in merge order (#2231).
 */

/** The Patients an import of `picks` writes with every suggestion taken, onto a server that holds nothing. */
const patientsWrittenFor = async (
  picks: readonly PickedFile.NamedBytes[]
): Promise<readonly FhirResourceWithId[]> => {
  const { resources } = await Effect.runPromise(
    importWithSuggestions(
      formatRegistry,
      picks,
      FindCandidates.nothingFound,
      FindExternalReferenceTargets.nothingFound
    ).pipe(Effect.provide(extractorReadingPrintedText))
  )
  return resources.filter(({ resourceType }) => resourceType === 'Patient')
}

describe('two exports of one Rexall account, a month apart', () => {
  it('should write the Patient of the later export, whichever is picked first', async () => {
    // Arrange
    const [earlierPick, laterPick] = await Effect.runPromise(
      Effect.all([rexallPick('rexall.har', AS_OF), rexallPick('rexall-later.har', LATER_AS_OF)])
    )
    const earlierAlone = await patientsWrittenFor([earlierPick])
    const laterAlone = await patientsWrittenFor([laterPick])
    expect(earlierAlone).not.toEqual(laterAlone)

    // Act
    const pickedLast = await patientsWrittenFor([earlierPick, laterPick])
    const pickedFirst = await patientsWrittenFor([laterPick, earlierPick])

    // Assert
    expect(pickedLast).toEqual(laterAlone)
    expect(pickedFirst).toEqual(laterAlone)
  })
})

/**
 * The Patients an import of `picks` writes onto a server that holds nothing,
 * with each same-person question answered with every record it asks about
 * ticked, and confirmed.
 */
const patientsWrittenAsOnePersonFor = async (
  picks: readonly PickedFile.NamedBytes[]
): Promise<readonly FhirResourceWithId[]> => {
  const read = await Effect.runPromise(
    readPickedFiles(formatRegistry, picks).pipe(Effect.provide(extractorReadingPrintedText))
  )
  const planned = await Effect.runPromise(
    planImport(
      fileSetRecordsOf(read),
      FindCandidates.nothingFound,
      FindExternalReferenceTargets.nothingFound
    )
  )
  const answered = Arr.reduce(planned.samePersonQuestions, planned, (plan, { question }) => {
    const [asked] = question.recordKeys
    if (asked === undefined) return plan
    return Option.getOrThrow(
      Option.map(
        answerSamePersonQuestion(plan, asked, {
          onePerson: question.recordKeys,
          editOfCombined: Option.none(),
        }),
        (answeredPlan) => ImportPlan.withSamePersonAnswerConfirmed(answeredPlan, asked)
      )
    )
  })
  const { resources } = ImportWrite.match(ImportWrite.of(resolvePlan(AS_OF, answered)), {
    Ready: (ready) => ready,
    Blocked: () => {
      throw new Error('Every record has a choice once each question is answered')
    },
  })
  return resources.filter(({ resourceType }) => resourceType === 'Patient')
}

/** `patients` with their ids left out: a Patient with no source record id is stored under an id minted afresh on each import. */
const withoutIds = (patients: readonly FhirResourceWithId[]): readonly unknown[] =>
  patients.map(({ id: _id, ...rest }) => rest)

describe('two files of one person whose Patients have no source record id, a month apart, answered as one person', () => {
  it.each([
    { name: 'LifeLabs report PDF', earlier: lifeLabsPick(), later: lifeLabsPick(LATER_AS_OF) },
    {
      name: 'DICOM study',
      earlier: dicomPick(),
      later: dicomPick('chest-x-ray-later.dcm', 'chest-x-ray-later', LATER_AS_OF),
    },
  ])(
    'should write one Patient as the $name picked first has it, whichever is newer',
    async ({ earlier, later }) => {
      // Arrange
      const [earlierPick, laterPick] = await Effect.runPromise(Effect.all([earlier, later]))
      const earlierAlone = withoutIds(await patientsWrittenAsOnePersonFor([earlierPick]))
      const laterAlone = withoutIds(await patientsWrittenAsOnePersonFor([laterPick]))
      expect(earlierAlone).not.toEqual(laterAlone)

      // Act
      const earlierPickedFirst = withoutIds(
        await patientsWrittenAsOnePersonFor([earlierPick, laterPick])
      )
      const laterPickedFirst = withoutIds(
        await patientsWrittenAsOnePersonFor([laterPick, earlierPick])
      )

      // Assert
      expect(earlierPickedFirst).toEqual(earlierAlone)
      expect(laterPickedFirst).toEqual(laterAlone)
    }
  )
})
