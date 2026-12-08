import { IdentifierAndReference } from '@wildflowerhealthio/fhir-r4/data-types'
import { FhirResourceSchema, ResourceReferences } from '@wildflowerhealthio/fhir-r4/resources'
import {
  PlanEntry,
  RecordChoice,
  MatchedRecord,
  Suggestion,
} from '@wildflowerhealthio/importer-core/domain'
import { type PlanResolution } from '@wildflowerhealthio/importer-core/review'
import { HashMap, Option, Schema } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import { incomingRecordOf, tyraWire, READ_AT, storedOf } from '../plan.test-helpers.ts'
import * as RowText from './row-text.ts'

/** `fields` as a record `a.har` brings, suggested to be saved as new. */
const entryOf = (fields: object, title: string): PlanEntry.Type =>
  PlanEntry.make(
    MatchedRecord.unmatched(incomingRecordOf(fields, title)),
    Suggestion.make(Option.some(RecordChoice.SaveAsNewRecord()), Suggestion.NoMatch())
  )

/**
 * The record of `entry` resolved as `label` under `id`, holding the
 * references of the wire `resolvedFields`, each naming the record of the
 * entry `namedEntries` holds under its path.
 */
const resolvedOf = (
  entry: PlanEntry.Type,
  label: PlanResolution.Label,
  id: Option.Option<string>,
  resolvedFields: object = {},
  namedEntries: Readonly<Record<string, PlanEntry.Type>> = {}
): PlanResolution.ResolvedRecord => ({
  entry,
  label,
  id,
  resolvedReferences: ResourceReferences.collect(
    Schema.decodeUnknownSync(FhirResourceSchema)({
      resourceType: 'Observation',
      status: 'final',
      code: { text: 'Resolved' },
      ...resolvedFields,
    })
  ).map((resolvedReference) => ({
    ...resolvedReference,
    namedRecordKey: Option.map(
      Option.fromNullable(namedEntries[resolvedReference.path]),
      ({ record }) => record.key
    ),
  })),
  written: Option.none(),
})

/** The CPSO identifier Dr. Brown carries. */
const CPSO = { system: 'https://cpso.example/licence', value: '0083412' }

const tyra = resolvedOf(
  entryOf(tyraWire({ gender: 'female' }), 'Patient/p-1'),
  'Create',
  Option.some('p-1')
)
const brown = resolvedOf(
  entryOf(
    {
      resourceType: 'Practitioner',
      name: [{ family: 'Brown', prefix: ['Dr.'] }],
      identifier: [CPSO],
    },
    'Practitioner/pr-1'
  ),
  'DontAdd',
  Option.none()
)
/** An order no choice is made for yet, so a reference to it is not landed. */
const order = resolvedOf(
  entryOf(
    {
      resourceType: 'ServiceRequest',
      status: 'active',
      intent: 'order',
      subject: { display: 'Tyra Banks' },
    },
    'ServiceRequest/order'
  ),
  'Open',
  Option.none()
)
const resolution: PlanResolution.Type = [tyra, brown, order]
const referencedRecords = RowText.referencedRecordsOf(READ_AT, resolution)

describe('RowText.rowTitleOf', () => {
  it('names a person by name, any other record by its summary, else by its title in the plan', () => {
    expect([
      RowText.rowTitleOf(READ_AT, tyra.entry),
      RowText.rowTitleOf(
        READ_AT,
        entryOf(
          { resourceType: 'Observation', status: 'final', code: { text: 'Weight' } },
          'Observation/o-1'
        )
      ),
      RowText.rowTitleOf(
        READ_AT,
        entryOf(
          { resourceType: 'DocumentReference', status: 'current', content: [{ attachment: {} }] },
          'portal-session.har'
        )
      ),
    ]).toEqual(['Tyra Banks', 'Weight', 'portal-session.har'])
  })
})

describe('RowText.existingRecordTitleOf', () => {
  it('names a person the server holds by name, any other server record by its summary, else by its literal reference', () => {
    expect([
      RowText.existingRecordTitleOf(READ_AT, storedOf({ ...tyraWire(), id: 's-1' })),
      RowText.existingRecordTitleOf(
        READ_AT,
        storedOf({
          resourceType: 'Observation',
          id: 'o-1',
          status: 'final',
          code: { text: 'Weight' },
        })
      ),
      RowText.existingRecordTitleOf(
        READ_AT,
        storedOf({
          resourceType: 'DocumentReference',
          id: 'd-1',
          status: 'current',
          content: [{ attachment: {} }],
        })
      ),
    ]).toEqual(['Tyra Banks', 'Weight', 'DocumentReference/d-1'])
  })
})

describe('RowText.referenceDisplayOf', () => {
  it('shows the identifier value of a reference that names no record of the import and keeps no display or literal', () => {
    // Arrange — as a reference to an identifier two records of the import carry, which the plan names neither by
    const byIdentifier: PlanResolution.ResolvedReference = {
      path: 'requester',
      reference: {
        ...IdentifierAndReference.emptyReference,
        type: 'Practitioner',
        identifier: {
          id: null,
          extension: [],
          assigner: null,
          period: null,
          system: new URL('https://a.example/id'),
          type: null,
          use: null,
          value: 'shared',
        },
      },
      namedRecordKey: Option.none(),
    }

    expect(RowText.referenceDisplayOf(HashMap.empty(), byIdentifier)).toEqual(
      Option.some({ display: 'shared', isDisplayOnly: false })
    )
  })
})

describe('RowText.detailOf', () => {
  it('says a Patient’s birthDate and gender, and that one states no birthDate', () => {
    const undated = resolvedOf(
      entryOf({ resourceType: 'Patient', name: [{ family: 'Banks' }] }, 'Patient/p-2'),
      'Create',
      Option.some('p-2')
    )
    expect([
      RowText.detailOf(READ_AT, referencedRecords, tyra),
      RowText.detailOf(READ_AT, referencedRecords, undated),
    ]).toEqual([
      RowText.RowDetail.Text({ text: '1990-01-02 · female' }),
      RowText.RowDetail.Text({ text: 'No birthDate' }),
    ])
  })

  it('gives a Practitioner’s first identifier, and says one carries none', () => {
    const unidentified = resolvedOf(
      entryOf({ resourceType: 'Practitioner', name: [{ family: 'Grey' }] }, 'Practitioner/pr-2'),
      'Create',
      Option.some('pr-2')
    )
    expect([
      RowText.detailOf(READ_AT, referencedRecords, brown),
      RowText.detailOf(READ_AT, referencedRecords, unidentified),
    ]).toEqual([
      RowText.RowDetail.Identifier({ value: '0083412' }),
      RowText.RowDetail.Text({ text: 'No identifier' }),
    ])
  })

  it('names each reference, in the resource’s field order, by the record it names whatever its choice, display only where nothing is named', () => {
    // Arrange — a request for Tyra, by Dr. Brown, who is not added, seen by a nurse named only
    const request = resolvedOf(
      entryOf(
        { resourceType: 'Observation', status: 'final', code: { text: 'Weight' } },
        'Observation/o-1'
      ),
      'Create',
      Option.some('o-1'),
      {
        subject: { reference: 'Patient/p-1', display: 'T. Banks' },
        performer: [
          { type: 'Practitioner', identifier: CPSO },
          { display: 'Nurse Joy' },
          { reference: 'Practitioner/elsewhere' },
        ],
        basedOn: [{ reference: 'ServiceRequest/stage-id' }],
      },
      { subject: tyra.entry, 'performer[0]': brown.entry, 'basedOn[0]': order.entry }
    )
    const unreferenced = resolvedOf(
      entryOf(
        { resourceType: 'Observation', status: 'final', code: { text: 'Height' } },
        'Observation/o-2'
      ),
      'Create',
      Option.some('o-2')
    )

    // Act
    const details = [request, unreferenced].map((resolved) =>
      RowText.detailOf(READ_AT, referencedRecords, resolved)
    )

    // Assert
    expect(details).toEqual([
      RowText.RowDetail.Text({
        text: 'basedOn: ServiceRequest/order · performer: Brown (display only) · performer: Nurse Joy (display only) · performer: Practitioner/elsewhere · subject: Tyra Banks',
      }),
      RowText.RowDetail.Text({ text: 'No references' }),
    ])
  })
})
