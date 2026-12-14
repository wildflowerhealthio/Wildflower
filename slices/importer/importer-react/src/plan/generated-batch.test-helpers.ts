/**
 * A planned batch for the page's render and property tests: one file of
 * people and prescriptions, built as planning builds it (`groupPlacedResources`,
 * `suggestPlan`), with what the server holds of it.
 *
 * @packageDocumentation
 */
import { ResourceMatch } from '@wildflowerhealthio/fhir-r4/clients'
import {
  FhirResourceSchema,
  type FhirResourceWithId,
  StoredResourceSchema,
} from '@wildflowerhealthio/fhir-r4/resources'
import {
  ExternalReferenceExactMatches,
  RecordWithCandidates,
  type PlacedResource,
  type PlannedBatch,
} from '@wildflowerhealthio/importer-core/domain'
import {
  groupPlacedResources,
  RecordsWithCandidates,
  suggestPlan,
} from '@wildflowerhealthio/importer-core/planning'
import { Array as Arr, Option, Schema } from 'effect'

import { fileSetIdOf, READ_AT, readUnderDefaultSettings } from './plan.test-helpers.ts'

/** The one file the batch is read from. */
const PICKED_FILE = { id: '0:a.har', fileName: 'a.har', bytes: new Uint8Array() }

/** The identifier system every generated record is keyed by. */
const SYSTEM = 'https://a.example/id'

/** The copy of the wire `fields`, keyed and provisionally identified by `id`, titled `title`. */
const copyOf = (
  fields: Readonly<Record<string, unknown>>,
  id: string,
  title: string,
  isPlaceholder = false
): PlacedResource.Type => ({
  fileSetId: fileSetIdOf('har', [PICKED_FILE]),
  importerAssignedKey: `0:a.har/${String(fields['resourceType'])}/${id}`,
  title,
  isPlaceholder,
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

/**
 * The batch of one HAR, `a.har`, read at `READ_AT`:
 *
 * - Tyra, a Patient found by identifier, stating a gender the server lacks.
 * - Four Practitioners: Dr Ames found by identifier, the same as stored; Dr
 *   Bell new; Dr Cole and Dr Dunn both found by identifier as one stored
 *   practitioner, each stating what it lacks (they share a server record),
 *   Dr Cole first in merge order.
 * - Dr Unnamed, a placeholder named only by the first prescription.
 * - Three Patients matched by name only, each referenced by a weight
 *   observation, so each needs a decision; the first two are both matched to
 *   one stored Patient.
 * - `prescriptions` MedicationRequests for Tyra, each new: the first by Dr
 *   Unnamed, then by index modulo four Dr Ames, Dr Bell, Dr Cole and Dr Dunn
 *   (the second by Dr Bell, the third by Dr Cole, the fourth by Dr Dunn).
 *
 * `nameSuffix` is appended to every Practitioner's family name and every
 * medication's text, as a read again under other settings might read them.
 * The copies titled one of `leftOut` are not read, as a read again under
 * other settings might drop them. `otherPractitioners` more Practitioners,
 * Dr Other 0, Dr Other 1, …, each new, come after the four, so the
 * Practitioners' group can be longer than its first page.
 */
const generatedBatchOf = (
  prescriptions: number,
  nameSuffix = '',
  leftOut: readonly string[] = [],
  otherPractitioners = 0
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
  const allCopies: {
    readonly copy: PlacedResource.Type
    readonly searchResult: ResourceMatch.SearchResult
  }[] = [
    {
      copy: copyOf(
        personWire('Patient', 'pat', 'Tyra', 'Banks', {
          birthDate: '1990-01-02',
          gender: 'female',
        }),
        'pat',
        'Tyra'
      ),
      searchResult: ResourceMatch.ExactMatches({
        resources: [
          storedOf({
            ...personWire('Patient', 'pat', 'Tyra', 'Banks'),
            id: 's-pat',
            birthDate: '1990-01-02',
          }),
        ],
      }),
    },
    {
      copy: copyOf(
        personWire('Practitioner', 'ames', 'Ann', `Ames${nameSuffix}`),
        'ames',
        'Dr Ames'
      ),
      searchResult: ResourceMatch.ExactMatches({
        resources: [
          storedOf({
            ...personWire('Practitioner', 'ames', 'Ann', `Ames${nameSuffix}`),
            id: 's-ames',
          }),
        ],
      }),
    },
    {
      copy: copyOf(
        personWire('Practitioner', 'bell', 'Bo', `Bell${nameSuffix}`),
        'bell',
        'Dr Bell'
      ),
      searchResult: ResourceMatch.NothingFound(),
    },
    {
      copy: copyOf(
        personWire('Practitioner', 'cole', 'Cole', `Cole${nameSuffix}`, { gender: 'male' }),
        'cole',
        'Dr Cole'
      ),
      searchResult: ResourceMatch.ExactMatches({ resources: [sharedPractitioner] }),
    },
    {
      copy: copyOf(
        personWire('Practitioner', 'dunn', 'Dee', `Dunn${nameSuffix}`, {
          telecom: [{ system: 'phone', value: '555-0100' }],
        }),
        'dunn',
        'Dr Dunn'
      ),
      searchResult: ResourceMatch.ExactMatches({ resources: [sharedPractitioner] }),
    },
    {
      copy: copyOf(
        { resourceType: 'Practitioner', name: [{ text: `Dr Unnamed${nameSuffix}` }] },
        'unnamed',
        'Dr Unnamed',
        true
      ),
      searchResult: ResourceMatch.NothingFound(),
    },
    ...[0, 1, 2].flatMap((index) => [
      {
        copy: copyOf(
          personWire('Patient', `u-${index}`, `U${index}`, 'Other', { birthDate: '1980-01-01' }),
          `u-${index}`,
          `U${index}`
        ),
        searchResult: ResourceMatch.FuzzyMatches({
          matches: Arr.map(
            Arr.append(
              index < 2 ? [sharedPatient] : [],
              storedOf({
                resourceType: 'Patient',
                id: `s-u-${index}`,
                name: [{ family: 'Other', given: [`U${index}`] }],
                birthDate: '1980-01-01',
                gender: 'male',
              })
            ),
            (resource) => ({ resource, grade: 'probable' as const })
          ),
        }),
      },
      {
        copy: copyOf(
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
      copy: copyOf(
        personWire('Practitioner', `other-${index}`, 'Olive', `Other${index}`),
        `other-${index}`,
        `Dr Other ${index}`
      ),
      searchResult: ResourceMatch.NothingFound(),
    })),
    ...Array.from({ length: prescriptions }, (_, index) => ({
      copy: copyOf(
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
  const copies = allCopies.filter(({ copy }) => !leftOut.includes(copy.title))
  const { records, recordReferences } = groupPlacedResources(copies.map(({ copy }) => copy))
  const searchResultByTitle = new Map(
    copies.map(({ copy, searchResult }) => [copy.title, searchResult])
  )
  const recordsWithCandidates = records.map((record, index) =>
    RecordWithCandidates.make(() => `minted-${index}`, {
      record,
      searchResult: searchResultByTitle.get(record.title) ?? ResourceMatch.NothingFound(),
      serverRecordUnderDerivedId: Option.none(),
    })
  )
  const plan = suggestPlan(
    RecordsWithCandidates.make({
      records: recordsWithCandidates,
      externalReferenceExactMatches: ExternalReferenceExactMatches.fromEntries(
        recordReferences.external.map((externalReference) => [externalReference, []])
      ),
    }),
    recordReferences
  )
  return {
    fileSets: [
      readUnderDefaultSettings(
        { format: 'har', pickedFiles: [PICKED_FILE] },
        copies.map(({ copy }) => copy)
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
