import {
  type FileImporter,
  FormatDecode,
  FormatDetector,
  type PickedFile,
} from '@wildflowerhealthio/importer-fundamentals'
import { Array as Arr, Effect, Option } from 'effect'

import type { ImportingFormat } from '../../import-decoded.ts'
import { type FormatKind, formatKinds, type FormatSettings } from '../../registry.ts'

/**
 * The steps of the read half of an import, as pure functions over the
 * registry: split a picked batch by the format that claims each file, and run
 * one format's `decode` under its current settings and hand what it decoded
 * to the import stage. `readBatchCopies` and `rereadFormatCopies` are built
 * from them. No writes, and no services but what the registry's decodes
 * require — `DecodeRequirements` for the real registry — which the shell
 * provides when it runs the read and holds the result.
 *
 * @remarks
 * The registry is a record keyed by {@link FormatKind}, so a caller holding a
 * `kind: FormatKind` cannot index `registry[kind].decode(files, settings[kind])`
 * directly — TypeScript does not correlate the two union-indexed accesses.
 * {@link decodeFormat} closes that gap with a generic `K`: inside it `kind` is
 * one specific `K`, so `registry[kind]` is that format's importer and
 * `settings[kind]` its `FormatSettings[K]`, with no per-format branch to keep
 * in step with the registry.
 *
 * Past the decode the correlation is gone: every format's copies are one
 * type (`FormatCopies`), so the batch holds them as one list.
 *
 * @packageDocumentation
 */

/**
 * The registry surface the read half needs: each format's `format` and
 * `detect` (to identify a pick), `decode` (to read it), and its source-file
 * constants and hooks (to import it). Not the whole `BoundFormat`, so a test
 * can stand up a fake registry with just these fields.
 *
 * @typeParam R - What the registry's decodes require, together: the real
 *   registry's is `DecodeRequirements`, a fake's that reads its bytes itself
 *   `never`. Left out, any registry fits, for the steps that only `detect`.
 */
type ReadRegistry<R = unknown> = {
  readonly [K in FormatKind]: Pick<
    FileImporter.Type<FormatSettings[K], K, R>,
    'format' | 'detect' | 'decode' | 'sourceFileFormat' | 'linkSourceFile' | 'linkToSourceFiles'
  >
}

/** The picks each format claimed, in pick order, keyed by format: a format that claimed none has no key. */
type ClaimedByFormat = { readonly [K in FormatKind]?: readonly PickedFile.Type[] }

/** A picked batch split by the format that claimed each file. */
interface ClaimedPicks {
  /** The picks each registered format claimed, in pick order, keyed by format. */
  readonly claimed: ClaimedByFormat
  /** The picks no registered format claimed, in pick order. */
  readonly unrecognized: readonly PickedFile.Type[]
}

/**
 * A picked file no registered importer's `detect` claimed — plain data, not an
 * error, since nothing ever fails with one.
 */
interface UnrecognizedFile {
  /** Distinguishes this pick from every other in the batch — the row's React key and result id. */
  readonly id: string
  /** The file's name, as the import plan names the file it could not read. */
  readonly title: string
  /** The one pick, kept as a list so it reads like every other result's `files`. */
  readonly files: readonly PickedFile.Type[]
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

/**
 * Split a picked batch by the format that claims each file, giving every pick
 * the id it is known by from here on.
 *
 * @param registry - The registered formats' `detect`s
 * @param picks - The batch, in pick order
 * @returns The picks each format claimed (pick order kept within each) and
 *   the unclaimed picks
 *
 * @remarks
 * **The one place a pick's id is minted.** It is the pick's position in the
 * whole batch and its file name, so two picks of the same name (two
 * `report.pdf`s out of two folders) stay distinct, and a settings re-decode —
 * which hands the same files back — yields the same ids, so every review key
 * and unreadable row derived from one survives.
 */
const claimPicks = (
  registry: ReadRegistry,
  picks: readonly PickedFile.NamedBytes[]
): ClaimedPicks => {
  const claimed: { [K in FormatKind]?: PickedFile.Type[] } = {}
  const unrecognized: PickedFile.Type[] = []
  picks.forEach((pick, index) => {
    const file: PickedFile.Type = { ...pick, id: `${index}:${pick.fileName}` }
    const kind = identifyPick(registry, file)
    if (kind === undefined) {
      unrecognized.push(file)
      return
    }
    const claimedByKind = claimed[kind]
    if (claimedByKind === undefined) claimed[kind] = [file]
    else claimedByKind.push(file)
  })
  return { claimed, unrecognized }
}

/**
 * Run one format's `decode` on its files under the format's current
 * settings, and import what it decoded with `importStep`, which is handed
 * the format's importer beside the decode.
 *
 * @typeParam K - The one format being decoded; generic so `registry[kind]`
 *   and `settings[kind]` stay correlated (see the module remarks)
 * @param registry - The registered formats' `decode`s
 * @param settings - Every format's current settings
 * @param kind - The format to decode with
 * @param files - The files that format claimed
 * @param importStep - What the import stage makes of the decode: its copies
 *   of records (`fileCopiesOf`)
 * @returns What `importStep` made, requiring what the registry's decodes
 *   require
 */
const decodeFormat = <K extends FormatKind, R, TImported>(
  registry: ReadRegistry<R>,
  settings: FormatSettings,
  kind: K,
  files: readonly PickedFile.Type[],
  importStep: (
    importer: ImportingFormat,
    decoded: FormatDecode.Decoded<K>
  ) => Effect.Effect<TImported>
): Effect.Effect<TImported, never, R> =>
  Effect.flatMap(registry[kind].decode(files, settings[kind]), (decoded) =>
    importStep(registry[kind], decoded)
  )

/** Each format that claimed a pick, with its picks, in registry order. */
const claimedEntries = (
  claimed: ClaimedByFormat
): readonly (readonly [FormatKind, readonly PickedFile.Type[]])[] =>
  Arr.filterMap(formatKinds, (kind) =>
    Option.map(Option.fromNullable(claimed[kind]), (files) => [kind, files] as const)
  )

/** The row a pick no format claimed is reported as. */
const unrecognizedFileOf = (pick: PickedFile.Type): UnrecognizedFile => ({
  id: FormatDecode.makeFileId('unrecognized', pick),
  title: pick.fileName,
  files: [pick],
})

export {
  claimedEntries,
  claimPicks,
  type ClaimedPicks,
  decodeFormat,
  identifyPick,
  type ReadRegistry,
  type UnrecognizedFile,
  unrecognizedFileOf,
}
