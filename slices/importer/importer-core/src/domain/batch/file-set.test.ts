import { PickedFile, FileSetId } from '@wildflowerhealthio/importer-fundamentals'
import { type Array as Arr, Effect, Option, ParseResult, Schema } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import { formatRegistry } from '../../formats/index.ts'
import * as FileSet from './file-set.ts'

/** Covers a file set's id, its key prefix, and the id each constructor gives it. */

/** A picked file of `fileName` at batch position `position`, hashed. */
const pickedFile = (position: number, fileName: string): Promise<PickedFile.WithContentHash> =>
  Effect.runPromise(
    PickedFile.precomputeContentHash({
      id: `${position}:${fileName}`,
      fileName,
      bytes: new Uint8Array(),
      lastModified: Option.none(),
    })
  )

const FIRST_STUDY_FILE = await pickedFile(0, 'scan-1.dcm')
const SECOND_STUDY_FILE = await pickedFile(1, 'scan-2.dcm')

describe('FileSet.keyPrefixOf', () => {
  it('should prefix every batch-scoped key of the set by its first picked file', () => {
    // Arrange / Act
    const prefix = FileSet.keyPrefixOf([FIRST_STUDY_FILE, SECOND_STUDY_FILE])

    // Assert
    expect(prefix).toBe('0:scan-1.dcm/')
  })
})

describe('FileSet.read and FileSet.unreadable', () => {
  it('should give a file set read and the same file set unreadable one id, its format’s and picked files’', () => {
    // Arrange
    const pickedFiles: Arr.NonEmptyReadonlyArray<PickedFile.WithContentHash> = [
      FIRST_STUDY_FILE,
      SECOND_STUDY_FILE,
    ]
    const settings = formatRegistry.dicom.defaultSettings

    // Act
    const read = FileSet.read({
      format: 'dicom',
      pickedFiles,
      settings,
      records: [],
      notes: [],
      answeredDecodeDiagnosticQuestions: [],
    })
    const unreadable = FileSet.unreadable({
      format: 'dicom',
      pickedFiles,
      settings,
      error: new ParseResult.ParseError({
        issue: new ParseResult.Type(Schema.Unknown.ast, 'scan-1.dcm', 'rejected'),
      }),
    })

    // Assert
    expect([read.id, unreadable.id]).toEqual([
      FileSetId.make('dicom', pickedFiles),
      FileSetId.make('dicom', pickedFiles),
    ])
  })
})
