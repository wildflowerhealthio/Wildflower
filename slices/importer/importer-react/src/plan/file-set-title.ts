/**
 * File set title: how the plan titles a file set, its format's display title
 * over its files' names, wherever a file set is headed.
 *
 * @packageDocumentation
 */
import type { FileSetOrigin } from '@wildflowerhealthio/importer-core/domain'
import { FormatDecode } from '@wildflowerhealthio/importer-fundamentals'

import { formatRegistry } from '../registry.ts'

/** A file set's title: its format's display title over its files' names. */
interface FileSetTitle {
  /** The display title of the format that read it: "HAR archive". */
  readonly formatTitle: string
  /** Its files' names, in pick order: "tyra-ashford-shoppers.har". */
  readonly fileNames: string
}

/** The title of the file set `origin` names. */
const fileSetTitleOf = ({ format, pickedFiles }: FileSetOrigin.Type): FileSetTitle => ({
  formatTitle: formatRegistry[format].display.title,
  fileNames: FormatDecode.titleOf(pickedFiles),
})

export { fileSetTitleOf }
export type { FileSetTitle }
