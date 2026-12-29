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

import {
  AS_OF,
  dicomPick,
  extractorReadingPrintedText,
  LATER_AS_OF,
  lifeLabsPick,
  rexallPick,
} from './generated-picks.ts'

/**
 * Covers two files of one format imported together: the record both hold is
 * written as the later file has it, whichever is picked first.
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

describe('two files holding one person, a month apart', () => {
  it.each([
    {
      name: 'export of a Rexall account',
      earlier: rexallPick('rexall.har', AS_OF),
      later: rexallPick('rexall-later.har', LATER_AS_OF),
    },
    {
      name: 'LifeLabs report PDF',
      earlier: lifeLabsPick(),
      later: lifeLabsPick(LATER_AS_OF),
    },
    {
      name: 'DICOM study',
      earlier: dicomPick(),
      later: dicomPick('chest-x-ray-later.dcm', 'chest-x-ray-later', LATER_AS_OF),
    },
  ])(
    'should write the Patient of the later $name, whichever is picked first',
    async ({ earlier, later }) => {
      // Arrange
      const [earlierPick, laterPick] = await Effect.runPromise(Effect.all([earlier, later]))
      const earlierAlone = await patientsWrittenFor([earlierPick])
      const laterAlone = await patientsWrittenFor([laterPick])
      expect(earlierAlone).not.toEqual(laterAlone)

      // Act
      const pickedLast = await patientsWrittenFor([earlierPick, laterPick])
      const pickedFirst = await patientsWrittenFor([laterPick, earlierPick])

      // Assert
      expect(pickedLast).toEqual(laterAlone)
      expect(pickedFirst).toEqual(laterAlone)
    }
  )
})
