import { DecodeDiagnosticQuestion } from '@wildflowerhealthio/decode-diagnostics'
import { makeDicomSettings, sharedStudyNote } from '@wildflowerhealthio/dicom-importer-core'
import { writeDicom } from '@wildflowerhealthio/dicom/test-helpers'
import { FileSetNote, type PickedFile } from '@wildflowerhealthio/importer-fundamentals'
import { PositionedTextExtractor } from '@wildflowerhealthio/positioned-text'
import { Array as Arr, DateTime, Effect, Layer, Option, ParseResult, Schema } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import { formatRegistry } from '../../formats/index.ts'
import { readFileSetAgain, readPickedFiles } from '../../planning/index.ts'
import * as FileSet from '../batch/file-set.ts'
import { type BatchAsRead, fileSetWithId, notesOf } from './planned-batch.ts'

/**
 * Covers the notes of a file set (`notesOf`) over the real DICOM importer:
 * two studies read apart under one Study Instance UID each carry the
 * shared-study note, made from the batch's file sets as they stand.
 */

/** The study both files state. */
const STUDY_INSTANCE_UID = '1.2.3.4.5'

/** One `.dcm` of the study, its patient `patientId`. */
const studyPick = (fileName: string, patientId: string): PickedFile.NamedBytes => ({
  fileName,
  bytes: writeDicom({
    StudyInstanceUID: STUDY_INSTANCE_UID,
    SeriesInstanceUID: '1.2.3.4.5.1',
    SOPInstanceUID: `1.2.3.4.5.1.${fileName}`,
    SOPClassUID: '1.2.840.10008.5.1.4.1.1.2',
    PatientName: { family: 'Doe', given: 'John', text: 'Doe John' },
    PatientID: patientId,
    Modality: 'CT',
  }),
  lastModified: Option.none(),
})

/** The extractor no DICOM read asks for. */
const noExtractor = Layer.succeed(PositionedTextExtractor, {
  extract: () => Effect.dieMessage('No PDF is read here'),
})

/** One study stated under two patients: two DICOM file sets. */
const twoSetsOfOneStudy = (): Promise<Omit<BatchAsRead, 'readAt'>> =>
  Effect.runPromise(
    readPickedFiles(formatRegistry, [
      studyPick('p1.dcm', 'P001'),
      studyPick('p2.dcm', 'P002'),
    ]).pipe(Effect.provide(noExtractor))
  )

/** The DICOM file sets of `batch`, the first and the second. */
const dicomFileSetsOf = (
  batch: Pick<BatchAsRead, 'fileSets'>
): readonly [FileSet.Of<'dicom'>, FileSet.Of<'dicom'>] => {
  const [first, second] = Arr.filter(batch.fileSets, (fileSet) => fileSet.format === 'dicom')
  if (first === undefined || second === undefined) throw new Error('Two DICOM file sets are read')
  return [first, second]
}

/** Each of `batch`'s file sets' action-required notes. */
const actionRequiredNotesOf = (
  batch: Pick<BatchAsRead, 'fileSets'>
): readonly (readonly FileSetNote.Type[])[] =>
  batch.fileSets.map((fileSet) =>
    notesOf(formatRegistry, batch, fileSet).filter(FileSetNote.is('ActionRequired'))
  )

describe('notesOf', () => {
  it('should give each of two file sets stating one study the shared-study note, and still both after one is read again', async () => {
    // Arrange
    const read = await twoSetsOfOneStudy()
    const [first, second] = dicomFileSetsOf(read)

    // Act
    const firstReadAgain = await Effect.runPromise(
      readFileSetAgain(
        formatRegistry,
        first,
        makeDicomSettings({ timeZone: DateTime.zoneUnsafeMakeNamed('Asia/Tokyo') })
      ).pipe(Effect.provide(noExtractor))
    )
    const readAgain = { fileSets: [firstReadAgain, second] }

    // Assert
    const shared = [sharedStudyNote(STUDY_INSTANCE_UID)]
    expect({
      read: actionRequiredNotesOf(read),
      readAgain: actionRequiredNotesOf(readAgain),
      firstChanged: firstReadAgain !== first && FileSet.isRead(firstReadAgain),
    }).toEqual({ read: [shared, shared], readAgain: [shared, shared], firstChanged: true })
  })

  it('should give no shared-study note for a study it shares with a file set that could not be read', async () => {
    // Arrange
    const read = await twoSetsOfOneStudy()
    const [first, second] = dicomFileSetsOf(read)
    const secondUnreadable = FileSet.unreadable({
      format: second.format,
      pickedFiles: second.pickedFiles,
      settings: second.settings,
      error: new ParseResult.ParseError({
        issue: new ParseResult.Type(Schema.Unknown.ast, 'p2.dcm', 'rejected'),
      }),
    })

    // Act
    const notes = actionRequiredNotesOf({ fileSets: [first, secondUnreadable] })

    // Assert
    expect({ notes, whileBothRead: actionRequiredNotesOf(read) }).toEqual({
      notes: [[], []],
      whileBothRead: Array.from({ length: 2 }, () => [sharedStudyNote(STUDY_INSTANCE_UID)]),
    })
  })
})

describe('notesOf, with answered questions', () => {
  /** A question expecting only `yes`, with a reviewer's note when `reviewerNote` is given. */
  const yesQuestion = (id: string, reviewerNote?: string): DecodeDiagnosticQuestion.Type =>
    DecodeDiagnosticQuestion.make({
      id,
      asks: 'Is each one so?',
      tells: 'Whether each one is so.',
      expecting: { only: [DecodeDiagnosticQuestion.YES], reviewerNote },
    })

  /** `question` answered `no` once. */
  const answeredNo = (question: DecodeDiagnosticQuestion.Type): DecodeDiagnosticQuestion.Answered =>
    DecodeDiagnosticQuestion.ask(
      DecodeDiagnosticQuestion.answerable(
        question,
        () => new Map([[DecodeDiagnosticQuestion.NO, 1]])
      ),
      null
    )

  it('should give a note for each unexpected answer whose question has a reviewer’s note, after the decode’s notes and before those across file sets', async () => {
    // Arrange
    const read = await twoSetsOfOneStudy()
    const [first, second] = dicomFileSetsOf(read)
    if (!FileSet.isRead(first)) throw new Error('The first DICOM file set is read')
    const answeredFirst = FileSet.read({
      format: first.format,
      pickedFiles: first.pickedFiles,
      settings: first.settings,
      records: first.records,
      notes: first.notes,
      answeredDecodeDiagnosticQuestions: [
        answeredNo(yesQuestion('test/noted', 'Some records are not so.')),
        answeredNo(yesQuestion('test/unnoted')),
      ],
    })

    // Act
    const notes = notesOf(formatRegistry, { fileSets: [answeredFirst, second] }, answeredFirst)

    // Assert
    expect(notes).toEqual([
      ...first.notes,
      FileSetNote.attentionNeeded('Some records are not so.'),
      sharedStudyNote(STUDY_INSTANCE_UID),
    ])
  })
})

describe('fileSetWithId', () => {
  it('should give the file set of the batch with the id, read or not', async () => {
    // Arrange
    const read = await twoSetsOfOneStudy()
    const [first, second] = dicomFileSetsOf(read)
    const secondUnreadable = FileSet.unreadable({
      format: second.format,
      pickedFiles: second.pickedFiles,
      settings: second.settings,
      error: new ParseResult.ParseError({
        issue: new ParseResult.Type(Schema.Unknown.ast, 'p2.dcm', 'rejected'),
      }),
    })
    const batch = { fileSets: [first, secondUnreadable] }

    // Act / Assert
    expect([fileSetWithId(batch, first.id), fileSetWithId(batch, second.id)]).toEqual([
      first,
      secondUnreadable,
    ])
  })

  it('should throw for an id that names no file set of the batch, a defect', async () => {
    // Arrange
    const read = await twoSetsOfOneStudy()
    const [first, second] = dicomFileSetsOf(read)

    // Act / Assert
    expect(() => fileSetWithId({ fileSets: [first] }, second.id)).toThrow(second.id)
  })
})
