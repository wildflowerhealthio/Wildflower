import {
  DecodedFileSet,
  DecodeFunction,
  type FileImporter,
} from '@wildflowerhealthio/importer-fundamentals'
import type { PositionedTextExtractor } from '@wildflowerhealthio/positioned-text'
import { Array as Arr, Effect } from 'effect'

import { decodeLifeLabsPdf } from './decode.ts'
import { detectLifeLabsPdf } from './detect.ts'
import { defaultLifeLabsPdfSettings, type LifeLabsPdfSettings } from './settings.ts'
import { LIFELABS_PDF_SOURCE_FILE_CODE, LIFELABS_SYSTEM } from './source-system.ts'

const format = 'lifelabs-pdf'

const display = {
  title: 'LifeLabs report',
  pluralTitle: 'LifeLabs reports',
  description: 'Import lab results from a LifeLabs report PDF.',
}
// SKETCH (source files). The decode stores the PDF once for each Patient it
// decodes to, the whole file each time:
//
//   SourceFile.of(pickedFile, sourceFileFormat, {
//     storedFor: <None when the PDF names one patient; else that Patient's
//                 file-set-scoped key>,
//     fields: {
//       subject: <that Patient>,
//       context: { related: [<each DiagnosticReport of that patient>] },
//       author: [<the ordering Practitioner each report prints>],
//       date: <the latest "Reported on" among that patient's reports>,
//       description: "LifeLabs report: results.pdf" (", for TYRA BANKS" when
//                    the PDF names several people),
//     },
//   })
//
// Each report and result is `SourceFile.readFrom` its own patient's source
// file. A PDF that names one patient keeps the id its source file has today.
const sourceFileFormat = {
  coding: { system: LIFELABS_SYSTEM, code: LIFELABS_PDF_SOURCE_FILE_CODE },
  contentType: 'application/pdf',
  descriptionPrefix: `${display.title}: `,
}

/**
 * The LifeLabs PDF importer: one report PDF per pick.
 *
 * @remarks
 * No `groupBy` — a report stands alone — and no `source file`: the stored PDF is
 * the format's own artifact, kept out of `Patient/$everything`. Its decode
 * requires a {@link PositionedTextExtractor} to read the PDF's text.
 */
const lifeLabsPdfImporter: FileImporter.Type<
  LifeLabsPdfSettings,
  typeof format,
  PositionedTextExtractor
> = {
  format,
  display,
  detect: detectLifeLabsPdf,
  defaultSettings: defaultLifeLabsPdfSettings,
  sourceFileFormat,
  decode: DecodeFunction.make({
    format,
    decodeFileSet: (pickedFiles, settings) =>
      Effect.map(decodeLifeLabsPdf(pickedFiles[0], settings), (decoded) => ({
        pickedFiles: Arr.map(pickedFiles, DecodedFileSet.unidentified),
        ...decoded,
      })),
  }),
}

export { lifeLabsPdfImporter }
