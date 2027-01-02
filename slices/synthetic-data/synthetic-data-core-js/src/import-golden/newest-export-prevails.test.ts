import type { FhirResourceWithId } from '@wildflowerhealthio/fhir-r4/resources'
import { formatRegistry } from '@wildflowerhealthio/importer-core/formats'
import { importWithSuggestions } from '@wildflowerhealthio/importer-core/import-with-suggestions'
import {
  FindCandidates,
  FindExternalReferenceTargets,
} from '@wildflowerhealthio/importer-core/planning'
import type { PickedFile } from '@wildflowerhealthio/importer-fundamentals'
import { Effect } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import { AS_OF, extractorReadingPrintedText, LATER_AS_OF, rexallPick } from './generated-picks.ts'

/**
 * Covers two files of one format imported together: the record both hold, a
 * copy of one source record in each, is written as the later file has it,
 * whichever is picked first.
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
