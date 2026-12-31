import type { FhirResource } from '@wildflowerhealthio/fhir-r4/resources'
import { onlyElement } from '@wildflowerhealthio/kitchen-sink'
import { numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import { DateTime, FastCheck as fc, Option } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import { LogicalReferenceMap, type FileSetRecord, RecordReferences } from '../../domain/index.ts'
import * as PlanResolution from '../../review/resolve/plan-resolution.ts'
import {
  derivedId,
  detached,
  fileSetRecordOf,
  SOURCE,
  stored,
  tyraWire,
  nothingFoundFor,
} from '../../testing/import-plan.test-helpers.ts'
import { planOf, resolutionOf, resolvedOf } from '../../testing/resolve-plan.test-helpers.ts'
import { groupFileSetRecords } from './group-file-set-records.ts'

/**
 * Covers who Group says each fill of an import is for: the subject its
 * copies name, else the one its prescriptions agree on, whichever file
 * holds which record and in whatever order the files are picked.
 */

const RX_NUMBER = 'https://pharmacy.example/rx-number'
const HEALTH_CARD = 'https://health-card.example/hcn'

/** A logical reference to the record of `type` keyed by `value` in {@link SOURCE}. */
const named = (type: string, value: string): object => ({
  type,
  identifier: { system: SOURCE, value },
})

/** The Patient keyed by `value`, in the file `fileName`, carrying `identifiers` after its key. */
const patient = (
  value: string,
  fileName: string,
  identifiers: readonly object[] = []
): FileSetRecord.Type =>
  fileSetRecordOf(
    detached({
      resourceType: 'Patient',
      identifier: [{ system: SOURCE, value }, ...identifiers],
    }),
    value,
    fileName
  )

/** The prescription keyed by `value`, for `subject`, in the file `fileName`, under the prescription number `number`. */
const prescription = (
  value: string,
  subject: object,
  fileName: string,
  number = `number-${value}`
): FileSetRecord.Type =>
  fileSetRecordOf(
    detached({
      resourceType: 'MedicationRequest',
      identifier: [
        { system: SOURCE, value },
        { system: RX_NUMBER, value: number },
      ],
      status: 'active',
      intent: 'order',
      medicationCodeableConcept: { text: 'Amoxicillin' },
      subject,
    }),
    value,
    fileName
  )

/** The fill keyed by `value`, on `subject` when it has one, of `prescriptions`, in the file `fileName`. */
const fill = (
  value: string,
  subject: object | null,
  prescriptions: readonly object[],
  fileName: string,
  overrides: Partial<FileSetRecord.Parts> = {}
): FileSetRecord.Type =>
  fileSetRecordOf(
    detached({
      resourceType: 'MedicationDispense',
      identifier: [{ system: SOURCE, value }],
      status: 'completed',
      medicationCodeableConcept: { text: 'Amoxicillin' },
      ...(subject === null ? {} : { subject }),
      authorizingPrescription: prescriptions,
    }),
    value,
    fileName,
    overrides
  )

const rx = (value: string): object => named('MedicationRequest', value)

/** What `resource`'s `subject` names, as it spells it: its literal, else its identifier's value, else its display; `null` with no `subject`. */
const subjectNameOf = (resource: FhirResource): string | null =>
  resource.resourceType === 'MedicationDispense' && resource.subject !== null
    ? (resource.subject.reference ??
      resource.subject.identifier?.value ??
      resource.subject.display ??
      'an empty reference')
    : null

/** Who each fill of an import of `fileSetRecords` is for, by the fill's key identifier's value. */
const fillSubjectsOf = (
  fileSetRecords: readonly FileSetRecord.Type[]
): Readonly<Record<string, string | null>> =>
  Object.fromEntries(
    groupFileSetRecords(fileSetRecords)
      .records.map(({ resource }) => resource)
      .flatMap((resource) =>
        resource.resourceType === 'MedicationDispense'
          ? [[resource.identifier[0]?.value, subjectNameOf(resource)]]
          : []
      )
  )

const TYRA = named('Patient', 'tyra')
const AVERY = named('Patient', 'avery')

/** The literal reference Place gives Tyra's Patient. */
const TYRA_LITERAL = `Patient/${derivedId('Patient', 'tyra')}`

/** An import, by what its fill `fill-1` is for, in either order. */
interface FillCase {
  readonly name: string
  readonly fileSetRecords: readonly FileSetRecord.Type[]
}

/** Each of `cases` as it stands, and with its file-set records reversed. */
const inBothOrders = (
  cases: readonly FillCase[]
): readonly (FillCase & { readonly order: string })[] =>
  cases.flatMap((each) => [
    { ...each, order: 'as listed' },
    { ...each, order: 'reversed', fileSetRecords: each.fileSetRecords.toReversed() },
  ])

describe('groupFileSetRecords, who a fill is for', () => {
  it.each(
    inBothOrders([
      {
        name: 'its prescription, in another file, names her',
        fileSetRecords: [
          patient('tyra', 'status.har'),
          prescription('rx-1', TYRA, 'status.har'),
          fill('fill-1', null, [rx('rx-1')], 'history.har'),
        ],
      },
      {
        name: 'its prescription names her and no file holds her',
        fileSetRecords: [
          prescription('rx-1', TYRA, 'status.har'),
          fill('fill-1', null, [rx('rx-1')], 'status.har'),
        ],
      },
      {
        name: 'another copy of it names her, with no prescription in the import',
        fileSetRecords: [
          fill('fill-1', TYRA, [rx('rx-1')], 'status.har'),
          fill('fill-1', null, [rx('rx-1')], 'history.har'),
        ],
      },
      {
        name: 'it names its prescription by an identifier other than its key',
        fileSetRecords: [
          prescription('rx-1', TYRA, 'status.har'),
          fill(
            'fill-1',
            null,
            [
              {
                type: 'MedicationRequest',
                identifier: { system: RX_NUMBER, value: 'number-rx-1' },
              },
            ],
            'history.har'
          ),
        ],
      },
      {
        name: 'its prescriptions agree on her',
        fileSetRecords: [
          prescription('rx-1', TYRA, 'a.har'),
          prescription('rx-2', TYRA, 'b.har'),
          fill('fill-1', null, [rx('rx-1'), rx('rx-2')], 'history.har'),
        ],
      },
      {
        name: 'one of its prescriptions is not in the import',
        fileSetRecords: [
          prescription('rx-1', TYRA, 'a.har'),
          fill('fill-1', null, [rx('rx-1'), rx('rx-9')], 'history.har'),
        ],
      },
      {
        name: 'only one copy of it names its prescription',
        fileSetRecords: [
          prescription('rx-1', TYRA, 'status.har'),
          fill('fill-1', null, [rx('rx-1')], 'a.har'),
          fill('fill-1', null, [], 'b.har'),
        ],
      },
      {
        name: 'one copy of its prescription names only a display',
        fileSetRecords: [
          prescription('rx-1', TYRA, 'a.har'),
          prescription('rx-1', { type: 'Patient', display: 'Tyra' }, 'b.har'),
          fill('fill-1', null, [rx('rx-1')], 'history.har'),
        ],
      },
      {
        name: 'a copy of it names her and its prescription someone else',
        fileSetRecords: [
          prescription('rx-1', AVERY, 'status.har'),
          fill('fill-1', TYRA, [rx('rx-1')], 'status.har'),
          fill('fill-1', null, [rx('rx-1')], 'history.har'),
        ],
      },
      {
        name: 'one copy of it names her and another gives only a display',
        fileSetRecords: [
          fill('fill-1', TYRA, [], 'a.har'),
          fill('fill-1', { display: 'Someone' }, [], 'b.har'),
        ],
      },
      {
        name: 'it gives only a display and its prescription names her',
        fileSetRecords: [
          prescription('rx-1', TYRA, 'status.har'),
          fill('fill-1', { display: 'Someone' }, [rx('rx-1')], 'history.har'),
        ],
      },
      {
        name: 'one copy of it gives only a display, another nothing, and its prescription names her',
        fileSetRecords: [
          prescription('rx-1', TYRA, 'status.har'),
          fill('fill-1', { display: 'Someone' }, [rx('rx-1')], 'a.har'),
          fill('fill-1', null, [rx('rx-1')], 'b.har'),
        ],
      },
    ])
  )('should be Tyra when $name ($order)', ({ fileSetRecords }) => {
    expect(fillSubjectsOf(fileSetRecords)).toEqual({ 'fill-1': 'tyra' })
  })

  it.each(
    inBothOrders([
      {
        name: 'two copies of it name different people',
        fileSetRecords: [fill('fill-1', TYRA, [], 'a.har'), fill('fill-1', AVERY, [], 'b.har')],
      },
      {
        name: 'two copies of it name different people and its prescription one of them',
        fileSetRecords: [
          prescription('rx-1', TYRA, 'a.har'),
          fill('fill-1', TYRA, [rx('rx-1')], 'a.har'),
          fill('fill-1', AVERY, [rx('rx-1')], 'b.har'),
        ],
      },
      {
        name: 'its prescriptions name different people',
        fileSetRecords: [
          prescription('rx-1', TYRA, 'a.har'),
          prescription('rx-2', AVERY, 'b.har'),
          fill('fill-1', null, [rx('rx-1'), rx('rx-2')], 'history.har'),
        ],
      },
      {
        name: 'two copies of it name prescriptions for different people',
        fileSetRecords: [
          prescription('rx-1', TYRA, 'status.har'),
          prescription('rx-2', AVERY, 'status.har'),
          fill('fill-1', null, [rx('rx-1')], 'a.har'),
          fill('fill-1', null, [rx('rx-2')], 'b.har'),
        ],
      },
      {
        name: 'two copies of its prescription name different people',
        fileSetRecords: [
          prescription('rx-1', TYRA, 'a.har'),
          prescription('rx-1', AVERY, 'b.har'),
          fill('fill-1', null, [rx('rx-1')], 'history.har'),
        ],
      },
      {
        name: 'one copy of its prescription names her and another a Patient by a literal with no type',
        fileSetRecords: [
          prescription('rx-1', TYRA, 'a.har'),
          prescription('rx-1', { reference: 'https://other.example/Patient/1' }, 'b.har'),
          fill('fill-1', null, [rx('rx-1')], 'history.har'),
        ],
      },
      {
        name: 'one copy of its prescription names her and another a Group',
        fileSetRecords: [
          prescription('rx-1', TYRA, 'a.har'),
          prescription('rx-1', named('Group', 'household'), 'b.har'),
          fill('fill-1', null, [rx('rx-1')], 'history.har'),
        ],
      },
      {
        name: 'its one prescription names a Group',
        fileSetRecords: [
          prescription('rx-1', named('Group', 'household'), 'a.har'),
          fill('fill-1', null, [rx('rx-1')], 'history.har'),
        ],
      },
      {
        name: 'it names its prescription by a number two prescriptions carry',
        fileSetRecords: [
          prescription('rx-1', TYRA, 'a.har', 'shared'),
          prescription('rx-2', AVERY, 'b.har', 'shared'),
          fill(
            'fill-1',
            null,
            [{ type: 'MedicationRequest', identifier: { system: RX_NUMBER, value: 'shared' } }],
            'history.har'
          ),
        ],
      },
      {
        name: 'it names one prescription by its key and another by a number two prescriptions carry',
        fileSetRecords: [
          prescription('rx-1', TYRA, 'a.har'),
          prescription('rx-2', AVERY, 'b.har', 'shared'),
          prescription('rx-3', AVERY, 'b.har', 'shared'),
          fill(
            'fill-1',
            null,
            [
              rx('rx-1'),
              { type: 'MedicationRequest', identifier: { system: RX_NUMBER, value: 'shared' } },
            ],
            'history.har'
          ),
        ],
      },
      {
        name: 'one of its prescriptions names only a display',
        fileSetRecords: [
          prescription('rx-1', TYRA, 'a.har'),
          prescription('rx-2', { type: 'Patient', display: 'Avery' }, 'a.har'),
          fill('fill-1', null, [rx('rx-1'), rx('rx-2')], 'history.har'),
        ],
      },
      {
        name: 'one of its prescriptions names no Patient',
        fileSetRecords: [
          prescription('rx-1', TYRA, 'a.har'),
          prescription('rx-2', named('Group', 'household'), 'a.har'),
          fill('fill-1', null, [rx('rx-1'), rx('rx-2')], 'history.har'),
        ],
      },
      {
        name: 'its prescription is not in the import, though a Patient is',
        fileSetRecords: [
          patient('tyra', 'status.har'),
          fill('fill-1', null, [rx('rx-1')], 'history.har'),
        ],
      },
      {
        name: 'it names its prescription with no type',
        fileSetRecords: [
          prescription('rx-1', TYRA, 'status.har'),
          fill('fill-1', null, [{ identifier: { system: SOURCE, value: 'rx-1' } }], 'history.har'),
        ],
      },
      {
        name: 'its prescription names a contained Patient',
        fileSetRecords: [
          prescription('rx-1', { type: 'Patient', reference: '#patient' }, 'status.har'),
          fill('fill-1', null, [rx('rx-1')], 'history.har'),
        ],
      },
    ])
  )('should be no one when $name ($order)', ({ fileSetRecords }) => {
    expect(fillSubjectsOf(fileSetRecords)).toEqual({ 'fill-1': null })
  })

  it.each(
    inBothOrders([
      {
        name: 'a literal and a logical reference',
        fileSetRecords: [
          fill('fill-1', TYRA, [], 'a.har'),
          fill('fill-1', { reference: TYRA_LITERAL }, [], 'b.har'),
          patient('tyra', 'a.har'),
        ],
      },
      {
        name: 'two of her identifiers',
        fileSetRecords: [
          fill('fill-1', TYRA, [], 'a.har'),
          fill(
            'fill-1',
            { type: 'Patient', identifier: { system: HEALTH_CARD, value: '1234' } },
            [],
            'b.har'
          ),
          patient('tyra', 'a.har', [{ system: HEALTH_CARD, value: '1234' }]),
        ],
      },
    ])
  )('should keep the subject two copies of it spell as $name ($order)', ({ fileSetRecords }) => {
    const lastStated = fileSetRecords.findLast(
      ({ resource }) => resource.resourceType === 'MedicationDispense'
    )

    expect(fillSubjectsOf(fileSetRecords)).toEqual({
      'fill-1': lastStated === undefined ? undefined : subjectNameOf(lastStated.resource),
    })
  })

  it.each([
    { name: 'a contained Patient', subject: { reference: '#recipient' } },
    { name: 'another server’s Patient', subject: { reference: 'https://other.example/Patient/1' } },
    { name: 'a Group', subject: named('Group', 'household') },
    { name: 'a Patient the import does not hold', subject: named('Patient', 'unknown') },
  ])('should keep a subject the fill states itself: $name', ({ subject }) => {
    const stated = fill('fill-1', subject, [rx('rx-1')], 'a.har')

    const { records } = groupFileSetRecords([
      patient('tyra', 'a.har'),
      prescription('rx-1', TYRA, 'a.har'),
      stated,
    ])

    expect(records.at(-1)?.resource).toEqual(stated.resource)
  })

  it.each(
    inBothOrders([
      {
        name: 'it names no prescription',
        fileSetRecords: [
          fill('fill-1', { display: 'Someone' }, [], 'a.har'),
          fill('fill-1', null, [], 'b.har'),
        ],
      },
      {
        name: 'its prescriptions name different people',
        fileSetRecords: [
          prescription('rx-1', TYRA, 'a.har'),
          prescription('rx-2', AVERY, 'b.har'),
          fill('fill-1', { display: 'Someone' }, [rx('rx-1'), rx('rx-2')], 'a.har'),
          fill('fill-1', null, [rx('rx-1'), rx('rx-2')], 'b.har'),
        ],
      },
    ])
  )('should keep the display one copy of it gives when $name ($order)', ({ fileSetRecords }) => {
    expect(fillSubjectsOf(fileSetRecords)).toEqual({ 'fill-1': 'Someone' })
  })

  it('should keep the last display when its copies give different ones', () => {
    const givingTyra = fill('fill-1', { display: 'Tyra' }, [], 'a.har')
    const givingAvery = fill('fill-1', { display: 'Avery' }, [], 'b.har')

    expect(fillSubjectsOf([givingTyra, givingAvery])).toEqual({ 'fill-1': 'Avery' })
    expect(fillSubjectsOf([givingAvery, givingTyra])).toEqual({ 'fill-1': 'Tyra' })
  })

  it.each([
    {
      name: 'a display alone',
      older: { display: 'Avery' },
      newer: { display: 'Tyra' },
      kept: 'Tyra',
    },
    { name: 'one person', older: TYRA, newer: { reference: TYRA_LITERAL }, kept: TYRA_LITERAL },
  ])(
    'should keep the wording of the newest copy when they give $name',
    ({ older, newer, kept }) => {
      const tyra = patient('tyra', 'people.har')
      const olderFill = fill('fill-1', older, [], 'a.har', {
        fileSetAsOf: Option.some(DateTime.unsafeMake('2026-10-31')),
      })
      const newerFill = fill('fill-1', newer, [], 'b.har', {
        fileSetAsOf: Option.some(DateTime.unsafeMake('2026-11-30')),
      })

      expect(fillSubjectsOf([tyra, olderFill, newerFill])).toEqual({ 'fill-1': kept })
      expect(fillSubjectsOf([tyra, newerFill, olderFill])).toEqual({ 'fill-1': kept })
    }
  )

  it('should leave a fill one copy of which names a contained Patient off its prescription’s person, whichever copy prevails', () => {
    const request = prescription('rx-1', TYRA, 'status.har')
    const onContained = fill('fill-1', { reference: '#recipient' }, [rx('rx-1')], 'a.har')
    const onNoOne = fill('fill-1', null, [rx('rx-1')], 'b.har')

    expect(fillSubjectsOf([request, onNoOne, onContained])).toEqual({ 'fill-1': '#recipient' })
    expect(fillSubjectsOf([request, onContained, onNoOne])).toEqual({ 'fill-1': null })
  })

  it('should link the fill to its patient on the server when no file holds her', () => {
    const history = fill('fill-1', null, [rx('rx-1')], 'history.har')
    const plan = planOf(
      [prescription('rx-1', TYRA, 'status.har'), history],
      nothingFoundFor,
      (externalReferences) =>
        LogicalReferenceMap.fromEntries(
          externalReferences.map((externalReference) => [
            externalReference,
            externalReference.resourceType === 'Patient'
              ? [stored({ ...tyraWire('tyra'), id: 'p-1' })]
              : [],
          ])
        )
    )

    expect(
      Option.map(PlanResolution.writtenOf(resolvedOf(resolutionOf(plan), history)), subjectNameOf)
    ).toEqual(Option.some('Patient/p-1'))
  })

  it('should put a fill on the person its prescription’s own file means by a number a Patient of another file shares, whichever order the files come in', () => {
    // Arrange — no file of a fill but the clinic's holds anyone
    const card = { system: HEALTH_CARD, value: '1234' }
    const byCard = { type: 'Patient', identifier: card }
    const fileSetRecords = [
      patient('tyra', 'status.har', [card]),
      prescription('rx-1', byCard, 'status.har'),
      patient('tyra-at-clinic', 'clinic.har', [card]),
      fill('fill-1', null, [rx('rx-1')], 'history.har'),
      fill('fill-2', byCard, [], 'clinic.har'),
      fill('fill-3', byCard, [], 'history.har'),
    ]

    // Act
    const subjects = [fileSetRecords, fileSetRecords.toReversed()].map(fillSubjectsOf)

    // Assert — a literal where the number alone would not say it; the clinic's fill needs none, and nothing says it of the last
    const expected = { 'fill-1': TYRA_LITERAL, 'fill-2': '1234', 'fill-3': '1234' }
    expect(subjects).toEqual([expected, expected])
  })

  it('should keep the person of a fill several files hold naming them by one shared number, each file its own Patient’s', () => {
    // Arrange
    const card = { system: HEALTH_CARD, value: '1234' }
    const byCard = { type: 'Patient', identifier: card }

    // Act
    const subjects = fillSubjectsOf([
      patient('tyra', 'status.har', [card]),
      fill('fill-1', byCard, [], 'status.har'),
      patient('tyra-at-clinic', 'clinic.har', [card]),
      fill('fill-1', byCard, [], 'clinic.har'),
      fill('fill-1', byCard, [], 'history.har'),
    ])

    // Assert — on the last Patient a file says it means
    expect(subjects).toEqual({
      'fill-1': `Patient/${derivedId('Patient', 'tyra-at-clinic')}`,
    })
  })

  it('should count the fill among the referrers of the Patient it is filed on', () => {
    const { records, recordReferences } = groupFileSetRecords([
      patient('tyra', 'status.har'),
      prescription('rx-1', TYRA, 'status.har'),
      fill('fill-1', null, [rx('rx-1')], 'history.har'),
    ])
    const [tyra, request, dispense] = records

    expect(
      Option.map(Option.fromNullable(tyra), ({ key }) =>
        RecordReferences.referrersOf(recordReferences, key)
      )
    ).toEqual(Option.some([request?.key, dispense?.key]))
  })

  it('property: whatever the copies of the fills, prescriptions and Patients say, the order they come in never decides who a fill is for', () => {
    const TYRA_BY_HEALTH_CARD = {
      type: 'Patient',
      identifier: { system: HEALTH_CARD, value: '1234' },
    }
    /** Every way a subject here names Tyra: which is kept may depend on the order, and is one person. */
    const tyrasNames: readonly (string | null)[] = ['tyra', '1234', TYRA_LITERAL]
    const personsOf = (fileSetRecords: readonly FileSetRecord.Type[]): object =>
      Object.fromEntries(
        Object.entries(fillSubjectsOf(fileSetRecords)).map(([key, name]) => [
          key,
          tyrasNames.includes(name) ? 'tyra' : name,
        ])
      )

    const fileName = fc.constantFrom('a.har', 'b.har', 'c.har')
    // One display only, and no contained Patient: which of those is kept does depend on the order.
    const subject = fc.constantFrom(
      TYRA,
      TYRA_BY_HEALTH_CARD,
      { reference: TYRA_LITERAL },
      AVERY,
      named('Group', 'household'),
      { display: 'Someone' }
    )
    const prescriptionKey = fc.constantFrom('rx-1', 'rx-2', 'rx-3')
    const prescriptionNumber = fc.constantFrom('number-1', 'number-2')
    const prescriptionReference = fc.oneof(
      prescriptionKey.map(rx),
      prescriptionNumber.map((value) => ({
        type: 'MedicationRequest',
        identifier: { system: RX_NUMBER, value },
      }))
    )
    const fileSetRecord = fc.oneof(
      {
        weight: 3,
        arbitrary: fc
          .tuple(
            fc.constantFrom('fill-1', 'fill-2'),
            fc.option(subject),
            fc.array(prescriptionReference, { maxLength: 2 }),
            fileName
          )
          .map((parts) => fill(...parts)),
      },
      {
        weight: 3,
        arbitrary: fc
          .tuple(prescriptionKey, subject, fileName, prescriptionNumber)
          .map((parts) => prescription(...parts)),
      },
      {
        weight: 1,
        arbitrary: fc
          .tuple(
            fc.constant('tyra'),
            fileName,
            fc.constantFrom([], [{ system: HEALTH_CARD, value: '1234' }])
          )
          .map((parts) => patient(...parts)),
      }
    )

    fc.assert(
      fc.property(
        fc
          .array(fileSetRecord, { minLength: 2, maxLength: 8 })
          .chain((listed) =>
            fc.tuple(fc.constant(listed), fc.shuffledSubarray(listed, { minLength: listed.length }))
          ),
        ([listed, shuffled]) => {
          expect(personsOf(shuffled)).toEqual(personsOf(listed))
        }
      ),
      { numRuns: numRunsFor({ base: 500 }) }
    )
  })

  it('property: whatever files are picked in whatever order, a fill is on its own person or no one the import knows, and the order never decides', () => {
    const tyrasPrescription = prescription('rx-tyra', TYRA, 'status.har')
    const averysPrescription = prescription('rx-avery', AVERY, 'status.har')
    const tyrasFillNamingHer = fill('fill-tyra', TYRA, [rx('rx-tyra')], 'status.har')
    const contestedFillOnTyra = fill('fill-contested', TYRA, [], 'a.har')
    const contestedFillOnAvery = fill('fill-contested', AVERY, [], 'b.har')
    const averysFillGivingADisplay = fill(
      'fill-avery',
      { display: 'Someone' },
      [rx('rx-avery')],
      'status.har'
    )
    const pool = [
      patient('tyra', 'status.har'),
      patient('avery', 'status.har'),
      tyrasPrescription,
      averysPrescription,
      tyrasFillNamingHer,
      fill('fill-tyra', null, [rx('rx-tyra')], 'history.har'),
      averysFillGivingADisplay,
      fill('fill-avery', null, [rx('rx-avery')], 'history.har'),
      contestedFillOnTyra,
      contestedFillOnAvery,
    ]
    fc.assert(
      fc.property(
        fc
          .subarray(pool)
          .chain((picked) =>
            fc.tuple(fc.constant(picked), fc.shuffledSubarray(picked, { minLength: picked.length }))
          ),
        ([picked, shuffled]) => {
          const isPicked = (fileSetRecord: FileSetRecord.Type): boolean =>
            picked.includes(fileSetRecord)
          const contestedNames = [
            ...(isPicked(contestedFillOnTyra) ? ['tyra'] : []),
            ...(isPicked(contestedFillOnAvery) ? ['avery'] : []),
          ]
          const averysFillUnlessPrescribed = isPicked(averysFillGivingADisplay) ? 'Someone' : null
          const namedWhenPicked = {
            'fill-tyra':
              isPicked(tyrasPrescription) || isPicked(tyrasFillNamingHer) ? 'tyra' : null,
            'fill-avery': isPicked(averysPrescription) ? 'avery' : averysFillUnlessPrescribed,
            'fill-contested': Option.getOrNull(onlyElement(contestedNames)),
          }
          const subjects = fillSubjectsOf(picked)

          expect(fillSubjectsOf(shuffled)).toEqual(subjects)
          expect(subjects).toEqual(
            Object.fromEntries(Object.entries(namedWhenPicked).filter(([key]) => key in subjects))
          )
        }
      ),
      { numRuns: numRunsFor({ base: 200 }) }
    )
  })
})
