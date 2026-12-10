import { type BatchCopies, FileSetOrigin } from '@wildflowerhealthio/importer-core/domain'
import type { FormatKind } from '@wildflowerhealthio/importer-core/formats'
import { FileSetNote, type PickedFile } from '@wildflowerhealthio/importer-fundamentals'
import { describe, expect, it } from 'vite-plus/test'

import { actionRequiredNotesOf } from './action-required-notes.ts'

/** A picked file of `fileName` at batch position `position`. */
const pickedFile = (position: number, fileName: string): PickedFile.Type => ({
  id: `${position}:${fileName}`,
  fileName,
  bytes: new Uint8Array(),
})

const p1 = FileSetOrigin.fromPickedFiles('dicom', [pickedFile(0, 'P1.dcm')])
const p2 = FileSetOrigin.fromPickedFiles('dicom', [pickedFile(1, 'P2.dcm')])
const p3 = FileSetOrigin.fromPickedFiles('dicom', [pickedFile(2, 'P3.dcm')])
const capture = FileSetOrigin.fromPickedFiles('har', [pickedFile(3, 'a.har')])

/** A batch of each format's file sets' notes, in order, and nothing else. */
const batchOf = (
  formats: readonly {
    readonly format: FormatKind
    readonly notes: readonly {
      readonly origin: FileSetOrigin.Type
      readonly notes: readonly [FileSetNote.Type, ...FileSetNote.Type[]]
    }[]
  }[]
): BatchCopies => ({
  formats: formats.map(({ format, notes }) => ({
    format,
    files: [],
    copies: [],
    notes,
    unreadableFiles: [],
  })),
  unrecognizedFiles: [],
})

const shared = (): FileSetNote.Type => FileSetNote.actionRequired('Import only one of them.')
const other = (): FileSetNote.Type => FileSetNote.actionRequired('Something else to act on.')

describe('actionRequiredNotesOf', () => {
  it('gives two sets carrying an equal note one note naming both, in their order', () => {
    expect(
      actionRequiredNotesOf(
        batchOf([
          {
            format: 'dicom',
            notes: [
              { origin: p1, notes: [FileSetNote.routine('a.dcm: series 1.'), shared()] },
              { origin: p2, notes: [shared()] },
            ],
          },
        ])
      )
    ).toEqual([
      {
        note: shared(),
        fileSets: [
          { format: 'dicom', origin: p1 },
          { format: 'dicom', origin: p2 },
        ],
      },
    ])
  })

  it('gives different notes a note each, in the order each is first met, and leaves out every other job', () => {
    expect(
      actionRequiredNotesOf(
        batchOf([
          {
            format: 'har',
            notes: [{ origin: capture, notes: [FileSetNote.attentionNeeded('Could not parse.')] }],
          },
          {
            format: 'dicom',
            notes: [
              { origin: p1, notes: [other()] },
              { origin: p2, notes: [shared()] },
              { origin: p3, notes: [other()] },
            ],
          },
        ])
      )
    ).toEqual([
      {
        note: other(),
        fileSets: [
          { format: 'dicom', origin: p1 },
          { format: 'dicom', origin: p3 },
        ],
      },
      { note: shared(), fileSets: [{ format: 'dicom', origin: p2 }] },
    ])
  })
})
