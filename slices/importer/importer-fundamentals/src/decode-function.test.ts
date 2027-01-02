import { DecodeDiagnosticQuestion } from '@wildflowerhealthio/decode-diagnostics'
import { IdentifierAndReference, withForbiddenId } from '@wildflowerhealthio/fhir-r4/data-types'
import {
  Observation,
  Patient,
  type FhirResourceWithoutId,
} from '@wildflowerhealthio/fhir-r4/resources'
import { Array as Arr, Effect, Either, Option, ParseResult, Schema } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import * as ContentDecodeDiagnostics from './content-decode-diagnostics.ts'
import * as DecodeFunction from './decode-function.ts'
import * as DecodedFileSet from './decoded-file-set.ts'
import * as FileSetNote from './file-set-note.ts'
import type * as PickedFile from './picked-file.ts'
import * as Section from './section.ts'
import * as SectionedList from './sectioned-list.ts'

// A decode through `importer-core`'s Place step, source files and all, is
// tested there (`place-decoded.test.ts`). What this file covers is what the
// constructor itself returns: the file sets, apart, and their records.

const BASE_URL = 'https://source.example/fhir'

/** A Patient its source calls `id`, detached: keyed by that id in the source's Patient system. */
const fakeResource = (id: string): FhirResourceWithoutId =>
  Schema.decodeUnknownSync(withForbiddenId(Patient.Schema))({
    resourceType: 'Patient',
    identifier: [{ system: `${BASE_URL}/Patient`, value: id }],
  })

/** The format's own question, which the test decode answers `yes` once per file. */
const FILE_IS_READ = DecodeDiagnosticQuestion.answerable(
  DecodeDiagnosticQuestion.make({
    id: 'test/files-are-read',
    asks: 'Is each file read?',
    tells: 'Test.',
  }),
  (pickedFiles: readonly PickedFile.Type[]) =>
    DecodeDiagnosticQuestion.countYesOrNo(pickedFiles, () => true)
)

/** The content questions answered from `resources`. */
const contentAnswersOf = (
  resources: readonly FhirResourceWithoutId[]
): readonly DecodeDiagnosticQuestion.Answered[] =>
  ContentDecodeDiagnostics.questions.map((question) =>
    DecodeDiagnosticQuestion.ask(
      question,
      resources.map((resource, index) => ({
        fileSetScopedKey: `${index}`,
        resource,
        sourceUrl: Option.none(),
        sourceRecordId: Option.none(),
      }))
    )
  )

const pickedFile = (index: number, fileName: string, bytes: number[]): PickedFile.Type => ({
  id: `${index}:${fileName}`,
  fileName,
  bytes: new Uint8Array(bytes),
  lastModified: Option.none(),
})

/** Files grouped by the prefix before their `-`; a set with an empty file rejects whole. */
const decode = DecodeFunction.make({
  format: 'test',
  groupBy: (file) => Either.right(file.fileName.split('-')[0] ?? ''),
  decodeFileSet: (pickedFiles) =>
    pickedFiles.some((file) => file.bytes.length === 0)
      ? Effect.fail(
          new ParseResult.ParseError({
            issue: new ParseResult.Type(Schema.Unknown.ast, pickedFiles[0].fileName, 'empty file'),
          })
        )
      : Effect.succeed({
          pickedFiles: Arr.map(pickedFiles, DecodedFileSet.unidentified),
          sectionedList: SectionedList.make([
            Section.make(
              pickedFiles[0].fileName,
              pickedFiles.map((file) => ({
                fileSetScopedKey: file.fileName,
                resource: fakeResource(`${file.bytes[0]}`),
                sourceUrl: Option.none(),
                sourceRecordId: Option.none(),
              }))
            ),
          ]),
          notes: [FileSetNote.routine(`${pickedFiles.length} files`)],
          asOfTimes: [],
          answeredDecodeDiagnosticQuestions: [
            DecodeDiagnosticQuestion.ask(FILE_IS_READ, pickedFiles),
          ],
        }),
})

describe('DecodeFunction.make', () => {
  it('returns each set apart, its picked files in the order they were picked, its records under their file-set-scoped keys, and its format’s answers before the content questions’', async () => {
    const files = [
      pickedFile(0, 'a-1.bin', [1]),
      pickedFile(1, 'b-1.bin', [2]),
      pickedFile(2, 'a-2.bin', [3]),
    ]
    const [a1, b1, a2] = files
    const decoded = await Effect.runPromise(decode(files, null))
    expect(decoded).toEqual({
      format: 'test',
      files,
      fileSets: [
        {
          pickedFiles: [a1, a2].map(DecodedFileSet.unidentified),
          sectionedList: SectionedList.make([
            Section.make(
              'a-1.bin',
              [a1, a2].map((file) => ({
                fileSetScopedKey: file.fileName,
                resource: fakeResource(`${file.bytes[0]}`),
                sourceUrl: Option.none(),
                sourceRecordId: Option.none(),
              }))
            ),
          ]),
          notes: [FileSetNote.routine('2 files')],
          asOfTimes: [],
          answeredDecodeDiagnosticQuestions: [
            DecodeDiagnosticQuestion.ask(FILE_IS_READ, [a1, a2]),
            ...contentAnswersOf([fakeResource('1'), fakeResource('3')]),
          ],
        },
        {
          pickedFiles: [b1].map(DecodedFileSet.unidentified),
          sectionedList: SectionedList.make([
            Section.make('b-1.bin', [
              {
                fileSetScopedKey: 'b-1.bin',
                resource: fakeResource('2'),
                sourceUrl: Option.none(),
                sourceRecordId: Option.none(),
              },
            ]),
          ]),
          notes: [FileSetNote.routine('1 files')],
          asOfTimes: [],
          answeredDecodeDiagnosticQuestions: [
            DecodeDiagnosticQuestion.ask(FILE_IS_READ, [b1]),
            ...contentAnswersOf([fakeResource('2')]),
          ],
        },
      ],
      unreadableFiles: [],
      unreadableFileSets: [],
    })
  })

  it('answers the content questions of a record that names its patient by an identifier with no type as one naming a Patient', async () => {
    const result = Schema.decodeUnknownSync(withForbiddenId(Observation.Schema))({
      resourceType: 'Observation',
      status: 'final',
      code: { text: 'Glucose' },
      subject: { identifier: { system: `${BASE_URL}/Patient`, value: 'p-1' } },
    })
    const decodeResult = DecodeFunction.make({
      format: 'test',
      decodeFileSet: (pickedFiles) =>
        Effect.succeed({
          pickedFiles: Arr.map(pickedFiles, DecodedFileSet.unidentified),
          sectionedList: SectionedList.make([
            Section.make('results', [
              {
                fileSetScopedKey: 'result',
                resource: result,
                sourceUrl: Option.none(),
                sourceRecordId: Option.none(),
              },
            ]),
          ]),
          notes: [],
          asOfTimes: [],
          answeredDecodeDiagnosticQuestions: [],
        }),
    })

    const decoded = await Effect.runPromise(decodeResult([pickedFile(0, 'a.bin', [1])], null))

    const answers = new Map(
      decoded.fileSets
        .flatMap(({ answeredDecodeDiagnosticQuestions }) => answeredDecodeDiagnosticQuestions)
        .map(({ id, answer }) => [id, [...answer]])
    )
    expect(answers.get('content/clinical-records-naming-a-patient')).toEqual([['yes', 1]])
    expect(answers.get('content/references-to-absent-records')).toEqual([
      ['Observation.subject', 1],
    ])
  })

  it('keeps a set that rejects apart, every file of it, leaving its neighbours decoded', async () => {
    const decoded = await Effect.runPromise(
      decode([pickedFile(0, 'a-1.bin', [1]), pickedFile(1, 'b-1.bin', [])], null)
    )
    expect(
      decoded.fileSets.map((fileSet) => fileSet.pickedFiles.map((one) => one.pickedFile.id))
    ).toEqual([['0:a-1.bin']])
    expect({
      unreadableFiles: decoded.unreadableFiles,
      unreadableFileSets: decoded.unreadableFileSets.map(({ pickedFiles }) =>
        pickedFiles.map(({ id }) => id)
      ),
    }).toEqual({ unreadableFiles: [], unreadableFileSets: [['1:b-1.bin']] })
  })

  it('keeps each picked file beside what its decode says it identifies itself as', async () => {
    const identifier = Schema.decodeSync(IdentifierAndReference.IdentifierSchema)({
      system: 'urn:ietf:rfc:3986',
      value: 'urn:oid:1.2.3',
    })
    const files = [pickedFile(0, 'a-1.bin', [1]), pickedFile(1, 'a-2.bin', [2])]
    const [first, second] = files
    const identifying = DecodeFunction.make({
      format: 'test',
      groupBy: () => Either.right('a'),
      decodeFileSet: (pickedFiles) =>
        Effect.succeed({
          pickedFiles: Arr.map(pickedFiles, (file, index) => ({
            pickedFile: file,
            identifiedAs: index === 0 ? Option.some(identifier) : Option.none(),
          })),
          sectionedList: SectionedList.empty(),
          notes: [],
          asOfTimes: [],
          answeredDecodeDiagnosticQuestions: [],
        }),
    })
    const decoded = await Effect.runPromise(identifying(files, null))
    expect(decoded.fileSets.map((fileSet) => fileSet.pickedFiles)).toEqual([
      [
        { pickedFile: first, identifiedAs: Option.some(identifier) },
        { pickedFile: second, identifiedAs: Option.none() },
      ],
    ])
  })
})
