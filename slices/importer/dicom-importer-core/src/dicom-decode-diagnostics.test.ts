import { DecodeDiagnosticQuestion } from '@wildflowerhealthio/decode-diagnostics'
import { DicomHeader } from '@wildflowerhealthio/dicom'
import {
  type DicomTagMap,
  withElementsSpliced,
  writeDicom,
} from '@wildflowerhealthio/dicom/test-helpers'
import { DateTime, Either } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import {
  type DicomSettings,
  makeDicomSettings,
  type StudyInstance,
  DicomDecodeDiagnostics,
} from './index.ts'

/**
 * Covers each DICOM question's answer from a study's headers and settings:
 * what each looks at, and the word each thing is counted under.
 */

/** Toronto, whose offset on {@link FILE_TAGS}' study date, in daylight time, is `-0400`. */
const SETTINGS: DicomSettings = makeDicomSettings({
  timeZone: DateTime.zoneUnsafeMakeNamed('America/Toronto'),
})

/** One file's tags, the fields every question here reads set to agree. */
const FILE_TAGS: DicomTagMap = {
  StudyInstanceUID: '1.2.3.4.5',
  SeriesInstanceUID: '1.2.3.4.5.1',
  SeriesNumber: 1,
  SOPInstanceUID: '1.2.3.4.5.1.1',
  SOPClassUID: '1.2.840.10008.5.1.4.1.1.2',
  InstanceNumber: 1,
  PatientName: { family: 'Doe', given: 'John', text: 'Doe John' },
  PatientID: 'P001',
  PatientBirthDate: '19800101',
  PatientSex: 'M',
  Modality: 'CT',
  SeriesDescription: 'Axial',
  BodyPartExamined: 'CHEST',
  StudyDate: '20240315',
  StudyTime: '143022',
}

/** The header of a file's `bytes`, failing the test when they do not parse. */
const headerOfBytes = (bytes: Uint8Array): DicomHeader.Type =>
  Either.getOrThrowWith(DicomHeader.tryFromDicomFile(bytes), (error) => new Error(error.reason))

/** One file of a study, its tags {@link FILE_TAGS} with `overrides`. */
const fileOf = (overrides: DicomTagMap = {}): StudyInstance => ({
  header: headerOfBytes(writeDicom({ ...FILE_TAGS, ...overrides })),
})

/** The `n`th instance of series 1, numbered `n`. */
const instance = (n: number, overrides: DicomTagMap = {}): StudyInstance =>
  fileOf({ SOPInstanceUID: `1.2.3.4.5.1.${n}`, InstanceNumber: n, ...overrides })

/** Each DICOM question asked of `files` under {@link SETTINGS}. */
const answeredOf = (
  files: readonly StudyInstance[]
): readonly DecodeDiagnosticQuestion.Answered[] =>
  DicomDecodeDiagnostics.questions.map((question) =>
    DecodeDiagnosticQuestion.ask(question, { files, settings: SETTINGS })
  )

/** Each DICOM question's id beside its answer's counts, from `files`. */
const answersOf = (
  files: readonly StudyInstance[]
): Readonly<Record<string, readonly (readonly [string, number])[]>> =>
  Object.fromEntries(answeredOf(files).map(({ id, answer }) => [id, [...answer]]))

/** The answer to the question `id` from `files`. */
const answerTo = (
  id: string,
  files: readonly StudyInstance[]
): readonly (readonly [string, number])[] => answersOf(files)[id] ?? []

/** The DICOM tags of Institution Name, which the import never writes, and Study Description, which it does; both LO. */
const INSTITUTION_NAME = 0x0008_0080
const STUDY_DESCRIPTION = 0x0008_1030

/** `München` in Latin-1. */
const MUNICH_LATIN_1 = new Uint8Array([0x4d, 0xfc, 0x6e, 0x63, 0x68, 0x65, 0x6e])

/** A file whose text tag `tag` is `München` in Latin-1, its other tags {@link FILE_TAGS} with `overrides`. */
const latin1File = (tag: number, overrides: DicomTagMap = {}): StudyInstance => ({
  header: headerOfBytes(
    withElementsSpliced(writeDicom({ ...FILE_TAGS, ...overrides }), [
      { tag, vr: 'LO', value: MUNICH_LATIN_1 },
    ])
  ),
})

describe('the DICOM questions', () => {
  it('look at nothing in no files', () => {
    expect(Object.values(answersOf([]))).toEqual(DicomDecodeDiagnostics.questions.map(() => []))
  })

  it('answer every question as expected of a well-formed study', () => {
    const files = [instance(1), instance(2, { TimezoneOffsetFromUTC: '-0400' })]
    expect(answeredOf(files).filter(DecodeDiagnosticQuestion.hasUnexpectedAnswer)).toEqual([])
    expect(answersOf(files)).toEqual({
      'dicom/files-stating-a-utc-offset': [
        ['yes', 1],
        ['no', 1],
      ],
      'dicom/stated-offsets-match-the-chosen-zone': [['yes', 1]],
      'dicom/patient-ids-have-an-issuer': [['none', 1]],
      'dicom/files-agree-on-the-patient': [['yes', 2]],
      'dicom/undeclared-text-is-ascii': [['yes', 2]],
      'dicom/how-study-times-are-written': [['hours and minutes or longer', 2]],
      'dicom/instances-are-picked-once': [['yes', 2]],
      'dicom/files-by-modality': [['CT', 2]],
      'dicom/series-files-agree': [['yes', 2]],
      'dicom/series-have-no-gaps': [['yes', 1]],
      'dicom/files-with-parser-warnings': [['yes', 2]],
    })
  })

  describe('dicom/stated-offsets-match-the-chosen-zone', () => {
    it('counts an offset the chosen zone has on the study’s date under yes, another under no', () => {
      expect(
        answerTo('dicom/stated-offsets-match-the-chosen-zone', [
          instance(1, { TimezoneOffsetFromUTC: '-0400' }),
          instance(2, { TimezoneOffsetFromUTC: '-0500' }),
          instance(3, { TimezoneOffsetFromUTC: '+0100' }),
        ])
      ).toEqual([
        ['yes', 1],
        ['no', 2],
      ])
    })

    it('reads the zone’s offset on the study’s own date, at midday when the time does not read', () => {
      expect(
        answerTo('dicom/stated-offsets-match-the-chosen-zone', [
          instance(1, { StudyDate: '20240115', TimezoneOffsetFromUTC: '-0500' }),
          instance(2, { StudyTime: undefined, TimezoneOffsetFromUTC: '-0400' }),
        ])
      ).toEqual([['yes', 2]])
    })

    it('looks at nothing that states no offset, one not &ZZXX, or no date that reads', () => {
      expect(
        answerTo('dicom/stated-offsets-match-the-chosen-zone', [
          instance(1),
          instance(2, { TimezoneOffsetFromUTC: 'EST' }),
          instance(3, { StudyDate: undefined, TimezoneOffsetFromUTC: '+0100' }),
        ])
      ).toEqual([])
    })
  })

  describe('dicom/patient-ids-have-an-issuer', () => {
    it('counts a Patient ID under a URI issuer as a universal issuer', () => {
      expect(
        answerTo('dicom/patient-ids-have-an-issuer', [
          fileOf({
            IssuerOfPatientIDQualifiersSequence: {
              localNamespaceEntityId: undefined,
              universalEntityId: '2.16.840.1.113883.3.42',
              universalEntityIdType: 'ISO',
            },
          }),
        ])
      ).toEqual([['universal issuer', 1]])
    })

    it('counts one named only locally, or by an id naming no URI, as a local issuer', () => {
      const answer = (overrides: DicomTagMap): readonly (readonly [string, number])[] =>
        answerTo('dicom/patient-ids-have-an-issuer', [fileOf(overrides)])
      expect(answer({ IssuerOfPatientID: 'HOSPITAL' })).toEqual([['local issuer', 1]])
      expect(
        answer({
          IssuerOfPatientIDQualifiersSequence: {
            localNamespaceEntityId: undefined,
            universalEntityId: 'hospital.example',
            universalEntityIdType: 'DNS',
          },
        })
      ).toEqual([['local issuer', 1]])
    })

    it('looks at nothing when the patient is known by name alone', () => {
      expect(
        answerTo('dicom/patient-ids-have-an-issuer', [fileOf({ PatientID: undefined })])
      ).toEqual([])
    })
  })

  describe('dicom/files-agree-on-the-patient', () => {
    it('counts each file writing another name, birth date or gender than the representative under no', () => {
      expect(
        answerTo('dicom/files-agree-on-the-patient', [
          instance(2, { PatientName: { family: 'Doe', given: 'Jon', text: 'Doe Jon' } }),
          instance(3, { PatientBirthDate: '19800102' }),
          instance(4, { PatientSex: 'F' }),
          instance(5),
          instance(1),
        ])
      ).toEqual([
        ['yes', 2],
        ['no', 3],
      ])
    })

    it('compares what the Patient is written from, not how the files spell it', () => {
      expect(
        answerTo('dicom/files-agree-on-the-patient', [
          instance(1),
          instance(2, { PatientBirthDate: '1980.01.01', PatientSex: 'm' }),
          instance(3, { PatientName: { family: 'Doe John', given: '', text: 'Doe John' } }),
        ])
      ).toEqual([
        ['yes', 2],
        ['no', 1],
      ])
    })
  })

  describe('dicom/undeclared-text-is-ascii', () => {
    it('counts a file declaring no set whose written text is beyond ASCII under no', () => {
      expect(
        answerTo('dicom/undeclared-text-is-ascii', [
          instance(1),
          latin1File(STUDY_DESCRIPTION, { SOPInstanceUID: '1.2.3.4.5.1.2' }),
          latin1File(STUDY_DESCRIPTION, {
            SOPInstanceUID: '1.2.3.4.5.1.3',
            SpecificCharacterSet: 'ISO_IR 6',
          }),
        ])
      ).toEqual([
        ['yes', 1],
        ['no', 2],
      ])
    })

    it('counts text beyond ASCII the import never writes under yes', () => {
      expect(answerTo('dicom/undeclared-text-is-ascii', [latin1File(INSTITUTION_NAME)])).toEqual([
        ['yes', 1],
      ])
    })

    it('looks at nothing when every file declares its set', () => {
      expect(
        answerTo('dicom/undeclared-text-is-ascii', [
          fileOf({ SpecificCharacterSet: 'ISO_IR 100' }),
          latin1File(STUDY_DESCRIPTION, { SpecificCharacterSet: 'ISO_IR 100' }),
        ])
      ).toEqual([])
    })
  })

  describe('dicom/how-study-times-are-written', () => {
    it('counts each file under how its study time is written, never the time', () => {
      expect(
        answerTo('dicom/how-study-times-are-written', [
          instance(1, { StudyTime: '1430' }),
          instance(2, { StudyTime: '143022.5' }),
          instance(3, { StudyTime: '14' }),
          instance(4, { StudyTime: '14:30:22' }),
          instance(5, { StudyTime: undefined }),
          instance(6, { StudyTime: '1275' }),
        ])
      ).toEqual([
        ['hours and minutes or longer', 2],
        ['hours alone', 1],
        ['with colons', 1],
        ['absent', 1],
        ['something else', 1],
      ])
    })
  })

  describe('dicom/instances-are-picked-once', () => {
    it('counts a SOP Instance UID two files state under no, once', () => {
      expect(
        answerTo('dicom/instances-are-picked-once', [instance(1), instance(2), instance(1)])
      ).toEqual([
        ['yes', 1],
        ['no', 1],
      ])
    })
  })

  describe('dicom/files-by-modality', () => {
    it('counts each file under its modality, and one the standard does not define under other', () => {
      expect(
        answerTo('dicom/files-by-modality', [
          instance(1, { Modality: 'SR' }),
          instance(2, { Modality: 'CT' }),
          instance(3, { Modality: 'SR' }),
          instance(4, { Modality: 'Scanner' }),
          instance(5, { Modality: '1.2.3' }),
        ])
      ).toEqual([
        ['SR', 2],
        ['CT', 1],
        ['other', 2],
      ])
    })
  })

  describe('dicom/series-files-agree', () => {
    it('counts each file stating another modality, description or body part than its series’ first under no', () => {
      expect(
        answerTo('dicom/series-files-agree', [
          instance(1),
          instance(2, { Modality: 'MR' }),
          instance(3, { SeriesDescription: 'Coronal' }),
          instance(4, { BodyPartExamined: 'HEAD' }),
          fileOf({
            SeriesInstanceUID: '1.2.3.4.5.2',
            SeriesNumber: 2,
            SOPInstanceUID: '1.2.3.4.5.2.1',
            Modality: 'MR',
          }),
        ])
      ).toEqual([
        ['yes', 2],
        ['no', 3],
      ])
    })
  })

  describe('dicom/series-have-no-gaps', () => {
    it('counts a series whose instance numbers skip one under no', () => {
      const secondSeries = (n: number): StudyInstance =>
        fileOf({
          SeriesInstanceUID: '1.2.3.4.5.2',
          SeriesNumber: 2,
          SOPInstanceUID: `1.2.3.4.5.2.${n}`,
          InstanceNumber: n,
        })
      expect(
        answerTo('dicom/series-have-no-gaps', [
          instance(3),
          instance(4),
          instance(5),
          secondSeries(1),
          secondSeries(3),
        ])
      ).toEqual([
        ['yes', 1],
        ['no', 1],
      ])
    })

    it('looks at nothing in a series with a file stating no instance number', () => {
      expect(
        answerTo('dicom/series-have-no-gaps', [
          instance(1),
          instance(2, { InstanceNumber: undefined }),
        ])
      ).toEqual([])
    })
  })

  describe('dicom/files-with-parser-warnings', () => {
    it('counts a file the parser warned about under no', () => {
      const warned: StudyInstance = {
        header: { ...instance(2).header, parserWarnings: ['missing sequence delimiter'] },
      }
      expect(answerTo('dicom/files-with-parser-warnings', [instance(1), warned])).toEqual([
        ['yes', 1],
        ['no', 1],
      ])
    })
  })

  it('show no value from the files in any word', () => {
    const personal: DicomTagMap = {
      PatientName: { family: 'Quixote', given: 'Zebulon', text: 'Quixote Zebulon' },
      PatientID: 'Dulcinea',
      IssuerOfPatientID: 'Rocinante',
      PatientBirthDate: '19530704',
      PatientSex: 'F',
      AccessionNumber: 'Toboso',
      StudyDescription: 'Mancha',
      SeriesDescription: 'Barataria',
      InstitutionName: 'Sanson',
      Modality: 'Panza',
      StudyTime: '09:41:00',
      TimezoneOffsetFromUTC: '-0330',
    }
    const files = [
      instance(1, personal),
      instance(4, {
        ...personal,
        PatientName: { family: 'Cervantes', given: 'Miguel', text: 'Cervantes Miguel' },
        StudyTime: '0941',
      }),
    ]
    const values = [
      'Quixote',
      'Zebulon',
      'Cervantes',
      'Dulcinea',
      'Rocinante',
      '19530704',
      'Toboso',
      'Mancha',
      'Barataria',
      'Sanson',
      'Panza',
      '09:41',
      '0941',
      '-0330',
      '1.2.3.4.5',
    ]
    const answers = answersOf(files)
    const words = Object.values(answers).flatMap((answer) => answer.map(([word]) => word))
    expect(words.filter((word) => values.some((value) => word.includes(value)))).toEqual([])
    expect(answers['dicom/files-by-modality']).toEqual([['other', 2]])
    expect(answers['dicom/how-study-times-are-written']).toEqual([
      ['with colons', 1],
      ['hours and minutes or longer', 1],
    ])
  })
})
