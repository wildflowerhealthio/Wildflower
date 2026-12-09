import { FileSetOrigin } from '@wildflowerhealthio/importer-core/domain'
import type { PickedFile } from '@wildflowerhealthio/importer-fundamentals'
import { describe, expect, it } from 'vite-plus/test'

import { formatRegistry } from '../registry.ts'
import { fileSetTitleOf } from './file-set-title.ts'

/** A picked file named `fileName`. */
const pickedFile = (fileName: string): PickedFile.Type => ({
  id: `0:${fileName}`,
  fileName,
  bytes: new Uint8Array(),
})

describe('fileSetTitleOf', () => {
  it('titles a file set by its format over its files’ names, in pick order', () => {
    const origin = FileSetOrigin.fromPickedFiles('dicom', [
      pickedFile('I1.dcm'),
      pickedFile('I2.dcm'),
    ])

    expect(fileSetTitleOf(origin)).toEqual({
      formatTitle: formatRegistry.dicom.display.title,
      fileNames: 'I1.dcm, I2.dcm',
    })
  })

  it('crashes on a file set no registered format read', () => {
    const origin = FileSetOrigin.fromPickedFiles('test', [pickedFile('a.txt')])

    expect(() => fileSetTitleOf(origin)).toThrow(/registered format/)
  })
})
