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
// SKETCH (source files).
// The decode stores the PDF once for each Patient it decodes to, the whole
// file each time, a decoded record whose resource is:
//
//   DocumentReference
//     type               the LifeLabs coding (LIFELABS_SYSTEM, LIFELABS_PDF_SOURCE_FILE_CODE)
//     category           `SourceFile.category`
//     identifier         the content hash with that Patient's key, in a LifeLabs
//                        system (its key), then `SourceFile.contentHashIdentifierOf`
//     subject            that Patient
//     context.related    each DiagnosticReport of that patient
//     context.encounter  each collection of that patient (#2224)
//     author             the ordering Practitioner each of those reports prints
//     custodian          the LifeLabs Organization (#2224)
//     date               the latest "Reported on" among them
//     description        "LifeLabs report: results.pdf", and ", for TYRA BANKS"
//                        when the PDF names several people
//     content            `SourceFile.contentOf(pickedFile, 'application/pdf')`
//
// A PDF states no id of its own, and one PDF is several source files, so
// the hash alone cannot key one: each is keyed by the hash and its patient.
// Importing the PDF again then updates the same documents, and its records
// can name their source file before it has an id.
//
// `meta`: each report, result and collection names its own patient's source
// file (`MetaSource.stamp`), written here. `sourceFileFormat` goes, and the
// importer states `format`, `display`, `detect`, `defaultSettings`, `decode`.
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
