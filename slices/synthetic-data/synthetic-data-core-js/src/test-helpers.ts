// oxlint-disable import/max-dependencies -- every source's generator, through its importer and the import plan
import { IdentifierAndReference } from '@wildflowerhealthio/fhir-r4/data-types'
import { type FhirResource, hasId } from '@wildflowerhealthio/fhir-r4/resources'
import { harImporter } from '@wildflowerhealthio/har-importer-core'
import { fileSetRecordsOf } from '@wildflowerhealthio/importer-core/domain'
import {
  everyoneSeparate,
  importFileSetRecordsWithSuggestions,
} from '@wildflowerhealthio/importer-core/import-with-suggestions'
import {
  fileSetsOf,
  FindCandidates,
  FindExternalReferenceTargets,
} from '@wildflowerhealthio/importer-core/planning'
import { PickedFile, sha256Base64 } from '@wildflowerhealthio/importer-fundamentals'
import type { DateTime } from 'effect'
import { Array as Arr, Effect, Either, FastCheck as fc, Option, pipe } from 'effect'

import { DicomImage } from '@wildflowerhealthio/synthetic-data-dicom'
import { deidentifiedFileArbitrary } from '@wildflowerhealthio/synthetic-data-dicom/test-helpers'
import type { Story } from '@wildflowerhealthio/synthetic-data-fundamentals/story'
import {
  asOfArbitrary,
  storyCaseArbitrary,
} from '@wildflowerhealthio/synthetic-data-fundamentals/test-helpers'
import { type RexallAccount, RexallHar } from '@wildflowerhealthio/synthetic-data-rexall-be-well'
import { rexallAccountArbitrary } from '@wildflowerhealthio/synthetic-data-rexall-be-well/test-helpers'
import {
  type ShoppersAccount,
  ShoppersHar,
} from '@wildflowerhealthio/synthetic-data-shoppers-drugmart'
import { shoppersCaseArbitrary } from '@wildflowerhealthio/synthetic-data-shoppers-drugmart/test-helpers'

import type * as SnapshotFile from './snapshot-file.ts'
import * as Reader from './snapshot-reader.ts'

/**
 * Generated records run through the real importers, whole — the source-file
 * `DocumentReference` included — as a snapshot lays them out, and a
 * snapshot's files served to a reader from memory.
 */

/**
 * Every resource the one transaction writes when `bytes`, picked as
 * `fileName`, is read through the HAR importer and imported with every
 * suggestion taken onto a server that holds nothing (`fileSetsOf`, then
 * `importFileSetRecordsWithSuggestions` with `FindCandidates.nothingFound`),
 * each person kept separate: two people of a generated account can share a name.
 */
const importHar = (bytes: Uint8Array, fileName: string): Promise<readonly FhirResource[]> =>
  Effect.runPromise(
    PickedFile.precomputeContentHash({
      id: `0:${fileName}`,
      fileName,
      bytes,
      lastModified: Option.none(),
    }).pipe(
      Effect.flatMap((pickedFile) => harImporter.decode([pickedFile], null)),
      Effect.flatMap((decoded) => fileSetsOf(harImporter, null, decoded)),
      Effect.flatMap((fileSets) =>
        importFileSetRecordsWithSuggestions(
          fileSetRecordsOf({ fileSets }),
          FindCandidates.nothingFound,
          FindExternalReferenceTargets.nothingFound,
          everyoneSeparate
        )
      )
    )
  ).then(({ resources }) => resources)

/** A generated person's Rexall records, and a chest image re-identified as them. */
interface RexallPersonCase {
  readonly asOf: DateTime.Utc
  readonly story: Story.Story
  readonly account: RexallAccount
  readonly deidentifiedImage: Uint8Array
  readonly studyDay: number
}

const rexallPersonCaseArbitrary: fc.Arbitrary<RexallPersonCase> = fc.record({
  asOf: asOfArbitrary,
  story: storyCaseArbitrary('person-1').map((storyCase) => storyCase.story),
  account: rexallAccountArbitrary,
  deidentifiedImage: deidentifiedFileArbitrary,
  studyDay: fc.integer({ min: -730, max: 0 }),
})

/** What a {@link RexallPersonCase} imports to, and the files the imports read. */
interface ImportedPerson {
  readonly resources: readonly FhirResource[]
  readonly har: Uint8Array
  readonly image: Uint8Array
}

const HAR_FILE_NAME = 'rexall.har'

const IMAGE_FILE_NAME = 'chest-x-ray.dcm'

/**
 * The person's Rexall HAR through the HAR importer, then the image,
 * re-identified as them, through the DICOM importer onto the Patient the HAR's
 * import made.
 */
const importRexallPerson = async (personCase: RexallPersonCase): Promise<ImportedPerson> => {
  const { asOf, story, account } = personCase
  const har = new TextEncoder().encode(
    await Effect.runPromise(RexallHar.render(asOf, story, account))
  )
  const image = Either.getOrThrow(
    DicomImage.reidentify(asOf, personCase.deidentifiedImage, {
      person: story.person,
      patientId: 'MRN1',
      studyDay: personCase.studyDay,
      accessionNumber: undefined,
      imageKey: 'chest-x-ray',
    })
  )
  const pharmacyResources = await importHar(har, HAR_FILE_NAME)
  const patient = pipe(
    pharmacyResources,
    Arr.filter(hasId),
    Arr.findFirst((resource) => resource.resourceType === 'Patient'),
    Option.getOrThrow
  )
  const imaging = await Effect.runPromise(
    DicomImage.importWithSubject(
      image,
      IMAGE_FILE_NAME,
      IdentifierAndReference.referenceTo(patient)
    )
  )
  return { resources: [...pharmacyResources, ...imaging], har, image }
}

/** A generated Shoppers family account. */
interface ShoppersFamilyCase {
  readonly asOf: DateTime.Utc
  readonly account: ShoppersAccount
}

const shoppersFamilyCaseArbitrary: fc.Arbitrary<ShoppersFamilyCase> = fc.record({
  asOf: asOfArbitrary,
  account: shoppersCaseArbitrary.map((shoppersCase) => shoppersCase.account),
})

/** The family's Shoppers HAR, and everything the HAR importer makes of it. */
const importShoppersFamily = async (
  familyCase: ShoppersFamilyCase,
  fileName: string
): Promise<{ readonly har: Uint8Array; readonly resources: readonly FhirResource[] }> => {
  const har = new TextEncoder().encode(
    await Effect.runPromise(ShoppersHar.render(familyCase.asOf, familyCase.account))
  )
  return { har, resources: await importHar(har, fileName) }
}

/** FHIR's `Attachment.hash` as the importers write it: base64 SHA-256. */
const hashOf = (bytes: Uint8Array): Promise<string> => Effect.runPromise(sha256Base64(bytes))

/**
 * A snapshot's files as the `Snapshot.Reader.FileFetcher` a reader fetches them
 * through: a path among `files` serves its text or bytes, and any other path
 * fails as an `UnreadableFile`, as a missing file on a static host does.
 */
const fetcherOf = (files: readonly SnapshotFile.Any[]): Reader.FileFetcher => {
  const byPath = new Map(files.map((file) => [file.path, file]))
  const fileAt = (path: string): Effect.Effect<SnapshotFile.Any, Reader.UnreadableFile> => {
    const file = byPath.get(path)
    return file === undefined
      ? Effect.fail(new Reader.UnreadableFile({ path, reason: 'Not found.' }))
      : Effect.succeed(file)
  }
  return {
    text: (path) =>
      fileAt(path).pipe(
        Effect.map((file) =>
          file._tag === 'Text' ? file.text : new TextDecoder().decode(file.bytes)
        )
      ),
    bytes: (path) =>
      fileAt(path).pipe(
        Effect.map((file) =>
          file._tag === 'Bytes' ? file.bytes : new TextEncoder().encode(file.text)
        )
      ),
  }
}

export {
  fetcherOf,
  HAR_FILE_NAME,
  hashOf,
  IMAGE_FILE_NAME,
  importRexallPerson,
  importShoppersFamily,
  rexallPersonCaseArbitrary,
  shoppersFamilyCaseArbitrary,
}
export type { ImportedPerson, RexallPersonCase, ShoppersFamilyCase }
export { extractorReadingPrintedText } from './import-golden/generated-picks.ts'
export { GOLDEN_CASES, type GoldenCase } from './import-golden/golden-cases.ts'
