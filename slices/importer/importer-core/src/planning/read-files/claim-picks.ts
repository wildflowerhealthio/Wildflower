import {
  type FileImporter,
  FormatDetector,
  type PickedFile,
  sha256Base64,
} from '@wildflowerhealthio/importer-fundamentals'
import { Array as Arr, Effect, Option } from 'effect'

import type { DuplicateFile } from '../../domain/index.ts'
import { type FormatKind, formatKinds, type FormatSettings } from '../../formats/index.ts'

/**
 * The first step of the read half of an import, over the registry: set
 * aside every pick that is the same file as an earlier one, and split the
 * rest of a picked batch by the format that claims each file.
 * `readPickedFiles` is built from it, with `fileSetsOf`. No writes, and no
 * services.
 *
 * @packageDocumentation
 */

/**
 * The registry surface the read half needs: each format's `format` and
 * `detect` (to identify a pick), `defaultSettings` and `decode` (to read
 * it), its source-file constants and hooks (to import it), and the notes it
 * makes across file sets (`notesOf`). Not the whole `BoundFormat`, so a test
 * can stand up a fake registry with just these fields.
 *
 * @typeParam R - What the registry's decodes require, together: the real
 *   registry's is `DecodeRequirements`, a fake's that reads its bytes itself
 *   `never`. Left out, any registry fits, for the steps that only `detect`.
 */
type ReadRegistry<out R = unknown> = {
  readonly [K in FormatKind]: Pick<
    FileImporter.Type<FormatSettings[K], K, R>,
    | 'format'
    | 'detect'
    | 'defaultSettings'
    | 'decode'
    | 'sourceFileFormat'
    | 'linkSourceFile'
    | 'linkToSourceFiles'
    | 'notesAcrossFileSets'
  >
}

/** The picks each format claimed, in pick order, keyed by format: a format that claimed none has no key. */
type ClaimedByFormat = { readonly [K in FormatKind]?: readonly PickedFile.Type[] }

/** A picked batch split by the format that claimed each file, its duplicates set aside. */
interface ClaimedPicks {
  /** The picks each registered format claimed, in pick order, keyed by format. */
  readonly claimed: ClaimedByFormat
  /** The picks no registered format claimed, in pick order. */
  readonly unrecognized: readonly PickedFile.Type[]
  /** The picks that are the same file as an earlier pick, in pick order: no format is handed them. */
  readonly duplicates: readonly DuplicateFile[]
}

/**
 * The format that claims a pick, by the first registered `detect` that
 * returns true, or `undefined` when none does.
 *
 * @remarks
 * The picker gates on `detect` too, but the read half re-identifies — the
 * picker is one source of picks (a server pick arrives pre-typed by the
 * format whose `isSourceFile` claimed it), and the identification is the
 * fact this module must not assume.
 */
const identifyPick = (
  registry: ReadRegistry,
  pick: PickedFile.NamedBytes
): FormatKind | undefined => FormatDetector.claiming(Object.values(registry), pick)?.format

/** `pick` with the base64 SHA-256 of its bytes, the digest its source file's `Attachment.hash` carries. */
const withContentHash = (
  pick: PickedFile.Type
): Effect.Effect<{ readonly pick: PickedFile.Type; readonly contentHash: string }> =>
  Effect.map(Effect.orDie(sha256Base64(new Uint8Array(pick.bytes))), (contentHash) => ({
    pick,
    contentHash,
  }))

/**
 * Split a picked batch by the format that claims each file, giving every pick
 * the id it is known by from here on, and set aside each pick that is the
 * same file as an earlier one.
 *
 * @param registry - The registered formats' `detect`s
 * @param picks - The batch, in pick order
 * @returns The picks each format claimed (pick order kept within each), the
 *   unclaimed picks, and the duplicates
 *
 * @remarks
 * **The one place a pick's id is minted.** It is the pick's position in the
 * whole batch and its file name, so two picks of the same name (two
 * `report.pdf`s out of two folders) stay distinct, and a settings re-decode —
 * which hands the same files back — yields the same ids, so every importer-assigned key
 * and unreadable row derived from one survives.
 *
 * Two picks are the same file when their bytes are, whatever their names
 * or where they were picked from. The first is read; each later one is a
 * {@link DuplicateFile} of it, handed to no format: two copies of one file
 * would be two file sets whose records share their provisional ids. A
 * runtime that cannot digest is a defect: it could mint no source file
 * either.
 */
const claimPicks = (
  registry: ReadRegistry,
  picks: readonly PickedFile.NamedBytes[]
): Effect.Effect<ClaimedPicks> =>
  Effect.map(
    Effect.forEach(
      picks.map((pick, index): PickedFile.Type => ({ ...pick, id: `${index}:${pick.fileName}` })),
      withContentHash,
      { concurrency: 'unbounded' }
    ),
    (hashedPicks) => {
      const claimed: { [K in FormatKind]?: PickedFile.Type[] } = {}
      const unrecognized: PickedFile.Type[] = []
      const duplicates: DuplicateFile[] = []
      const firstPickByContentHash = new Map<string, PickedFile.Type>()
      hashedPicks.forEach(({ pick, contentHash }) => {
        const firstPick = firstPickByContentHash.get(contentHash)
        if (firstPick !== undefined) {
          duplicates.push({ pickedFile: pick, sameFileAs: firstPick })
          return
        }
        firstPickByContentHash.set(contentHash, pick)
        const kind = identifyPick(registry, pick)
        if (kind === undefined) {
          unrecognized.push(pick)
          return
        }
        const claimedByKind = claimed[kind]
        if (claimedByKind === undefined) claimed[kind] = [pick]
        else claimedByKind.push(pick)
      })
      return { claimed, unrecognized, duplicates }
    }
  )

/** Each format that claimed a pick, with its picks, in registry order. */
const claimedEntries = (
  claimed: ClaimedByFormat
): readonly (readonly [FormatKind, readonly PickedFile.Type[]])[] =>
  Arr.filterMap(formatKinds, (kind) =>
    Option.map(Option.fromNullable(claimed[kind]), (files) => [kind, files] as const)
  )

export { claimedEntries, claimPicks, type ClaimedPicks, type ReadRegistry }
