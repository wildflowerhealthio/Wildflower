import { MatchBasis, ResourceMatch } from '@wildflowerhealthio/fhir-r4/clients'
import { type FhirResourceWithId, literalReferenceOf } from '@wildflowerhealthio/fhir-r4/resources'
import { numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import { FastCheck as fc, Option } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import * as EquivalentLiteralReferences from '../../domain/differences/equivalent-literal-references.ts'
import {
  FileSetRecord,
  OnePerRecord,
  RecordKeyed,
  RecordWithCandidates,
} from '../../domain/index.ts'
import { formatRegistry } from '../../formats/index.ts'
import {
  detached,
  exactMatches,
  fileSetRecordOf,
  fuzzyMatches,
  noExternalReferenceTargets,
  OTHER_SOURCE,
  serverHolding,
  SOURCE,
  stored,
  storedTyra,
  tyraA,
  tyraWire,
} from '../../testing/import-plan.test-helpers.ts'
import { groupFileSetRecords } from './group-file-set-records.ts'
import { type ImportWithCandidates, patientOfRecord } from './patient-of-record.ts'

/**
 * Covers whose a server record is that shares a number with an incoming
 * record: told by what the server holds of the record's Patient, else by
 * the two references as written.
 */

/** A reference naming the Patient `value` identifies under `system`. */
const patientNamedBy = (value: string, system: string = SOURCE): object => ({
  type: 'Patient',
  identifier: { system, value },
})

const weightWire = {
  resourceType: 'Observation',
  identifier: [{ system: SOURCE, value: 'weight' }],
  status: 'final',
  code: { text: 'Weight' },
}

/**
 * The literals of the server records matched to `incoming` by
 * `searchResult` that are another patient's, in an import that also holds
 * Tyra ({@link tyraA}) when `foundForTyra` says what the server holds of her.
 */
const ofAnotherPatient = (
  incoming: object,
  searchResult: ResourceMatch.SearchResult,
  foundForTyra: Option.Option<ResourceMatch.SearchResult> = Option.none()
): readonly string[] => {
  const incomingRecord = fileSetRecordOf(detached(incoming), 'incoming')
  const { records, recordReferences } = groupFileSetRecords([
    ...Option.toArray(Option.as(foundForTyra, tyraA)),
    incomingRecord,
  ])
  const recordsWithCandidates = serverHolding([
    [RecordKeyed.keyOf(incomingRecord), searchResult],
    ...Option.toArray(
      Option.map(foundForTyra, (found) => [RecordKeyed.keyOf(tyraA), found] as const)
    ),
  ])(records)
  const onePerRecord = OnePerRecord.fromValues(recordsWithCandidates)
  const importWithCandidates: ImportWithCandidates = {
    recordsWithCandidates: onePerRecord,
    recordKeyIndex: recordReferences.recordKeyIndex,
    externalReferenceExactMatches: noExternalReferenceTargets(recordReferences.external),
    equivalentLiteralReferences: EquivalentLiteralReferences.make(recordsWithCandidates),
  }
  const incomingWithCandidates = Option.getOrThrow(
    OnePerRecord.get(onePerRecord, RecordKeyed.keyOf(incomingRecord))
  )
  return RecordWithCandidates.withIdentityMatchesGraded(
    incomingWithCandidates,
    patientOfRecord(importWithCandidates, incomingWithCandidates)
  )
    .gradedIdentityMatches.filter(({ basis }) =>
      Option.contains(MatchBasis.toldApartByOf(basis), 'patient')
    )
    .map(({ resource }) => literalReferenceOf(resource))
}

/** Whether the server's weight, whose subject is `storedSubject`, is another patient's than the import's, whose subject is `incomingSubject`. */
const isWeightOfAnother = (
  incomingSubject: object | undefined,
  storedSubject: object | undefined,
  foundForTyra?: ResourceMatch.SearchResult
): boolean =>
  ofAnotherPatient(
    { ...weightWire, subject: incomingSubject },
    exactMatches(stored({ ...weightWire, id: 'o-1', subject: storedSubject })),
    Option.fromNullable(foundForTyra)
  ).length > 0

/** A stored Tyra keyed by the import's number, born `birthDate`, under `id`. */
const tyraBornOn = (birthDate: string, id: string): FhirResourceWithId =>
  stored({ ...tyraWire('tyra', { birthDate }), id })

/** A stored Tyra keyed by another source, under `p-1`. */
const namesake = stored({ ...tyraWire('tyra-at-other', {}, OTHER_SOURCE), id: 'p-1' })

describe('patientOfRecord, the import holding the record’s Patient', () => {
  const byName = fuzzyMatches([namesake, 'probable'])
  const possiblyByName = fuzzyMatches([namesake, 'possible'])
  const byIdentifier = exactMatches(storedTyra)
  const bornAnotherDay = exactMatches(tyraBornOn('1950-06-07', 'p-1'))
  const namesakeByIdentifier = patientNamedBy('tyra-at-other', OTHER_SOURCE)

  it.each([
    ['the literal of her name match', byName, { reference: 'Patient/p-1' }],
    ['an identifier her name match carries', byName, namesakeByIdentifier],
    ['the literal of her identity match', byIdentifier, { reference: 'Patient/p-1' }],
    [
      'her identity match, by a literal beside another identifier',
      byIdentifier,
      { ...namesakeByIdentifier, reference: 'Patient/p-1' },
    ],
    ['the identifier the import names her by', byName, patientNamedBy('tyra')],
    [
      'the identifier the import names her by, beside a literal none of her matches is under',
      byName,
      { ...patientNamedBy('tyra'), reference: 'Patient/p-2' },
    ],
    [
      'her identity match, by a literal that pins a version',
      byIdentifier,
      { reference: 'Patient/p-1/_history/2' },
    ],
  ])('should give none when the server’s names %s', (_, foundForTyra, storedSubject) => {
    expect(isWeightOfAnother(patientNamedBy('tyra'), storedSubject, foundForTyra)).toBe(false)
  })

  it.each([
    ['a literal none of her matches is under', byName, { reference: 'Patient/p-2' }],
    ['an identifier none of her matches carries', byName, patientNamedBy('stranger')],
    [
      'anyone, by a literal, and she has no match',
      ResourceMatch.NothingFound(),
      { reference: 'Patient/p-1' },
    ],
    ['the literal of a match only possible by name', possiblyByName, { reference: 'Patient/p-1' }],
    ['an identifier a match only possible by name carries', possiblyByName, namesakeByIdentifier],
    ['her match born another day', bornAnotherDay, { reference: 'Patient/p-1' }],
    [
      'her match born another day, by the identifier the two share',
      bornAnotherDay,
      patientNamedBy('tyra'),
    ],
    [
      'her match born another day, by a number her match born her day carries too',
      exactMatches(tyraBornOn('1990-01-02', 'p-1'), tyraBornOn('1950-06-07', 'p-2')),
      patientNamedBy('tyra'),
    ],
    [
      'her match born another day, found first, by a number her match born her day carries too',
      exactMatches(tyraBornOn('1950-06-07', 'p-2'), tyraBornOn('1990-01-02', 'p-1')),
      patientNamedBy('tyra'),
    ],
    [
      'her identity match’s id on a server that may be another, by an absolute URL',
      byIdentifier,
      { reference: 'https://elsewhere.example/fhir/Patient/p-1' },
    ],
  ])('should give the server record when it names %s', (_, foundForTyra, storedSubject) => {
    expect(isWeightOfAnother(patientNamedBy('tyra'), storedSubject, foundForTyra)).toBe(true)
  })

  it('should read a record that names its Patient by the literal the import writes her under', () => {
    // Arrange
    const provisionalSubject = { reference: FileSetRecord.provisionalLiteralOf(tyraA) }

    // Act
    const isOfAnother = {
      herMatch: isWeightOfAnother(provisionalSubject, { reference: 'Patient/p-1' }, byIdentifier),
      stranger: isWeightOfAnother(provisionalSubject, { reference: 'Patient/p-2' }, byIdentifier),
      underThatLiteral: isWeightOfAnother(
        provisionalSubject,
        provisionalSubject,
        ResourceMatch.NothingFound()
      ),
    }

    // Assert
    expect(isOfAnother).toEqual({ herMatch: false, stranger: true, underThatLiteral: false })
  })

  it('should give only the one of several that is another patient’s', () => {
    // Arrange
    const weightOf = (id: string, patientId: string): FhirResourceWithId =>
      stored({ ...weightWire, id, subject: { reference: `Patient/${patientId}` } })

    // Act
    const strangers = ofAnotherPatient(
      { ...weightWire, subject: patientNamedBy('tyra') },
      exactMatches(weightOf('o-1', 'p-1'), weightOf('o-2', 'p-stranger')),
      Option.some(byIdentifier)
    )

    // Assert
    expect(strangers).toEqual(['Observation/o-2'])
  })
})

describe('patientOfRecord, the two references as written', () => {
  it.each([
    ['the server’s names none', patientNamedBy('tyra'), undefined],
    ['the server’s holds a display alone', patientNamedBy('tyra'), { display: 'Tyra Ashford' }],
    ['the import’s names none', undefined, patientNamedBy('tyra')],
    ['the import’s holds a display alone', { display: 'T. Ashford' }, patientNamedBy('tyra')],
    [
      'the server’s adds the literal and a display to the identifier the import’s names',
      patientNamedBy('tyra'),
      { ...patientNamedBy('tyra'), reference: 'Patient/p-1', display: 'Tyra Ashford' },
    ],
  ])('should give none when %s', (_, incomingSubject, storedSubject) => {
    expect(isWeightOfAnother(incomingSubject, storedSubject)).toBe(false)
  })

  it('should read the patient of a type that names it as `patient`', () => {
    // Arrange
    const fluShot = (value: string): object => ({
      resourceType: 'Immunization',
      identifier: [{ system: SOURCE, value: 'flu-shot' }],
      status: 'completed',
      vaccineCode: { text: 'Influenza' },
      occurrenceDateTime: '2026-01-02',
      patient: patientNamedBy(value),
    })

    // Act
    const strangers = ofAnotherPatient(
      fluShot('tyra'),
      exactMatches(stored({ ...fluShot('stranger'), id: 'i-1' }))
    )

    // Assert
    expect(strangers).toEqual(['Immunization/i-1'])
  })

  it('should give none for a source file, whoever either is filed on', () => {
    // Arrange
    const sourceFileOn = (value: string): object => ({
      resourceType: 'DocumentReference',
      identifier: [{ system: SOURCE, value: 'file-hash' }],
      status: 'current',
      category: [{ coding: [formatRegistry.dicom.sourceFileFormat.coding] }],
      content: [],
      subject: patientNamedBy(value),
    })

    // Act
    const strangers = ofAnotherPatient(
      sourceFileOn('tyra'),
      exactMatches(stored({ ...sourceFileOn('stranger'), id: 'd-1' }))
    )

    // Assert
    expect(strangers).toEqual([])
  })

  it('property: should give the server record exactly when the two name different patients, whatever else differs', () => {
    const side = fc.record({
      patient: fc.constantFrom('tyra', 'stranger'),
      status: fc.constantFrom('final', 'amended', 'preliminary'),
    })
    fc.assert(
      fc.property(side, side, (ofImport, ofServer) => {
        // Arrange
        const wireOf = ({ patient, status }: typeof ofImport): object => ({
          ...weightWire,
          status,
          subject: patientNamedBy(patient),
        })

        // Act
        const strangers = ofAnotherPatient(
          wireOf(ofImport),
          exactMatches(stored({ ...wireOf(ofServer), id: 'o-1' }))
        )

        // Assert
        expect(strangers).toEqual(ofImport.patient === ofServer.patient ? [] : ['Observation/o-1'])
      }),
      { numRuns: numRunsFor({ base: 50 }) }
    )
  })
})
