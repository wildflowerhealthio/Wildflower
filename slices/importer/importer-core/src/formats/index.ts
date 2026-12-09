/**
 * The closed format registry: every registered `FileImporter`, typed per
 * format, and each format's settings.
 *
 * @packageDocumentation
 */
export {
  defaultFormatSettings,
  formatKinds,
  formatRegistry,
  formatsChangedBetween,
  isFormatKind,
  isSourceFileOf,
} from './registry.ts'
export type { BoundFormat, DecodeRequirements, FormatKind, FormatSettings } from './registry.ts'
