/**
 * A file set's id: what its records, its settings and the plan's totals name
 * a file set by.
 *
 * @packageDocumentation
 */
import type * as PickedFile from './picked-file.ts'

/**
 * The id of a file set of the format `TFormat`: its format's tag, a slash,
 * then text over its picked files. Its type names its format, so what is
 * keyed by it can be typed by that format.
 */
type Type<TFormat extends string> = `${TFormat}/${string}`

/**
 * The id of the file set of `pickedFiles`, decoded by `format`: over the
 * format and every picked file's id, in order, so it is the same before and
 * after a settings change.
 */
const make = <TFormat extends string>(
  format: TFormat,
  pickedFiles: readonly PickedFile.Type[]
): Type<TFormat> => `${format}/${pickedFiles.map((file) => file.id).join(',')}`

export { make }
export type { Type }
