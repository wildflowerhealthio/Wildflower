import type { RunSmart } from '@wildflowerhealthio/fhir-r4-react/smart'
import { persistTransactionBundle } from '@wildflowerhealthio/fhir-r4/clients'
import {
  fileSetRecordsOf,
  type ImportPlan,
  IncomingResource,
} from '@wildflowerhealthio/importer-core/domain'
import {
  FindCandidates,
  FindExternalReferenceTargets,
  planImport,
  readPickedFiles,
} from '@wildflowerhealthio/importer-core/planning'
import { ImportWrite, resolvePlan } from '@wildflowerhealthio/importer-core/review'
import {
  type LifeLabsPdfSettings,
  makeLifeLabsPdfSettings,
} from '@wildflowerhealthio/lifelabs-pdf-importer-core'
import { layoutDocument } from '@wildflowerhealthio/lifelabs-pdf-importer-core/test-helpers'
import { PositionedTextExtractor } from '@wildflowerhealthio/positioned-text'
import { Array as Arr, DateTime, Effect, Option } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import { formatRegistry } from './registry.ts'
import { routingServer } from './screen-server.test-helpers.ts'

/**
 * A LifeLabs report imported onto the in-process server, then planned again
 * under settings that give its Patient another key. Its printed text stands
 * in for pdfjs.
 */

const REPORT: Parameters<typeof layoutDocument>[0][number] = {
  labNo: '2026-JJ6330780',
  referenceNumber: '',
  referringSiteId: '',
  patient: {
    name: 'BANKS, TYRA',
    age: '',
    sex: 'F',
    dateOfBirth: 'Jan 02 1990',
    healthCardNumber: '1234567890 AB',
    phone: '',
    patientId: '',
  },
  orderedBy: '',
  copyTo: [],
  dateOfService: 'Aug 13 2026 13:02',
  reportedOn: 'Aug 14 2026 11:37',
  lab: { addressLines: ['100 International Blvd.'], telephone: '', tollFree: '', fax: '' },
  status: 'FINAL RESULTS',
  pageNumbers: [1],
  sections: [
    {
      name: 'Chemistry',
      comments: [],
      groups: [
        {
          name: 'Electrolytes',
          rows: ['Sodium', 'Potassium', 'Chloride'].map((name) => ({
            name,
            flag: '',
            result: '100',
            referenceRange: '',
            unit: 'mmol/L',
            labLicence: '#5687',
            comments: [],
          })),
        },
      ],
    },
  ],
}

/** The plan of the report, its health card read as `healthCardProvince`'s, against what the server of `runSmart` holds. */
const planUnder = async (
  runSmart: RunSmart,
  healthCardProvince: LifeLabsPdfSettings['healthCardProvince']
): Promise<ImportPlan.Type> => {
  const format = formatRegistry['lifelabs-pdf']
  const registry = {
    ...formatRegistry,
    'lifelabs-pdf': {
      ...format,
      defaultSettings: makeLifeLabsPdfSettings({ ...format.defaultSettings, healthCardProvince }),
    },
  }
  const picks = [
    {
      fileName: 'report.pdf',
      bytes: new TextEncoder().encode('%PDF-1.7\n'),
      lastModified: Option.none(),
    },
  ]
  const read = await Effect.runPromise(
    readPickedFiles(registry, picks).pipe(
      Effect.provideService(PositionedTextExtractor, {
        extract: () => Effect.succeed(layoutDocument([REPORT])),
      })
    )
  )
  return runSmart(
    planImport(
      fileSetRecordsOf(read),
      FindCandidates.findCandidatesOnServer,
      FindExternalReferenceTargets.findExternalReferenceTargetsOnServer
    )
  )
}

/** Why each record of `plan` but its source file is suggested what it is, by its type. */
const reasonsOf = (plan: ImportPlan.Type): readonly (readonly [string, string])[] =>
  plan.entries
    .map((entry) => [IncomingResource.resourceTypeOf(entry), entry.suggestion.reason._tag] as const)
    .filter(([resourceType]) => resourceType !== 'DocumentReference')

describe('a LifeLabs report planned again under another health card province', () => {
  it('should ask about its Patient, matched by name and birth date, and about each result, no more surely hers than that Patient is', async () => {
    // Arrange
    const runSmart = routingServer({})
    const { resources } = ImportWrite.match(
      ImportWrite.of(
        resolvePlan(DateTime.unsafeMake('2026-09-01T00:00:00Z'), await planUnder(runSmart, 'ON'))
      ),
      {
        Ready: (ready) => ready,
        Blocked: () => {
          throw new Error('Nothing on an empty server needs a decision')
        },
      }
    )
    if (!Arr.isNonEmptyReadonlyArray(resources)) throw new Error('A report has records')
    await runSmart(persistTransactionBundle(resources))

    // Act
    const planned = await planUnder(runSmart, 'Other')

    // Assert
    expect(reasonsOf(planned)).toEqual([
      ['Patient', 'MatchNotCertain'],
      ['Observation', 'MatchNotCertain'],
      ['Observation', 'MatchNotCertain'],
      ['Observation', 'MatchNotCertain'],
      ['DiagnosticReport', 'MatchNotCertain'],
    ])
  })
})
