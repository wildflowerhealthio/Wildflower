import { CopiedName, DecodeDiagnosticQuestion } from '@wildflowerhealthio/decode-diagnostics'
import { writeDicom } from '@wildflowerhealthio/dicom/test-helpers'
import { FormatDecode, type PickedFile } from '@wildflowerhealthio/importer-fundamentals'
import { PositionedTextExtractor } from '@wildflowerhealthio/positioned-text'
import { Effect, Layer, Option, ParseResult, Schema } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import { formatRegistry } from '../../formats/index.ts'
import { readPickedFiles } from '../../planning/index.ts'
import { FileSet, DecodeDiagnostics, DecodeDiagnosticsText } from '../index.ts'

/**
 * Covers a batch's decode diagnostics: each format's file sets' answers
 * summed by question, and their text, which holds nothing from a file.
 */

/** The extractor no DICOM read asks for. */
const noExtractor = Layer.succeed(PositionedTextExtractor, {
  extract: () => Effect.dieMessage('No PDF is read here'),
})

/** Values a file of the batch holds, each of which the text must not. */
const FILE_VALUES = {
  fileName: 'zebediah-quux-scan.dcm',
  patientFamily: 'Quuxington',
  patientGiven: 'Zebediah',
  patientId: 'ZQ98765',
  studyInstanceUid: '1.2.826.0.1.3680043.99',
  institution: 'Distinctive Imaging Clinic',
  portalUrl: 'https://portal.example/rx/12345',
}

/** One `.dcm` holding {@link FILE_VALUES}. */
const distinctivePick: PickedFile.NamedBytes = {
  fileName: FILE_VALUES.fileName,
  bytes: writeDicom({
    StudyInstanceUID: FILE_VALUES.studyInstanceUid,
    SeriesInstanceUID: `${FILE_VALUES.studyInstanceUid}.1`,
    SOPInstanceUID: `${FILE_VALUES.studyInstanceUid}.1.1`,
    SOPClassUID: '1.2.840.10008.5.1.4.1.1.2',
    PatientName: {
      family: FILE_VALUES.patientFamily,
      given: FILE_VALUES.patientGiven,
      text: `${FILE_VALUES.patientFamily} ${FILE_VALUES.patientGiven}`,
    },
    PatientID: FILE_VALUES.patientId,
    InstitutionName: FILE_VALUES.institution,
    Modality: 'CT',
  }),
  lastModified: Option.none(),
}

/** A question whose words are status words copied from a file through `CopiedName`. */
const statusWords = DecodeDiagnosticQuestion.make({
  id: 'test/status-words',
  asks: 'Which status words does the portal write?',
  tells: 'Which statuses the decode must know.',
  expecting: { only: ['Filled'] },
})

/**
 * `statusWords` answered from words a file wrote: a status word, a URL, and
 * a patient's full name where a status word would be.
 */
const answeredStatusWords = DecodeDiagnosticQuestion.ask(
  DecodeDiagnosticQuestion.answerable(statusWords, (names: readonly string[]) =>
    DecodeDiagnosticQuestion.countByWord(names, CopiedName.statusWordOf)
  ),
  [
    'Filled',
    'Filled',
    FILE_VALUES.portalUrl,
    `${FILE_VALUES.patientGiven} ${FILE_VALUES.patientFamily}`,
  ]
)

describe('DecodeDiagnostics.of', () => {
  it('sums each format’s read file sets’ answers by question, counting apart a file set that could not be read and a file in none, of a format with no file set too', async () => {
    // Arrange
    const read = await Effect.runPromise(
      readPickedFiles(formatRegistry, [distinctivePick]).pipe(Effect.provide(noExtractor))
    )
    const [dicom] = read.fileSets
    if (dicom === undefined || !FileSet.isRead(dicom)) throw new Error('The DICOM file is read')
    const withStatusWords = (
      answeredDecodeDiagnosticQuestions: readonly DecodeDiagnosticQuestion.Answered[]
    ): FileSet.Type => FileSet.read({ ...dicom, answeredDecodeDiagnosticQuestions })
    const error = new ParseResult.ParseError({
      issue: new ParseResult.Type(Schema.Unknown.ast, 'x', 'rejected'),
    })
    const unreadable = FileSet.unreadable({ ...dicom, error })
    const [pickedFile] = dicom.pickedFiles

    // Act
    const diagnostics = DecodeDiagnostics.of({
      fileSets: [
        withStatusWords([answeredStatusWords]),
        unreadable,
        withStatusWords([answeredStatusWords]),
      ],
      unreadableFiles: [
        FormatDecode.makeUnreadableFile('har', pickedFile, error),
        FormatDecode.makeUnreadableFile('dicom', pickedFile, error),
        FormatDecode.makeUnreadableFile('dicom', pickedFile, error),
      ],
    })

    // Assert
    expect(diagnostics).toEqual([
      {
        format: 'dicom',
        readFileSetCount: 2,
        unreadableFileSetCount: 1,
        unreadableFileCount: 2,
        answeredDecodeDiagnosticQuestions: [
          {
            ...answeredStatusWords,
            answer: new Map([
              ['Filled', 4],
              ['other', 4],
            ]),
          },
        ],
      },
      {
        format: 'har',
        readFileSetCount: 0,
        unreadableFileSetCount: 0,
        unreadableFileCount: 1,
        answeredDecodeDiagnosticQuestions: [],
      },
    ])
  })
})

describe('DecodeDiagnosticsText.of', () => {
  it('writes every unexpected answer first, its unexpected counts apart, then each format’s other answers', () => {
    expect(
      DecodeDiagnosticsText.of([
        {
          format: 'dicom',
          readFileSetCount: 1,
          unreadableFileSetCount: 0,
          unreadableFileCount: 0,
          answeredDecodeDiagnosticQuestions: [answeredStatusWords],
        },
        {
          format: 'har',
          readFileSetCount: 2,
          unreadableFileSetCount: 3,
          unreadableFileCount: 10,
          answeredDecodeDiagnosticQuestions: [
            DecodeDiagnosticQuestion.ask(
              DecodeDiagnosticQuestion.answerable(statusWords, () => new Map()),
              null
            ),
          ],
        },
      ])
    ).toEqual(
      [
        'Wildflower decode diagnostics: counts only, with no record contents.',
        '',
        '1 unexpected answer',
        '',
        'test/status-words (dicom)',
        '  Which status words does the portal write?',
        '  unexpected: other 2',
        '  expected: Filled 2',
        '',
        'Other answers',
        '',
        'dicom: 1 group of files read',
        '',
        'har: 2 groups of files read, 3 could not be read, 10 files in no group could not be read',
        'test/status-words',
        '  Which status words does the portal write?',
        '  nothing looked at',
      ].join('\n')
    )
  })

  it('says there are none when no answer is unexpected', () => {
    expect(
      DecodeDiagnosticsText.of([
        {
          format: 'har',
          readFileSetCount: 1,
          unreadableFileSetCount: 0,
          unreadableFileCount: 1,
          answeredDecodeDiagnosticQuestions: [],
        },
      ])
    ).toEqual(
      [
        'Wildflower decode diagnostics: counts only, with no record contents.',
        '',
        'No unexpected answers',
        '',
        'har: 1 group of files read, 1 file in no group could not be read',
      ].join('\n')
    )
  })

  it('holds no file name, URL, full name copied where a status word would be, or value of a record of a real read', async () => {
    // Arrange
    const read = await Effect.runPromise(
      readPickedFiles(formatRegistry, [distinctivePick]).pipe(Effect.provide(noExtractor))
    )
    const [dicom] = read.fileSets
    if (dicom === undefined || !FileSet.isRead(dicom)) throw new Error('The DICOM file is read')
    const fileSets = [
      FileSet.read({
        ...dicom,
        answeredDecodeDiagnosticQuestions: [
          ...dicom.answeredDecodeDiagnosticQuestions,
          answeredStatusWords,
        ],
      }),
    ]

    // Act
    const text = DecodeDiagnosticsText.of(DecodeDiagnostics.of({ fileSets, unreadableFiles: [] }))

    // Assert
    expect({
      answersSomething: text.includes('content/patients-in-a-file-set'),
      valuesInText: Object.values(FILE_VALUES).filter((value) => text.includes(value)),
      urlsInText: text.includes('://'),
    }).toEqual({ answersSomething: true, valuesInText: [], urlsInText: false })
  })
})
