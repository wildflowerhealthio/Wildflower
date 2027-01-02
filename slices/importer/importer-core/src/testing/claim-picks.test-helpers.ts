import { withForbiddenId } from '@wildflowerhealthio/fhir-r4/data-types'
import { Patient, type FhirResourceWithoutId } from '@wildflowerhealthio/fhir-r4/resources'
import {
  DecodedFileSet,
  DecodeFunction,
  FileSetNote,
  PickedFile,
  Section,
  SectionedList,
} from '@wildflowerhealthio/importer-fundamentals'
import { Effect, FastCheck as fc, Option, ParseResult, Schema } from 'effect'

import type { FormatKind } from '../formats/index.ts'
import type { ReadRegistry } from '../planning/read-files/claim-picks.ts'
import { fakeRegistryOf } from './read-picked-files.test-helpers.ts'

/**
 * Picks for the properties of claiming and reading a batch, and a fake
 * registry whose formats claim files by name prefix and decode by a
 * settings-driven rule: enough to pin the claiming, the deterministic ids,
 * and a file set read again without any real format.
 */

/** A pick claimed by the fake format named in its file name (`har-…`, `pdf-…`, `dcm-…`), or by none. */
const pickArbitrary: fc.Arbitrary<PickedFile.NamedBytes> = fc
  .tuple(
    fc.constantFrom('har', 'pdf', 'dcm', 'txt'),
    fc.stringMatching(/^[a-z0-9]{1,6}$/u),
    fc.uint8Array({ minLength: 1, maxLength: 4 })
  )
  .map(([prefix, stem, bytes]) => ({
    fileName: `${prefix}-${stem}`,
    bytes,
    lastModified: Option.none(),
  }))

/** Whether two picks hold the same bytes, so are the same file. */
const sameBytes = (one: PickedFile.NamedBytes, other: PickedFile.NamedBytes): boolean =>
  one.bytes.length === other.bytes.length &&
  one.bytes.every((byte, index) => byte === other.bytes[index])

/**
 * A batch of picks with unique file names and unique bytes: a test can name
 * one by its name alone, and no pick is the same file as another.
 */
const batchArbitrary = (maxLength: number): fc.Arbitrary<PickedFile.NamedBytes[]> =>
  fc.uniqueArray(pickArbitrary, {
    maxLength,
    comparator: (one, other) => one.fileName === other.fileName || sameBytes(one, other),
  })

/** The picks with the ids `claimPicks` stamps them with — its own derivation, restated — each hashed. */
const withIds = (
  picks: readonly PickedFile.NamedBytes[]
): Promise<readonly PickedFile.WithContentHash[]> =>
  Effect.runPromise(
    Effect.forEach(picks, (pick, index) =>
      PickedFile.precomputeContentHash({ ...pick, id: `${index}:${pick.fileName}` })
    )
  )

/** The format `fileName`'s prefix names, or none. */
const kindOf = (fileName: string): FormatKind | undefined => {
  if (fileName.startsWith('har-')) return 'har'
  if (fileName.startsWith('pdf-')) return 'lifelabs-pdf'
  if (fileName.startsWith('dcm-')) return 'dicom'
  return undefined
}

/** A Patient its source calls `id`, detached as a decoder hands it over: keyed by that id. */
const fakeResource = (id: string): FhirResourceWithoutId =>
  Schema.decodeUnknownSync(withForbiddenId(Patient.Schema))({
    resourceType: 'Patient',
    identifier: [{ system: 'https://example.test/fhir/Patient', value: id }],
  })

/** A fake decode: one record per file, noting the settings. A file whose first byte is 0 is unreadable. */
const fakeDecode = <K extends FormatKind>(kind: K): DecodeFunction.Type<unknown, K> =>
  DecodeFunction.make({
    format: kind,
    decodeFileSet: ([file], settings) =>
      file.bytes[0] === 0
        ? Effect.fail(
            new ParseResult.ParseError({
              issue: new ParseResult.Type(Schema.Unknown.ast, file.fileName, 'zero'),
            })
          )
        : Effect.succeed({
            pickedFiles: [DecodedFileSet.unidentified(file)],
            sectionedList: SectionedList.make([
              Section.make('records', [
                {
                  fileSetScopedKey: `r:${file.fileName}`,
                  resource: fakeResource(`${kind}-${file.fileName}`),
                  sourceUrl: Option.none(),
                  sourceRecordId: Option.none(),
                },
              ]),
            ]),
            notes: [FileSetNote.routine(`${kind}:${JSON.stringify(settings)}`)],
            asOfTimes: [],
            answeredDecodeDiagnosticQuestions: [],
          }),
  })

/** The fake registry: each format claims the picks its prefix names, and decodes them with {@link fakeDecode}. */
const fakeRegistry: ReadRegistry<never> = fakeRegistryOf({
  har: {
    detect: (_b: Uint8Array, name: string) => kindOf(name) === 'har',
    decode: fakeDecode('har'),
  },
  'lifelabs-pdf': {
    detect: (_b: Uint8Array, name: string) => kindOf(name) === 'lifelabs-pdf',
    decode: fakeDecode('lifelabs-pdf'),
  },
  dicom: {
    detect: (_b: Uint8Array, name: string) => kindOf(name) === 'dicom',
    decode: fakeDecode('dicom'),
  },
})

export { batchArbitrary, fakeRegistry, kindOf, pickArbitrary, sameBytes, withIds }
