import { Option } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import * as FileSetId from './file-set-id.ts'
import type * as PickedFile from './picked-file.ts'

/** A picked file of `fileName` at batch position `position`. */
const pickedFile = (position: number, fileName: string): PickedFile.Type => ({
  id: `${position}:${fileName}`,
  fileName,
  bytes: new Uint8Array(),
  lastModified: Option.none(),
})

const FIRST_STUDY_FILE = pickedFile(0, 'scan-1.dcm')
const SECOND_STUDY_FILE = pickedFile(1, 'scan-2.dcm')

describe('FileSetId.make', () => {
  it('should start with its format, and be one id only for the same format and picked files, in order', () => {
    // Arrange / Act
    const study = FileSetId.make('dicom', [FIRST_STUDY_FILE, SECOND_STUDY_FILE])
    const ids = {
      study,
      sameStudy: FileSetId.make('dicom', [FIRST_STUDY_FILE, SECOND_STUDY_FILE]),
      otherFormat: FileSetId.make('har', [FIRST_STUDY_FILE, SECOND_STUDY_FILE]),
      swapped: FileSetId.make('dicom', [SECOND_STUDY_FILE, FIRST_STUDY_FILE]),
      firstFileAlone: FileSetId.make('dicom', [FIRST_STUDY_FILE]),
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
