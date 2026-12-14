import { IdentifierAndReference } from '@wildflowerhealthio/fhir-r4/data-types'
import { FhirResourceSchema, ResourceReferences } from '@wildflowerhealthio/fhir-r4/resources'
import {
  PlanEntry,
  RecordChoice,
  RecordKeyed,
  RecordWithCandidates,
  Suggestion,
} from '@wildflowerhealthio/importer-core/domain'
import { PlanResolution } from '@wildflowerhealthio/importer-core/review'
import { HashMap, Option, Schema } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import { incomingRecordOf, tyraWire, READ_AT, storedOf } from '../plan.test-helpers.ts'
import * as RowText from './row-text.ts'

/** `fields` as a record `a.har` brings, suggested to be saved as new. */
const entryOf = (fields: object, title: string): PlanEntry.Type =>
  PlanEntry.make(
    RecordWithCandidates.nothingFound(incomingRecordOf(fields, title)),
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
): PlanResolution.ResolvedRecord =>
  PlanResolution.resolvedRecordFromParts({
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
        RecordKeyed.keyOf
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
      RowText.rowTitleOf(
        READ_AT,
        entryOf(
          {
            resourceType: 'MedicationRequest',
            status: 'completed',
            intent: 'order',
            subject: { reference: 'Patient/p-1' },
            medicationReference: { reference: '#med-1', display: 'Warfarin 4 mg tablet' },
          },
          'MedicationRequest/mr-1'
        )
      ),
    ]).toEqual(['Tyra Banks', 'Weight', 'portal-session.har', 'Warfarin 4 mg tablet · completed'])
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
      RowText.existingRecordTitleOf(
        READ_AT,
        storedOf({
          resourceType: 'MedicationDispense',
          id: 'md-1',
          status: 'completed',
          medicationReference: { reference: 'Medication/m-1', display: 'Warfarin 4 mg tablet' },
        })
      ),
    ]).toEqual([
      'Tyra Banks',
      'Weight',
      'DocumentReference/d-1',
      'Warfarin 4 mg tablet · completed',
    ])
  })
})

describe('RowText.existingRecordSubtitleIfAny', () => {
  it('says a stored Patient’s birthDate and gender, and that one states no birthDate, and gives a Practitioner none', () => {
    expect([
      RowText.existingRecordSubtitleIfAny(
        READ_AT,
        storedOf({ ...tyraWire({ gender: 'female' }), id: 's-1' })
      ),
      RowText.existingRecordSubtitleIfAny(
        READ_AT,
        storedOf({ resourceType: 'Patient', id: 's-2', name: [{ family: 'Banks' }] })
      ),
      RowText.existingRecordSubtitleIfAny(
        READ_AT,
        storedOf({
          resourceType: 'Practitioner',
          id: 'pr-1',
          name: [{ family: 'Brown', prefix: ['Dr.'] }],
          identifier: [CPSO],
        })
      ),
    ]).toEqual([Option.some('1990-01-02 · female'), Option.some('No birthDate'), Option.none()])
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

  it('names each reference, in the resource’s field order, by the record it names whatever its choice, display only where nothing is named, and leaves off one with nothing to show a reader', () => {
    // Arrange — a request for Tyra, by Dr. Brown, who is not added, seen by a nurse named only, and by a practitioner outside the import named by literal alone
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
        text: 'basedOn: ServiceRequest/order · performer: Brown (display only) · performer: Nurse Joy (display only) · subject: Tyra Banks',
      }),
      RowText.RowDetail.Text({ text: 'No references to these records' }),
    ])
  })

  it('prints a reference held twice in a field once, and leaves off one that names no record of the import and carries no display', () => {
    // Arrange — as Rexall lists one prescription twice in authorizingPrescription, tagged order and refill, outside the import
    const prescriptionOf = (tag: string, displayField: object): object => ({
      reference: 'MedicationRequest/rx-1',
      identifier: { system: `https://pharmacy.example/${tag}`, value: 'rx-1' },
      ...displayField,
    })
    const dispenseOf = (id: string, displayField: object): PlanResolution.ResolvedRecord =>
      resolvedOf(
        entryOf(
          { resourceType: 'MedicationDispense', status: 'completed' },
          `MedicationDispense/${id}`
        ),
        'Create',
        Option.some(id),
        {
          resourceType: 'MedicationDispense',
          status: 'completed',
          subject: { reference: 'Patient/p-1' },
          authorizingPrescription: [
            prescriptionOf('order', displayField),
            prescriptionOf('refill', displayField),
          ],
        },
        { subject: tyra.entry }
      )
    const displayed = dispenseOf('md-3', { display: 'Warfarin 4 mg tablet' })
    const undisplayed = dispenseOf('md-4', {})

    // Act
    const details = [displayed, undisplayed].map((resolved) =>
      RowText.detailOf(READ_AT, referencedRecords, resolved)
    )

    // Assert
    expect(details).toEqual([
      RowText.RowDetail.Text({
        text: 'subject: Tyra Banks · authorizingPrescription: Warfarin 4 mg tablet',
      }),
      RowText.RowDetail.Text({ text: 'subject: Tyra Banks' }),
    ])
  })

  it('names an ImagingStudy’s order by the order’s title, not by the display the study holds', () => {
    // Arrange — as the DICOM importer writes a study and the order it is based on
    const chestCtOrder = resolvedOf(
      entryOf(
        {
          resourceType: 'ServiceRequest',
          status: 'completed',
          intent: 'order',
          subject: { reference: 'Patient/p-1' },
          code: { text: 'Chest CT' },
        },
        'ServiceRequest/wf-2dcc'
      ),
      'Create',
      Option.some('wf-2dcc')
    )
    const study = resolvedOf(
      entryOf(
        {
          resourceType: 'ImagingStudy',
          status: 'available',
          subject: { reference: 'Patient/p-1' },
          modality: [{ code: 'CT' }],
          description: 'Chest',
          started: '2024-03-02',
        },
        'ImagingStudy/wf-09cd'
      ),
      'Create',
      Option.some('wf-09cd'),
      {
        subject: { reference: 'Patient/p-1', display: 'Banks Tyra' },
        basedOn: [{ reference: 'ServiceRequest/wf-2dcc', display: 'CT of Chest' }],
      },
      { subject: tyra.entry, 'basedOn[0]': chestCtOrder.entry }
    )
    const studyReferencedRecords = RowText.referencedRecordsOf(READ_AT, [tyra, chestCtOrder, study])

    // Act
    const title = RowText.rowTitleOf(READ_AT, study.entry)
    const detail = RowText.detailOf(READ_AT, studyReferencedRecords, study)

    // Assert
    expect([title, detail]).toEqual([
      'CT Chest · 2024-03-02',
      RowText.RowDetail.Text({ text: 'basedOn: Chest CT · subject: Tyra Banks' }),
    ])
  })

  it('counts the references held in an extension rather than naming each, which the record’s sheet still lists', () => {
    // Arrange — a dispense at a pharmacy location an extension names, of a drug a reference names
    const dispense = resolvedOf(
      entryOf(
        { resourceType: 'MedicationDispense', status: 'completed' },
        'MedicationDispense/md-1'
      ),
      'Create',
      Option.some('md-1'),
      {
        resourceType: 'MedicationDispense',
        status: 'completed',
        extension: [
          {
            url: 'https://pharmacy.example/location',
            valueReference: { reference: 'Location/store-7128' },
          },
        ],
        modifierExtension: [
          {
            url: 'https://pharmacy.example/order',
            valueReference: { reference: 'ServiceRequest/rx-1', display: 'todo' },
          },
        ],
        subject: { reference: 'Patient/p-1' },
        medicationReference: { reference: '#med-1', display: 'Warfarin 4 mg tablet' },
      },
      { subject: tyra.entry }
    )

    const extendedOnly = resolvedOf(
      entryOf(
        { resourceType: 'MedicationDispense', status: 'completed' },
        'MedicationDispense/md-2'
      ),
      'Create',
      Option.some('md-2'),
      {
        resourceType: 'MedicationDispense',
        status: 'completed',
        extension: [
          {
            url: 'https://pharmacy.example/location',
            valueReference: { reference: 'Location/store-7128' },
          },
        ],
      }
    )

    // Act
    const details = [dispense, extendedOnly].map((resolved) =>
      RowText.detailOf(READ_AT, referencedRecords, resolved)
    )

    // Assert
    expect(details).toEqual([
      RowText.RowDetail.Text({
        text: 'medicationReference: Warfarin 4 mg tablet · subject: Tyra Banks · 2 extension references',
      }),
      RowText.RowDetail.Text({ text: '1 extension reference' }),
    ])
  })
})
