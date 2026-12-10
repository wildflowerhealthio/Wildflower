import type { FileSet } from '@wildflowerhealthio/importer-core/domain'
import { FileSetNote, type PickedFile } from '@wildflowerhealthio/importer-fundamentals'
import { describe, expect, it } from 'vite-plus/test'

import { actionRequiredNotesOf } from './action-required-notes.ts'
import { readUnderDefaultSettings } from './plan.test-helpers.ts'

/** A picked file of `fileName` at batch position `position`. */
const pickedFile = (position: number, fileName: string): PickedFile.Type => ({
  id: `${position}:${fileName}`,
  fileName,
  bytes: new Uint8Array(),
})

/** The DICOM file set of the one file `fileName`, picked `position`th, read with no record and noting `notes`. */
const dicomNoting = (
  position: number,
  fileName: string,
  notes: readonly FileSetNote.Type[]
): FileSet.Of<'dicom'> =>
  readUnderDefaultSettings(
    { format: 'dicom', pickedFiles: [pickedFile(position, fileName)] },
    [],
    notes
  )

const shared = (): FileSetNote.Type => FileSetNote.actionRequired('Import only one of them.')
const other = (): FileSetNote.Type => FileSetNote.actionRequired('Something else to act on.')

describe('actionRequiredNotesOf', () => {
  it('gives two sets carrying an equal note one note naming both, in their order', () => {
    const p1 = dicomNoting(0, 'P1.dcm', [FileSetNote.routine('a.dcm: series 1.'), shared()])
    const p2 = dicomNoting(1, 'P2.dcm', [shared()])

    expect(actionRequiredNotesOf({ fileSets: [p1, p2] })).toEqual([
      {
        note: shared(),
        fileSets: [p1, p2],
      },
    ])
  })

  it('gives different notes a note each, in the order each is first met, and leaves out every other job', () => {
    const capture = readUnderDefaultSettings(
      { format: 'har', pickedFiles: [pickedFile(3, 'a.har')] },
      [],
      [FileSetNote.attentionNeeded('Could not parse.')]
    )
    const p1 = dicomNoting(0, 'P1.dcm', [other()])
    const p2 = dicomNoting(1, 'P2.dcm', [shared()])
    const p3 = dicomNoting(2, 'P3.dcm', [other()])

    expect(actionRequiredNotesOf({ fileSets: [capture, p1, p2, p3] })).toEqual([
      {
        note: other(),
        fileSets: [p1, p3],
      },
      { note: shared(), fileSets: [p2] },
    ])
  })
})
