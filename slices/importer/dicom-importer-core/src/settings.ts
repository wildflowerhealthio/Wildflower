/**
 * The DICOM importer's per-import settings.
 *
 * @remarks
 * The one knob the format needs, because a DICOM file's clock carries no
 * offset and FHIR's `dateTime` requires one — see `fhir/dates.ts`.
 */
import { Data, DateTime, Option } from 'effect'

interface DicomSettings {
  /** The IANA time zone the acquiring equipment's clock was set to. */
  readonly timeZone: DateTime.TimeZone.Named
}

/**
 * DICOM settings of `fields`, compared by value: two built from the same
 * zone are `Equal.equals`. Every DICOM settings value is built here, so a
 * file set set back to the settings it was read under is not read again.
 */
const makeDicomSettings = Data.case<DicomSettings>()

/**
 * The zone this runtime is in, which is the best guess available without
 * asking: a study is usually imported near where it was acquired.
 *
 * @remarks
 * `Intl` rather than anything DOM, so `-core` stays adapter-free. A runtime
 * reporting a zone `effect/DateTime` cannot resolve falls back to `UTC`,
 * which every runtime resolves.
 */
const runtimeTimeZone = (): DateTime.TimeZone.Named =>
  DateTime.zoneMakeNamed(Intl.DateTimeFormat().resolvedOptions().timeZone).pipe(
    Option.getOrElse(() => DateTime.zoneUnsafeMakeNamed('UTC'))
  )

/** The default settings: the zone this runtime is in. */
const defaultDicomSettings: DicomSettings = makeDicomSettings({ timeZone: runtimeTimeZone() })

export { defaultDicomSettings, makeDicomSettings, runtimeTimeZone }
export type { DicomSettings }
