import { describe, expect, it } from 'vite-plus/test'

import { formatRegistry } from '../registry.ts'
import { fileSetTitleOf } from './file-set-title.ts'
import { emptyPickedFile } from './plan.test-helpers.ts'

describe('fileSetTitleOf', () => {
  it('titles a file set by its format over its files’ names, in pick order', () => {
    expect(
      fileSetTitleOf({
        format: 'dicom',
        pickedFiles: [emptyPickedFile(0, 'I1.dcm'), emptyPickedFile(1, 'I2.dcm')],
      })
    ).toEqual({
      formatTitle: formatRegistry.dicom.display.title,
      fileNames: 'I1.dcm, I2.dcm',
    })
  })
})
