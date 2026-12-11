import type { PickedFile } from '@wildflowerhealthio/importer-fundamentals'
import { type Array as Arr, ParseResult, Schema } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import { formatRegistry } from '../../formats/index.ts'
import * as FileSet from './file-set.ts'

/** Covers a file set's id, its key prefix, and the id each constructor gives it. */

/** A picked file of `fileName` at batch position `position`. */
const pickedFile = (position: number, fileName: string): PickedFile.Type => ({
  id: `${position}:${fileName}`,
  fileName,
  bytes: new Uint8Array(),
})

const FIRST_STUDY_FILE = pickedFile(0, 'scan-1.dcm')
const SECOND_STUDY_FILE = pickedFile(1, 'scan-2.dcm')

describe('FileSet.idOf', () => {
  it('should start with its format, and be one id only for the same format and picked files, in order', () => {
    // Arrange / Act
    const study = FileSet.idOf('dicom', [FIRST_STUDY_FILE, SECOND_STUDY_FILE])
    const ids = {
      study,
      sameStudy: FileSet.idOf('dicom', [FIRST_STUDY_FILE, SECOND_STUDY_FILE]),
      otherFormat: FileSet.idOf('har', [FIRST_STUDY_FILE, SECOND_STUDY_FILE]),
      swapped: FileSet.idOf('dicom', [SECOND_STUDY_FILE, FIRST_STUDY_FILE]),
      firstFileAlone: FileSet.idOf('dicom', [FIRST_STUDY_FILE]),
    }

    // Assert
    expect({
      startsWithFormat: study.startsWith('dicom/'),
      same: [ids.sameStudy, ids.otherFormat, ids.swapped, ids.firstFileAlone].map(
        (id) => id === study
      ),
    }).toEqual({ startsWithFormat: true, same: [true, false, false, false] })
  })
})

describe('FileSet.keyPrefixOf', () => {
  it('should prefix every importer-assigned key of the set by its first picked file', () => {
    // Arrange / Act
    const prefix = FileSet.keyPrefixOf([FIRST_STUDY_FILE, SECOND_STUDY_FILE])

    // Assert
    expect(prefix).toBe('0:scan-1.dcm/')
  })
})

describe('FileSet.read and FileSet.unreadable', () => {
  it('should give a file set read and the same file set unreadable one id, its format’s and picked files’', () => {
    // Arrange
    const pickedFiles: Arr.NonEmptyReadonlyArray<PickedFile.Type> = [
      FIRST_STUDY_FILE,
      SECOND_STUDY_FILE,
    ]
    const settings = formatRegistry.dicom.defaultSettings

    // Act
    const read = FileSet.read({ format: 'dicom', pickedFiles, settings, records: [], notes: [] })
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
      FileSet.idOf('dicom', pickedFiles),
      FileSet.idOf('dicom', pickedFiles),
    ])
  })
})
