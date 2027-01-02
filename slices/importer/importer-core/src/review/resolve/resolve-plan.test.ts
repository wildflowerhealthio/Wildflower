import { ResourceMatch } from '@wildflowerhealthio/fhir-r4/clients'
import {
  FhirResourceSchema,
  type FhirResourceWithId,
  literalReferenceOf,
  ResourceReferences,
} from '@wildflowerhealthio/fhir-r4/resources'
import { numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import { Array as Arr, FastCheck as fc, HashSet, Option, Schema } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import {
  ImportPlan,
  FileSetRecord,
  OnePerRecord,
  PlanEntry,
  RecordChoice,
  RecordKeyed,
  type RecordWithCandidates,
} from '../../domain/index.ts'
import {
  exactMatches,
  fileSetRecordOf,
  detached,
  drBrown,
  type CandidatesBy,
  OTHER_SOURCE,
  prescription,
  prescriptionWire,
  NAMES,
  samplePlan,
  serverHolding,
  SOURCE,
  stored,
  storedBrown,
  storedTyra,
  tyraA as tyra,
  tyraWire,
  nothingFoundFor,
} from '../../testing/import-plan.test-helpers.ts'
import {
  planOf,
  planWith,
  resolutionOf,
  resolvedOf,
} from '../../testing/resolve-plan.test-helpers.ts'
import {
  afterPlanStep,
  generatedImportArbitrary,
  generatedPlanOf,
  planStepArbitrary,
} from './generated-import.test-helpers.ts'
import * as ImportWrite from './import-write.ts'
import * as PlanResolution from './plan-resolution.ts'

/**
 * Covers resolving a plan: the id each record is written under, what each
 * choice writes, records that use one server record writing it once, and
 * when an implied record is written.
 */

/** Find candidates on a server holding `underDerivedId` under `fileSetRecord`'s derived id and finding `searchResult` for it, nothing for any other record. */
const serverUnder =
  (
    fileSetRecord: FileSetRecord.Type,
    underDerivedId: FhirResourceWithId,
    searchResult: ResourceMatch.SearchResult = ResourceMatch.NothingFound()
  ): CandidatesBy =>
  (records) =>
    nothingFoundFor(records).map((nothingFound): RecordWithCandidates.Type =>
      RecordKeyed.sameKey(nothingFound.record, RecordKeyed.keyOf(fileSetRecord))
        ? {
            record: nothingFound.record,
            searchResult,
            serverRecordUnderDerivedId: Option.some(underDerivedId),
          }
        : nothingFound
    )

/**
 * The id `fileSetRecord`'s record is saved as new under in `plan`, moved off
 * its provisional id since a server record sits there; throws when it has
 * not moved.
 */
const idBesideServerRecordOf = (
  plan: ImportPlan.Type,
  fileSetRecord: FileSetRecord.Type
): string => {
  const id = PlanEntry.idIfSavedAsNew(
    Option.getOrThrow(ImportPlan.get(plan, RecordKeyed.keyOf(fileSetRecord)))
  )
  if (id === fileSetRecord.provisionalId.id)
    throw new Error(
      `${fileSetRecord.batchScopedKey} would be saved as new under its provisional id`
    )
  return id
}

/** The written form of `fileSetRecord`'s record in `plan` as wire JSON, or `None`. */
const writtenWireOf = (
  plan: ImportPlan.Type,
  fileSetRecord: FileSetRecord.Type
): Option.Option<unknown> =>
  Option.map(PlanResolution.writtenOf(resolvedOf(resolutionOf(plan), fileSetRecord)), (resource) =>
    Schema.encodeSync(FhirResourceSchema)(resource)
  )

/** The literal reference of every resource `plan`'s write writes, in plan order. */
const writtenReferencesOf = (plan: ImportPlan.Type): readonly string[] =>
  ImportWrite.match(ImportWrite.of(resolutionOf(plan)), {
    Ready: ({ resources }) => resources.map(literalReferenceOf),
    Blocked: () => [],
  })

const useStoredTyra = (fieldsTaken: readonly string[] = []): RecordChoice.Type =>
  RecordChoice.MergeIntoExistingRecord({
    existing: storedTyra,
    fieldsTaken: HashSet.fromIterable(fieldsTaken),
  })

describe('resolvePlan, the id each record is written under', () => {
  it('should write a record saved as new under the id Place gave it', () => {
    // Arrange
    const plan = planWith([tyra])

    // Act
    const resolved = resolvedOf(resolutionOf(plan), tyra)

    // Assert
    expect({
      id: PlanResolution.idIfWrittenOrLinked(resolved),
      written: Option.map(PlanResolution.writtenOf(resolved), literalReferenceOf),
    }).toEqual({
      id: Option.some(tyra.provisionalId.id),
      written: Option.some(`Patient/${tyra.provisionalId.id}`),
    })
  })

  it('should save a record as new under another id than the server record under its derived id, and leave that record unwritten', () => {
    // Arrange
    const underDerivedId = stored({
      ...tyraWire('tyra'),
      identifier: [],
      id: tyra.provisionalId.id,
    })
    const plan = planWith(
      [tyra],
      [[tyra, RecordChoice.SaveAsNewRecord()]],
      serverUnder(tyra, underDerivedId)
    )

    // Act
    const resolved = resolvedOf(resolutionOf(plan), tyra)

    // Assert
    expect({
      id: PlanResolution.idIfWrittenOrLinked(resolved),
      written: Option.map(PlanResolution.writtenOf(resolved), literalReferenceOf),
    }).toEqual({
      id: Option.some(idBesideServerRecordOf(plan, tyra)),
      written: Option.some(`Patient/${idBesideServerRecordOf(plan, tyra)}`),
    })
  })

  it('should give the same resolution, ids included, each time one plan is resolved', () => {
    // Arrange
    const underDerivedId = stored({
      ...tyraWire('tyra'),
      identifier: [],
      id: tyra.provisionalId.id,
    })
    const plan = planWith(
      [tyra, prescription],
      [[tyra, RecordChoice.SaveAsNewRecord()]],
      serverUnder(tyra, underDerivedId)
    )

    // Act
    const [first, second] = [resolutionOf(plan), resolutionOf(plan)]

    // Assert
    expect({
      ids: OnePerRecord.inOrder(first).map(PlanResolution.idIfWrittenOrLinked),
      same: second,
    }).toEqual({
      ids: [
        Option.some(idBesideServerRecordOf(plan, tyra)),
        Option.some(prescription.provisionalId.id),
      ],
      same: first,
    })
  })

  it.each([
    {
      name: 'found by identifier and sitting under its derived id',
      searchResultOf: (underDerivedId: FhirResourceWithId) => exactMatches(underDerivedId),
    },
    {
      name: 'among several found by identifier, one under its derived id',
      searchResultOf: (underDerivedId: FhirResourceWithId) =>
        exactMatches(underDerivedId, stored({ ...tyraWire('tyra'), id: 'p-2' })),
    },
  ])(
    'should save a record as new under another id than a server record $name, and write nothing under the server record’s id',
    ({ searchResultOf }) => {
      // Arrange
      const underDerivedId = stored({ ...tyraWire('tyra'), id: tyra.provisionalId.id })
      const plan = planWith(
        [tyra],
        [[tyra, RecordChoice.SaveAsNewRecord()]],
        serverUnder(tyra, underDerivedId, searchResultOf(underDerivedId))
      )

      // Act
      const written = writtenReferencesOf(plan)

      // Assert
      expect(written).toEqual([`Patient/${idBesideServerRecordOf(plan, tyra)}`])
    }
  )

  it('should write a record saved as new under another id and another that merges into the server record under its id, never two under one', () => {
    // Arrange
    const other = fileSetRecordOf(
      detached(tyraWire('tyra-b', { gender: 'female' }, OTHER_SOURCE)),
      'tyra-b'
    )
    const underDerivedId = stored({ ...tyraWire('tyra'), id: tyra.provisionalId.id })
    const plan = planWith(
      [tyra, other],
      [
        [tyra, RecordChoice.SaveAsNewRecord()],
        [
          other,
          RecordChoice.MergeIntoExistingRecord({
            existing: underDerivedId,
            fieldsTaken: HashSet.make('gender'),
          }),
        ],
      ],
      serverUnder(tyra, underDerivedId)
    )

    // Act
    const written = writtenReferencesOf(plan)

    // Assert
    expect(written.toSorted()).toEqual(
      [
        `Patient/${idBesideServerRecordOf(plan, tyra)}`,
        `Patient/${tyra.provisionalId.id}`,
      ].toSorted()
    )
  })
})

describe('resolvePlan, each record’s label', () => {
  it('should label each suggested record by its effective choice and what is written for it, Dr. Brown Update for the identifier he adds though he takes no field', () => {
    // Arrange / Act
    const labels = OnePerRecord.inOrder(resolutionOf(samplePlan())).map(PlanResolution.labelOf)

    // Assert
    expect(labels).toEqual(['Update', 'Create', 'Update'])
  })

  it('should label a record the reviewer does not add DontAdd', () => {
    // Arrange
    const plan = ImportPlan.choose(
      samplePlan(),
      [RecordKeyed.keyOf(prescription)],
      RecordChoice.DontAdd()
    )

    // Act
    const label = PlanResolution.labelOf(resolvedOf(resolutionOf(plan), prescription))

    // Assert
    expect(label).toBe('DontAdd')
  })

  it('should label a record that links to a server record and adds nothing Update once it is edited', () => {
    // Arrange
    const plan = ImportPlan.setEdit(
      planWith([tyra], [[tyra, useStoredTyra()]]),
      RecordKeyed.keyOf(tyra),
      Option.some(detached(tyraWire('tyra', { gender: 'other' })))
    )

    // Act
    const label = PlanResolution.labelOf(resolvedOf(resolutionOf(plan), tyra))

    // Assert
    expect(label).toBe('Update')
  })

  it('should label a record with no choice Open', () => {
    // Arrange — Tyra matches two server records by identifier, so nothing is suggested
    const plan = planOf(
      [tyra],
      serverHolding([
        [RecordKeyed.keyOf(tyra), exactMatches(storedTyra, { ...storedTyra, id: 'p-2' })],
      ])
    )

    // Act
    const label = PlanResolution.labelOf(resolvedOf(resolutionOf(plan), tyra))

    // Assert
    expect(label).toBe('Open')
  })
})

describe('resolvePlan, the record each reference names', () => {
  it('should give each resolved reference the key of the record of the import it names as the record holds it, and none to one that names none', () => {
    // Arrange — the prescription names Tyra and the implied Dr. Brown by identifier, and a performer outside the import
    const prescriptionWithPerformer = fileSetRecordOf(
      detached({
        ...prescriptionWire('rx-1', { system: NAMES, value: 'Dr. Brown' }),
        performer: { reference: 'Practitioner/elsewhere' },
      }),
      'rx-1',
      'a.har'
    )
    const plan = planOf([tyra, prescriptionWithPerformer, drBrown])

    // Act
    const resolved = resolvedOf(resolutionOf(plan), prescriptionWithPerformer)

    // Assert
    expect(
      resolved.resolvedReferences.map(({ path, namedRecordKey }) => ({ path, namedRecordKey }))
    ).toEqual([
      { path: 'subject', namedRecordKey: Option.some(RecordKeyed.keyOf(tyra)) },
      { path: 'requester', namedRecordKey: Option.some(RecordKeyed.keyOf(drBrown)) },
      { path: 'performer', namedRecordKey: Option.none() },
    ])
  })

  it('should name the record a reference of the record as reviewed names, though it resolves to the existing record that record merges into', () => {
    // Arrange — Tyra merges into the stored Tyra, and the edit points the requester outside the import
    const edit = detached({
      ...prescriptionWire('rx-1', { system: NAMES, value: 'Dr. Brown' }),
      requester: { reference: 'Practitioner/elsewhere' },
    })
    const plan = ImportPlan.setEdit(
      planWith([tyra, prescription, drBrown], [[tyra, useStoredTyra()]]),
      RecordKeyed.keyOf(prescription),
      Option.some(edit)
    )

    // Act
    const resolved = resolvedOf(resolutionOf(plan), prescription)

    // Assert
    expect(
      resolved.resolvedReferences.map(({ path, reference, namedRecordKey }) => ({
        path,
        literal: reference.reference,
        namedRecordKey,
      }))
    ).toEqual([
      {
        path: 'subject',
        literal: literalReferenceOf(storedTyra),
        namedRecordKey: Option.some(RecordKeyed.keyOf(tyra)),
      },
      { path: 'requester', literal: 'Practitioner/elsewhere', namedRecordKey: Option.none() },
    ])
  })
})

describe('resolvePlan, what each choice writes', () => {
  it('should write a record with every qualified identifier its decoded file-set records carry, the prevailing one’s first', () => {
    // Arrange
    const fromA = fileSetRecordOf(
      detached(
        tyraWire('tyra', {
          identifier: [
            { system: SOURCE, value: 'tyra' },
            { system: OTHER_SOURCE, value: 'mrn-7' },
          ],
        })
      ),
      'tyra',
      'a.har'
    )
    const fromB = fileSetRecordOf(detached(tyraWire('tyra')), 'tyra', 'b.pdf')
    const plan = planWith([fromA, fromB])

    // Act
    const written = writtenWireOf(plan, fromB)

    // Assert
    expect(written).toMatchObject(
      Option.some({
        identifier: [
          { system: SOURCE, value: 'tyra' },
          { system: OTHER_SOURCE, value: 'mrn-7' },
        ],
      })
    )
  })

  it('should point `meta.source` at its source file saved as new under another id than the server record under its own', () => {
    // Arrange
    const sourceFile = fileSetRecordOf(
      detached({
        resourceType: 'DocumentReference',
        status: 'current',
        content: [{ attachment: { contentType: 'text/plain' } }],
      }),
      'source-file',
      'a.har',
      { provisionalId: { _tag: 'Derived', id: 'source-file-id' } }
    )
    const stamped = fileSetRecordOf(
      detached({ ...tyraWire('tyra'), meta: { source: 'DocumentReference/source-file-id' } }),
      'tyra'
    )
    const plan = planWith(
      [sourceFile, stamped],
      [[sourceFile, RecordChoice.SaveAsNewRecord()]],
      serverUnder(
        sourceFile,
        stored({
          resourceType: 'DocumentReference',
          id: 'source-file-id',
          status: 'current',
          content: [{ attachment: { contentType: 'application/pdf' } }],
        })
      )
    )

    // Act
    const written = writtenWireOf(plan, stamped)

    // Assert
    expect(written).toMatchObject(
      Option.some({
        meta: { source: `DocumentReference/${idBesideServerRecordOf(plan, sourceFile)}` },
      })
    )
  })

  it('should write the server record with the taken fields and the import’s new identifiers', () => {
    // Arrange
    const imported = fileSetRecordOf(
      detached(
        tyraWire('tyra', {
          gender: 'female',
          birthDate: '1990-01-03',
          identifier: [
            { system: SOURCE, value: 'tyra' },
            { system: OTHER_SOURCE, value: 'tyra-at-other' },
          ],
        })
      ),
      'tyra'
    )
    const plan = planWith([imported], [[imported, useStoredTyra(['gender'])]])

    // Act
    const written = writtenWireOf(plan, imported)

    // Assert
    expect(written).toMatchObject(
      Option.some({
        id: 'p-1',
        gender: 'female',
        birthDate: '1990-01-02',
        identifier: [
          { system: SOURCE, value: 'tyra' },
          { system: OTHER_SOURCE, value: 'tyra-at-other' },
        ],
      })
    )
  })

  it('should write the server record with only an added identifier when nothing is taken', () => {
    // Arrange
    const imported = fileSetRecordOf(detached(tyraWire('tyra-at-other', {}, OTHER_SOURCE)), 'tyra')
    const plan = planWith([imported], [[imported, useStoredTyra()]])

    // Act
    const written = writtenWireOf(plan, imported)

    // Assert
    expect(written).toMatchObject(
      Option.some({
        id: 'p-1',
        identifier: [{ value: 'tyra' }, { system: OTHER_SOURCE, value: 'tyra-at-other' }],
      })
    )
  })

  it('should write nothing for a record that links to a server record and adds nothing', () => {
    // Arrange
    const plan = planWith([tyra], [[tyra, useStoredTyra()]])

    // Act
    const resolved = resolvedOf(resolutionOf(plan), tyra)

    // Assert
    expect({
      id: PlanResolution.idIfWrittenOrLinked(resolved),
      written: PlanResolution.writtenOf(resolved),
      label: PlanResolution.labelOf(resolved),
    }).toEqual({
      id: Option.some('p-1'),
      written: Option.none(),
      label: 'LinkToExisting',
    })
  })

  it('should write an edited record that merges into a server record whole under its id, the server record’s identifiers kept', () => {
    // Arrange
    const storedWithOther = stored({
      ...tyraWire('tyra'),
      id: 'p-1',
      identifier: [
        { system: SOURCE, value: 'tyra' },
        { system: OTHER_SOURCE, value: 'kept' },
      ],
    })
    const edit = detached(tyraWire('tyra', { gender: 'other', birthDate: '1991-01-01' }))
    const plan = ImportPlan.setEdit(
      planWith(
        [tyra],
        [
          [
            tyra,
            RecordChoice.MergeIntoExistingRecord({
              existing: storedWithOther,
              fieldsTaken: HashSet.empty(),
            }),
          ],
        ]
      ),
      RecordKeyed.keyOf(tyra),
      Option.some(edit)
    )

    // Act
    const written = writtenWireOf(plan, tyra)

    // Assert
    expect(written).toMatchObject(
      Option.some({
        id: 'p-1',
        gender: 'other',
        birthDate: '1991-01-01',
        identifier: [
          { system: SOURCE, value: 'tyra' },
          { system: OTHER_SOURCE, value: 'kept' },
        ],
      })
    )
  })

  it('should write an edited record saved as new as edited, under its id', () => {
    // Arrange
    const edit = detached(tyraWire('tyra', { gender: 'other', birthDate: '1991-01-01' }))
    const plan = ImportPlan.setEdit(
      planWith([tyra], [[tyra, RecordChoice.SaveAsNewRecord()]]),
      RecordKeyed.keyOf(tyra),
      Option.some(edit)
    )

    // Act
    const written = writtenWireOf(plan, tyra)

    // Assert
    expect(written).toMatchObject(
      Option.some({ id: tyra.provisionalId.id, gender: 'other', birthDate: '1991-01-01' })
    )
  })

  it('should resolve a reference an edit holds in what is written', () => {
    // Arrange
    const edit = detached({
      ...prescriptionWire('rx-1', { system: NAMES, value: 'Dr. Brown' }),
      medicationCodeableConcept: { text: 'Metformin XR' },
    })
    const plan = ImportPlan.setEdit(
      planWith([prescription, tyra]),
      RecordKeyed.keyOf(prescription),
      Option.some(edit)
    )

    // Act
    const written = writtenWireOf(plan, prescription)

    // Assert
    expect(written).toMatchObject(
      Option.some({
        id: prescription.provisionalId.id,
        medicationCodeableConcept: { text: 'Metformin XR' },
        subject: { reference: `Patient/${tyra.provisionalId.id}` },
      })
    )
  })

  it('should write two records that use one server record as one write, later fields winning, every identifier added', () => {
    // Arrange
    const first = fileSetRecordOf(detached(tyraWire('tyra', { gender: 'female' })), 'tyra')
    const second = fileSetRecordOf(
      detached(tyraWire('tyra-b', { gender: 'male' }, OTHER_SOURCE)),
      'tyra-b',
      'b.pdf'
    )
    const plan = planWith(
      [first, second],
      [
        [first, useStoredTyra(['gender'])],
        [second, useStoredTyra(['gender'])],
      ]
    )

    // Act
    const resolution = resolutionOf(plan)
    const writes = OnePerRecord.inOrder(resolution).flatMap((resolved) =>
      Option.toArray(PlanResolution.writtenOf(resolved))
    )

    // Assert
    expect({
      distinct: new Set(writes.map(literalReferenceOf)),
      written: writes.map((resource) => Schema.encodeSync(FhirResourceSchema)(resource))[0],
    }).toMatchObject({
      distinct: new Set(['Patient/p-1']),
      written: {
        gender: 'male',
        identifier: [{ value: 'tyra' }, { system: OTHER_SOURCE, value: 'tyra-b' }],
      },
    })
  })

  it('should make a decoded record’s merge into a server record before an implied record’s, whatever their plan order, as the suggestions did', () => {
    // Arrange
    const decodedBrown = fileSetRecordOf(
      detached({
        resourceType: 'Practitioner',
        identifier: [{ system: OTHER_SOURCE, value: 'brown' }],
        name: [{ family: 'Brown', given: ['Alex'] }],
      }),
      'brown',
      'b.pdf'
    )
    const useStoredBrownTakingName = RecordChoice.MergeIntoExistingRecord({
      existing: storedBrown,
      fieldsTaken: HashSet.make('name'),
    })
    const plan = planWith(
      [prescription, drBrown, decodedBrown],
      [
        [drBrown, useStoredBrownTakingName],
        [decodedBrown, useStoredBrownTakingName],
      ]
    )

    // Act
    const written = writtenWireOf(plan, decodedBrown)

    // Assert
    expect(written).toMatchObject(Option.some({ name: [{ text: 'Dr. Brown' }] }))
  })

  it('should write nothing for a record that is not added', () => {
    // Arrange
    const plan = planWith([tyra], [[tyra, RecordChoice.DontAdd()]])

    // Act
    const resolved = resolvedOf(resolutionOf(plan), tyra)

    // Assert
    expect({
      id: PlanResolution.idIfWrittenOrLinked(resolved),
      written: PlanResolution.writtenOf(resolved),
    }).toEqual({
      id: Option.none(),
      written: Option.none(),
    })
  })
  it('should name a record with no first identifier that is not added by its type and title, never by the literal nothing is written under', () => {
    // Arrange
    const report = fileSetRecordOf(
      detached({
        resourceType: 'DocumentReference',
        status: 'current',
        content: [{ attachment: { contentType: 'application/pdf' } }],
      }),
      'report'
    )
    const observation = fileSetRecordOf(
      detached({
        resourceType: 'Observation',
        status: 'final',
        code: { text: 'A1c' },
        derivedFrom: [{ reference: FileSetRecord.provisionalLiteralOf(report) }],
      }),
      'observation'
    )
    const plan = planWith(
      [report, observation],
      [
        [report, RecordChoice.DontAdd()],
        [observation, RecordChoice.SaveAsNewRecord()],
      ]
    )

    // Act
    const written = writtenWireOf(plan, observation)

    // Assert
    expect(written).toMatchObject(
      Option.some({
        derivedFrom: [
          { reference: undefined, type: 'DocumentReference', display: report.designation },
        ],
      })
    )
  })
})

describe('resolvePlan, a server record’s unlinked references', () => {
  /** A stored prescription naming Tyra by a name-only stub, as "don't add" left it. */
  const storedWithStub = stored({
    ...prescriptionWire('rx-1', { system: NAMES, value: 'Dr. Brown' }),
    id: 'm-1',
    subject: {
      type: 'Patient',
      identifier: { system: SOURCE, value: 'tyra' },
      display: 'Tyra Ashford',
    },
  })
  const useStoredPrescription = RecordChoice.MergeIntoExistingRecord({
    existing: storedWithStub,
    fieldsTaken: HashSet.empty(),
  })

  it('should link a server record’s reference to the target the import saves as new, and write it though nothing is taken', () => {
    // Arrange
    const plan = planWith(
      [prescription, tyra],
      [
        [prescription, useStoredPrescription],
        [tyra, RecordChoice.SaveAsNewRecord()],
      ]
    )

    // Act
    const resolved = resolvedOf(resolutionOf(plan), prescription)

    // Assert
    expect({
      label: PlanResolution.labelOf(resolved),
      subject: Option.map(PlanResolution.writtenOf(resolved), (written) =>
        written.resourceType === 'MedicationRequest' ? written.subject : null
      ),
    }).toMatchObject({
      label: 'Update',
      subject: Option.some({
        reference: `Patient/${tyra.provisionalId.id}`,
        type: 'Patient',
        identifier: { value: 'tyra' },
        display: 'Tyra Ashford',
      }),
    })
  })

  it('should not write a server record for a reference whose target is not added', () => {
    // Arrange
    const plan = planWith(
      [prescription, tyra],
      [
        [prescription, useStoredPrescription],
        [tyra, RecordChoice.DontAdd()],
      ]
    )

    // Act
    const resolved = resolvedOf(resolutionOf(plan), prescription)

    // Assert
    expect({
      label: PlanResolution.labelOf(resolved),
      written: PlanResolution.writtenOf(resolved),
    }).toEqual({
      label: 'LinkToExisting',
      written: Option.none(),
    })
  })
})

/** A Patient the import holds only as implied, by its first identifier, beside Tyra. */
const impliedPatient = fileSetRecordOf(
  detached(tyraWire('implied-patient')),
  'obs-bp#placeholder',
  'c.har',
  { isImplied: true }
)
/** A decoded Observation naming {@link impliedPatient} by its provisional literal, which keeps it while added. */
const bloodPressure = fileSetRecordOf(
  detached({
    resourceType: 'Observation',
    identifier: [{ system: SOURCE, value: 'obs-bp' }],
    status: 'final',
    code: { text: 'BP' },
    subject: { reference: `Patient/${impliedPatient.provisionalId.id}` },
  }),
  'obs-bp',
  'c.har'
)
/** A server Patient naming Dr. Brown by a stub, so a merge into it links it to him. */
const storedTyraNamingBrown = stored({
  ...tyraWire('tyra', {
    generalPractitioner: [
      { type: 'Practitioner', identifier: { system: NAMES, value: 'Dr. Brown' } },
    ],
  }),
  id: 'p-3',
})
/** {@link impliedPatient} as a reviewer edits it to name Dr. Brown by his provisional literal. */
const impliedPatientNamingBrown = detached(
  tyraWire('implied-patient', {
    generalPractitioner: [{ reference: `Practitioner/${drBrown.provisionalId.id}` }],
  })
)

describe('resolvePlan, an implied record', () => {
  it('should write it only while a written record names it, else label it unneeded', () => {
    // Arrange
    const kept = planWith([prescription, drBrown])
    const notNamed = planWith([prescription, drBrown], [[prescription, RecordChoice.DontAdd()]])

    // Act
    const keptBrown = resolvedOf(resolutionOf(kept), drBrown)
    const notNamedBrown = resolvedOf(resolutionOf(notNamed), drBrown)

    // Assert
    expect([
      [Option.isSome(PlanResolution.writtenOf(keptBrown)), PlanResolution.labelOf(keptBrown)],
      [
        Option.isSome(PlanResolution.writtenOf(notNamedBrown)),
        PlanResolution.labelOf(notNamedBrown),
      ],
    ]).toEqual([
      [true, 'Create'],
      [false, 'Unneeded'],
    ])
  })

  it('should give it no id while nothing written names it, though its choice saves it as new', () => {
    // Arrange
    const kept = planWith([prescription, drBrown])
    const notNamed = planWith([prescription, drBrown], [[prescription, RecordChoice.DontAdd()]])

    // Act
    const ids = [kept, notNamed].map((plan) =>
      PlanResolution.idIfWrittenOrLinked(resolvedOf(resolutionOf(plan), drBrown))
    )

    // Assert
    expect(ids).toEqual([Option.some(drBrown.provisionalId.id), Option.none()])
  })

  it('should label it by its choice, not unneeded, when it merges into a server record it has nothing to add to and nothing written names it', () => {
    // Arrange
    const storedBrownCarryingHisName = stored({
      resourceType: 'Practitioner',
      id: 'pr-2',
      identifier: [{ system: NAMES, value: 'Dr. Brown' }],
      name: [{ text: 'Dr. Brown' }],
    })
    const plan = planWith(
      [prescription, drBrown],
      [
        [prescription, RecordChoice.DontAdd()],
        [
          drBrown,
          RecordChoice.MergeIntoExistingRecord({
            existing: storedBrownCarryingHisName,
            fieldsTaken: HashSet.empty(),
          }),
        ],
      ]
    )

    // Act
    const resolved = resolvedOf(resolutionOf(plan), drBrown)

    // Assert
    expect({
      label: PlanResolution.labelOf(resolved),
      written: PlanResolution.writtenOf(resolved),
    }).toEqual({
      label: 'LinkToExisting',
      written: Option.none(),
    })
  })

  it('should leave a server record it merges into unchanged when nothing written names it', () => {
    // Arrange
    const brownWithLicence = fileSetRecordOf(
      detached({
        resourceType: 'Practitioner',
        identifier: [
          { system: NAMES, value: 'Dr. Brown' },
          { system: SOURCE, value: 'licence-7' },
        ],
        name: [{ text: 'Dr. Brown' }],
      }),
      'rx-1#placeholder',
      'a.har',
      { isImplied: true }
    )
    const plan = planWith(
      [prescription, brownWithLicence],
      [
        [prescription, RecordChoice.DontAdd()],
        [
          brownWithLicence,
          RecordChoice.MergeIntoExistingRecord({
            existing: storedBrown,
            fieldsTaken: HashSet.empty(),
          }),
        ],
      ]
    )

    // Act
    const resolved = resolvedOf(resolutionOf(plan), brownWithLicence)

    // Assert
    expect({
      label: PlanResolution.labelOf(resolved),
      written: PlanResolution.writtenOf(resolved),
    }).toEqual({
      label: 'Unneeded',
      written: Option.none(),
    })
  })

  it('should write it when a server record a kept implied record merges into is linked to it', () => {
    // Arrange — no decoded record names Dr. Brown once the prescription is not added
    const plan = planWith(
      [prescription, drBrown, impliedPatient, bloodPressure],
      [
        [prescription, RecordChoice.DontAdd()],
        [
          impliedPatient,
          RecordChoice.MergeIntoExistingRecord({
            existing: storedTyraNamingBrown,
            fieldsTaken: HashSet.empty(),
          }),
        ],
      ]
    )

    // Act
    const resolution = resolutionOf(plan)

    // Assert
    const written = Option.map(
      PlanResolution.writtenOf(resolvedOf(resolution, impliedPatient)),
      (resource) => (resource.resourceType === 'Patient' ? resource.generalPractitioner : null)
    )
    expect({
      brown: PlanResolution.labelOf(resolvedOf(resolution, drBrown)),
      generalPractitioner: written,
    }).toMatchObject({
      brown: 'Create',
      generalPractitioner: Option.some([{ reference: `Practitioner/${drBrown.provisionalId.id}` }]),
    })
  })

  it('should write it when the edit of a kept implied record names it', () => {
    // Arrange
    const plan = ImportPlan.setEdit(
      planWith(
        [prescription, drBrown, impliedPatient, bloodPressure],
        [[prescription, RecordChoice.DontAdd()]]
      ),
      RecordKeyed.keyOf(impliedPatient),
      Option.some(impliedPatientNamingBrown)
    )

    // Act
    const written = writtenReferencesOf(plan)

    // Assert
    expect(written).toEqual(
      expect.arrayContaining([
        `Practitioner/${drBrown.provisionalId.id}`,
        `Patient/${impliedPatient.provisionalId.id}`,
      ])
    )
  })

  it('should leave it out when only an implied record that is left out names it', () => {
    // Arrange — nothing decoded names the implied Patient, whose edit alone names Dr. Brown
    const plan = ImportPlan.setEdit(
      planWith([prescription, drBrown, impliedPatient], [[prescription, RecordChoice.DontAdd()]]),
      RecordKeyed.keyOf(impliedPatient),
      Option.some(impliedPatientNamingBrown)
    )

    // Act
    const resolution = resolutionOf(plan)

    // Assert
    expect(
      [drBrown, impliedPatient].map((fileSetRecord) =>
        PlanResolution.labelOf(resolvedOf(resolution, fileSetRecord))
      )
    ).toEqual(['Unneeded', 'Unneeded'])
  })
})

/** A choice a reviewer can make for a record of `existing`'s type: save as new, don't add, or use `existing`. */
const choiceArbitrary = (existing: FhirResourceWithId): fc.Arbitrary<RecordChoice.Type> =>
  fc.constantFrom(
    RecordChoice.SaveAsNewRecord(),
    RecordChoice.DontAdd(),
    RecordChoice.MergeIntoExistingRecord({ existing, fieldsTaken: HashSet.make('name') }),
    RecordChoice.MergeIntoExistingRecord({ existing, fieldsTaken: HashSet.empty() })
  )

const result = fileSetRecordOf(
  detached({
    resourceType: 'Observation',
    identifier: [{ system: SOURCE, value: 'a1c' }],
    status: 'final',
    code: { text: 'A1c' },
    subject: { type: 'Patient', identifier: { system: SOURCE, value: 'tyra' } },
  }),
  'a1c',
  'report.pdf'
)
const storedPrescription = stored({
  ...prescriptionWire('rx-0', { system: NAMES, value: 'x' }),
  id: 'm-1',
})
const storedResult = stored({
  resourceType: 'Observation',
  id: 'o-1',
  status: 'final',
  code: { text: 'A1c' },
})
const serverRecordUnderTyrasDerivedId = stored({ ...tyraWire('tyra'), id: tyra.provisionalId.id })

/** Whether `literal` is a relative `Type/id` reference: a stored or written resource, not a URL. */
const isRelative = (literal: string): boolean => !literal.includes('://')

describe('resolvePlan properties', () => {
  it('should write each id once, name only written or used stored resources, and write no stored resource the plan does not use', () => {
    fc.assert(
      fc.property(
        fc.tuple(
          choiceArbitrary(storedPrescription),
          choiceArbitrary(storedBrown),
          choiceArbitrary(storedTyra),
          choiceArbitrary(storedResult),
          choiceArbitrary(storedTyraNamingBrown),
          choiceArbitrary(storedResult)
        ),
        fc.boolean(),
        (choices, editsImpliedPatient) => {
          // Arrange — the implied Patient, kept by the blood pressure, can merge into a server record linked to Dr. Brown, or be edited to name him
          const suggested = planOf(
            [prescription, drBrown, tyra, result, impliedPatient, bloodPressure],
            serverUnder(tyra, serverRecordUnderTyrasDerivedId)
          )
          const chosen = suggested.entries.reduce(
            (chosenSoFar, { record }, index) =>
              ImportPlan.choose(
                chosenSoFar,
                [RecordKeyed.keyOf(record)],
                choices[index] ?? RecordChoice.DontAdd()
              ),
            suggested
          )
          const plan = editsImpliedPatient
            ? ImportPlan.setEdit(
                chosen,
                RecordKeyed.keyOf(impliedPatient),
                Option.some(impliedPatientNamingBrown)
              )
            : chosen

          // Act
          const resolution = resolutionOf(plan)
          const write = ImportWrite.of(resolution)

          // Assert
          const resources = ImportWrite.match(write, {
            Ready: (ready) => ready.resources,
            Blocked: (): readonly FhirResourceWithId[] => [],
          })
          const written = resources.map(literalReferenceOf)
          // What the records write, before ImportWrite.of: a write records share (one server record they merge into) counted once
          const eachWriteOnce = Arr.dedupeWith(
            Arr.filterMap(OnePerRecord.inOrder(resolution), PlanResolution.writtenOf),
            (left, right) => left === right
          ).map(literalReferenceOf)
          const used = choices.flatMap((choice) =>
            choice._tag === 'MergeIntoExistingRecord' ? [literalReferenceOf(choice.existing)] : []
          )
          const storedLiterals = [
            storedPrescription,
            storedBrown,
            storedTyra,
            storedResult,
            storedTyraNamingBrown,
            serverRecordUnderTyrasDerivedId,
          ].map(literalReferenceOf)
          const named = new Set([...written, ...used])
          const literals = resources.flatMap((resource) =>
            ResourceReferences.collect(resource).flatMap(({ reference }) =>
              reference.reference === null ? [] : [reference.reference]
            )
          )
          expect({
            repeatedIds: eachWriteOnce.filter(
              (literal, index) => eachWriteOnce.indexOf(literal) !== index
            ),
            unnamed: literals.filter(isRelative).filter((literal) => !named.has(literal)),
            unusedStoredWritten: written.filter(
              (literal) => storedLiterals.includes(literal) && !used.includes(literal)
            ),
          }).toEqual({ repeatedIds: [], unnamed: [], unusedStoredWritten: [] })
        }
      ),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })

  it('should resolve one record per entry of the plan, in plan order, each record key once, whatever the import and the reviewer’s steps', () => {
    fc.assert(
      fc.property(
        generatedImportArbitrary,
        fc.array(planStepArbitrary, { maxLength: 6 }),
        (generated, steps) => {
          // Arrange
          const plan = steps.reduce(afterPlanStep, generatedPlanOf(generated))

          // Act
          const resolution = resolutionOf(plan)

          // Assert
          const entryKeys = plan.entries.map(RecordKeyed.keyOf)
          expect({
            resolvedKeys: OnePerRecord.inOrder(resolution).map(RecordKeyed.keyOf),
            distinctEntryKeys: HashSet.size(HashSet.fromIterable(entryKeys)),
          }).toEqual({ resolvedKeys: entryKeys, distinctEntryKeys: entryKeys.length })
        }
      ),
      { numRuns: numRunsFor({ base: 40, minimum: 10 }) }
    )
  })
})
