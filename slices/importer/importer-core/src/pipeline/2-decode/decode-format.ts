import type { FormatDecode, PickedFile } from '@wildflowerhealthio/importer-fundamentals'
import { Effect } from 'effect'

import type { FormatKind, FormatSettings } from '../../registry.ts'
import type { ReadRegistry } from '../1-batch/claim-picks.ts'
import type { ImportingFormat } from '../3-place/import-decoded.ts'

/**
 * The step of the read half of an import that runs one format's `decode`
 * under its current settings and hands what it decoded to the import stage,
 * as a pure function over the registry. `readBatchCopies` and
 * `rereadFormatCopies` are built from it, after `claimPicks`. No writes, and
 * no services but what the registry's decodes require — `DecodeRequirements`
 * for the real registry — which the shell provides when it runs the read and
 * holds the result.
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

export { decodeFormat }
