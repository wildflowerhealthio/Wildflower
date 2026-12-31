import { ResourceMatch, MatchBasis } from '@wildflowerhealthio/fhir-r4/clients'
/**
 * A planned batch for the page's render and property tests: one file of
 * people and prescriptions, built as planning builds it
 * (`importer-core/testing`'s `planOf`), with what the server holds of it.
 *
 * @packageDocumentation
 */
import { HumanNameAgreement } from '@wildflowerhealthio/fhir-r4/data-types'
import {
  FhirResourceSchema,
  type FhirResourceWithId,
  StoredResourceSchema,
} from '@wildflowerhealthio/fhir-r4/resources'
import { FileSetRecord, type PlannedBatch } from '@wildflowerhealthio/importer-core/domain'
import { planOf } from '@wildflowerhealthio/importer-core/testing'
import { Array as Arr, Option, Schema } from 'effect'

import {
  emptyPickedFile,
  fileSetIdOf,
  READ_AT,
  readUnderDefaultSettings,
} from './plan.test-helpers.ts'

/** The one file the batch is read from. */
const PICKED_FILE = emptyPickedFile(0, 'a.har')

/** The identifier system every generated record is keyed by. */
const SYSTEM = 'https://a.example/id'

/** The file-set record of the wire `fields`, keyed and provisionally identified by `id`, designated `designation`. */
const fileSetRecordOf = (
  fields: Readonly<Record<string, unknown>>,
  id: string,
  designation: string,
  isImplied = false
): FileSetRecord.Type =>
  FileSetRecord.fromParts({
    fileSetId: fileSetIdOf('har', [PICKED_FILE]),
    fileSetAsOf: Option.none(),
    batchScopedKey: `0:a.har/${String(fields['resourceType'])}/${id}`,
    designation,
    isImplied,
    resource: { ...Schema.decodeUnknownSync(FhirResourceSchema)({ id, ...fields }), id: null },
    sourceUrl: Option.none(),
    provisionalId: { _tag: 'Minted', id },
  })

/** A stored resource of the wire `fields`, decoded. */
const storedOf = (fields: object): FhirResourceWithId =>
  Schema.decodeUnknownSync(StoredResourceSchema)(fields)

/** A person's wire: `resourceType`, keyed by `id`, named `given` `family`, with `fields` over it. */
const personWire = (
  resourceType: 'Patient' | 'Practitioner',
  id: string,
  given: string,
  family: string,
  fields: object = {}
): Readonly<Record<string, unknown>> => ({
  resourceType,
  identifier: [{ system: SYSTEM, value: id }],
  name: [{ family, given: [given] }],
  ...fields,
})

/** The birth dates U0, U1 and U2 state, U1 none: with one family name, two born on one day could be one person. */
const BIRTH_DATES_OF_NAME_MATCHED = ['1980-01-01', undefined, '1982-03-03'] as const

/**
 * The batch of one HAR, `a.har`, read at `READ_AT`:
 *
 * - Tyra, a Patient found by identifier, stating a gender the server lacks.
 * - Four Practitioners: Dr Ames found by identifier, the same as stored; Dr
 *   Bell new; Dr Cole and Dr Dunn both found by identifier as one stored
 *   practitioner, each stating what it lacks (they share a server record),
 *   Dr Cole first in merge order.
 * - Dr Unnamed, an implied record named only by the first prescription.
 * - Three Patients matched by name only, U0, U1 and U2, so each needs a
 *   decision, each referenced by a weight observation; the first two are
 *   both matched to one stored Patient.
 * - `prescriptions` MedicationRequests for Tyra, each new: the first by Dr
 *   Unnamed, then by index modulo four Dr Ames, Dr Bell, Dr Cole and Dr Dunn
 *   (the second by Dr Bell, the third by Dr Cole, the fourth by Dr Dunn).
 *
 * `nameSuffix` is appended to every Practitioner's family name and every
 * medication's text, as a read again under other settings might read them.
 * The file-set records titled one of `leftOut` are not read, as a read again under
 * other settings might drop them. `otherPractitioners` more Practitioners,
 * Dr Other 0, Dr Other 1, …, each new, come after the four, so the
 * Practitioners' group can be longer than its first page. The server holds
 * nothing of the records titled one of `unmatched`, as a read again might
 * find once their matches are gone.
 */
const generatedBatchOf = (
  prescriptions: number,
  nameSuffix = '',
  leftOut: readonly string[] = [],
  otherPractitioners = 0,
  unmatched: readonly string[] = []
): PlannedBatch => {
  const sharedPractitioner = storedOf({
    ...personWire('Practitioner', 'cole', 'Cole', `Cole${nameSuffix}`),
    id: 's-shared',
  })
  const sharedPatient = storedOf({
    resourceType: 'Patient',
    id: 's-u-shared',
    name: [{ family: 'Other', given: ['U'] }],
    birthDate: '1980-01-01',
  })
  const allFileSetRecords: {
    readonly fileSetRecord: FileSetRecord.Type
    readonly searchResult: ResourceMatch.SearchResult
  }[] = [
    {
      fileSetRecord: fileSetRecordOf(
        personWire('Patient', 'pat', 'Tyra', 'Banks', {
          birthDate: '1990-01-02',
          gender: 'female',
        }),
        'pat',
        'Tyra'
      ),
      searchResult: ResourceMatch.ExactMatches({
        candidatesCarryingIdentifier: [
          storedOf({
            ...personWire('Patient', 'pat', 'Tyra', 'Banks'),
            id: 's-pat',
            birthDate: '1990-01-02',
          }),
        ],
      }),
    },
    {
      fileSetRecord: fileSetRecordOf(
        personWire('Practitioner', 'ames', 'Ann', `Ames${nameSuffix}`),
        'ames',
        'Dr Ames'
      ),
      searchResult: ResourceMatch.ExactMatches({
        candidatesCarryingIdentifier: [
          storedOf({
            ...personWire('Practitioner', 'ames', 'Ann', `Ames${nameSuffix}`),
            id: 's-ames',
          }),
        ],
      }),
    },
    {
      fileSetRecord: fileSetRecordOf(
        personWire('Practitioner', 'bell', 'Bo', `Bell${nameSuffix}`),
        'bell',
        'Dr Bell'
      ),
      searchResult: ResourceMatch.NothingFound(),
    },
    {
      fileSetRecord: fileSetRecordOf(
        personWire('Practitioner', 'cole', 'Cole', `Cole${nameSuffix}`, { gender: 'male' }),
        'cole',
        'Dr Cole'
      ),
      searchResult: ResourceMatch.ExactMatches({
        candidatesCarryingIdentifier: [sharedPractitioner],
      }),
    },
    {
      fileSetRecord: fileSetRecordOf(
        personWire('Practitioner', 'dunn', 'Dee', `Dunn${nameSuffix}`, {
          // Her former name is the server record's, so the two are not at odds.
          name: [
            { family: `Dunn${nameSuffix}`, given: ['Dee'] },
            { use: 'old', family: `Cole${nameSuffix}`, given: ['Cole'] },
          ],
          telecom: [{ system: 'phone', value: '555-0100' }],
        }),
        'dunn',
        'Dr Dunn'
      ),
      searchResult: ResourceMatch.ExactMatches({
        candidatesCarryingIdentifier: [sharedPractitioner],
      }),
    },
    {
      fileSetRecord: fileSetRecordOf(
        { resourceType: 'Practitioner', name: [{ text: `Dr Unnamed${nameSuffix}` }] },
        'unnamed',
        'Dr Unnamed',
        true
      ),
      searchResult: ResourceMatch.NothingFound(),
    },
    ...[0, 1, 2].flatMap((index) => [
      {
        fileSetRecord: fileSetRecordOf(
          personWire('Patient', `u-${index}`, `U${index}`, 'Other', {
            birthDate: BIRTH_DATES_OF_NAME_MATCHED[index],
          }),
          `u-${index}`,
          `U${index}`
        ),
        searchResult: ResourceMatch.FuzzyMatches({
          matchesByNameOnly: Arr.map(
            Arr.append(
              index < 2 ? [sharedPatient] : [],
              storedOf({
                resourceType: 'Patient',
                id: `s-u-${index}`,
                name: [{ family: 'Other', given: [`U${index}`] }],
                birthDate: BIRTH_DATES_OF_NAME_MATCHED[index] ?? '1981-02-02',
                gender: 'male',
              })
            ),
            (resource) => ({
              resource,
              basis: MatchBasis.ByNameOnly({
                nameAgreement: HumanNameAgreement.FamilyAndGiven(),
              }),
            })
          ),
        }),
      },
      {
        fileSetRecord: fileSetRecordOf(
          {
            resourceType: 'Observation',
            status: 'final',
            code: { text: `Weight ${index}` },
            subject: { type: 'Patient', identifier: { system: SYSTEM, value: `u-${index}` } },
          },
          `obs-${index}`,
          `Weight ${index}`
        ),
        searchResult: ResourceMatch.NothingFound(),
      },
    ]),
    ...Array.from({ length: otherPractitioners }, (_, index) => ({
      fileSetRecord: fileSetRecordOf(
        personWire('Practitioner', `other-${index}`, 'Olive', `Other${index}`),
        `other-${index}`,
        `Dr Other ${index}`
      ),
      searchResult: ResourceMatch.NothingFound(),
    })),
    ...Array.from({ length: prescriptions }, (_, index) => ({
      fileSetRecord: fileSetRecordOf(
        {
          resourceType: 'MedicationRequest',
          status: 'active',
          intent: 'order',
          subject: { reference: 'Patient/pat' },
          requester: {
            reference:
              index === 0
                ? 'Practitioner/unnamed'
                : `Practitioner/${['ames', 'bell', 'cole', 'dunn'][index % 4] ?? 'ames'}`,
          },
          medicationCodeableConcept: { text: `Drug ${index}${nameSuffix}` },
        },
        `rx-${index}`,
        `Rx ${index}`
      ),
      searchResult: ResourceMatch.NothingFound(),
    })),
  ]
  const fileSetRecords = allFileSetRecords.filter(
    ({ fileSetRecord }) => !leftOut.includes(fileSetRecord.designation)
  )
  const searchResultByTitle = new Map(
    fileSetRecords
      .filter(({ fileSetRecord }) => !unmatched.includes(fileSetRecord.designation))
      .map(({ fileSetRecord, searchResult }) => [fileSetRecord.designation, searchResult])
  )
  const plan = planOf(
    fileSetRecords.map(({ fileSetRecord }) => fileSetRecord),
    (records) =>
      records.map((record) => ({
        record,
        searchResult: searchResultByTitle.get(record.designation) ?? ResourceMatch.NothingFound(),
        serverRecordUnderDerivedId: Option.none(),
      }))
  )
  return {
    fileSets: [
      readUnderDefaultSettings(
        { format: 'har', pickedFiles: [PICKED_FILE] },
        fileSetRecords.map(({ fileSetRecord }) => fileSetRecord)
      ),
    ],
    unreadableFiles: [],
    unrecognizedFiles: [],
    duplicateFiles: [],
    readAt: READ_AT,
    plan,
  }
}

export { generatedBatchOf }
