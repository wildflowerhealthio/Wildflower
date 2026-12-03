/**
 * A picked batch read as copies of records: what each claimed format read,
 * and the picks no format claimed.
 *
 * @packageDocumentation
 */
import type * as PlacedResource from '../../pipeline/3-place/placed-resource.ts'
import type { FormatKind } from '../../registry.ts'
import type { FormatCopies } from './format-copies.ts'
import type { UnrecognizedFile } from './unrecognized-file.ts'

/** A picked batch read as copies: what each claimed format read, and the picks no format claimed. */
interface BatchCopies {
  /** What each claimed format read, in registry order. */
  readonly formats: readonly FormatCopies<FormatKind>[]
  /** The picks no registered format claimed, in pick order. */
  readonly unrecognizedFiles: readonly UnrecognizedFile[]
}

/** Every copy `batchCopies` holds, format by format in registry order: the import plan's order. */
const copiesOf = (batchCopies: BatchCopies): readonly PlacedResource.Type[] =>
  batchCopies.formats.flatMap(({ copies }) => copies)

export { copiesOf }
export type { BatchCopies }
