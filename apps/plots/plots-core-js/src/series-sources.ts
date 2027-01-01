import type { MedicationRequestWithId } from '@wildflowerhealthio/medication-core/fhir'
import type { Series, SeriesSource } from '@wildflowerhealthio/plots-fundamentals'
import {
  type MedicationSeries,
  type MedicationSeriesKey,
  medicationSource,
} from '@wildflowerhealthio/plots-medications'
import {
  type ObservationResource,
  type ObservationSeries,
  type ObservationSeriesKey,
  observationSource,
} from '@wildflowerhealthio/plots-observations'

/**
 * The domain sources the viewer plots, in the order their catalogue groups
 * are listed — a closed list: plotting a new kind of record is adding its
 * source here and to {@link RecordResources} / {@link readRecord}.
 *
 * @remarks
 * Observations first and medications last, so the catalogue lists a reader's
 * results above the doses they are read against.
 */
const SERIES_SOURCES: readonly [
  SeriesSource.SeriesSource<
    readonly ObservationResource[],
    ObservationSeriesKey,
    ObservationSeries
  >,
  SeriesSource.SeriesSource<
    readonly MedicationRequestWithId[],
    MedicationSeriesKey,
    MedicationSeries
  >,
] = [observationSource, medicationSource]

/** The resources of a patient's record each source is handed, by source. */
interface RecordResources {
  readonly observations: readonly ObservationResource[]
  readonly medicationRequests: readonly MedicationRequestWithId[]
}

/** A series and the catalogue group its source files it under. */
interface FiledSeries {
  readonly groupId: string
  readonly series: Series.Series
}

/**
 * Everything the record can plot, and — summed across sources — how many
 * inputs it does not: the {@link SeriesSource.Reading} accounting, so the UI
 * can say what it left out.
 */
interface RecordReading {
  /** Every source's series, source by source in {@link SERIES_SOURCES} order. */
  readonly filed: readonly FiledSeries[]
  readonly undated: number
  readonly retracted: number
  readonly dropped: number
}

/** Read one source's resources and file each series under the group the source names. */
const readSource = <TResources, TKey, TSeries extends Series.Series>(
  source: SeriesSource.SeriesSource<TResources, TKey, TSeries>,
  resources: TResources
): RecordReading => {
  const reading = source.read(resources)
  return {
    filed: reading.series.map((series) => ({ groupId: source.groupIdOf(series), series })),
    undated: reading.undated,
    retracted: reading.retracted,
    dropped: reading.dropped,
  }
}

/** Read a patient's record through every source in {@link SERIES_SOURCES}. */
const readRecord = (resources: RecordResources): RecordReading => {
  const readings = [
    readSource(observationSource, resources.observations),
    readSource(medicationSource, resources.medicationRequests),
  ]
  return {
    filed: readings.flatMap((reading) => reading.filed),
    undated: readings.reduce((total, reading) => total + reading.undated, 0),
    retracted: readings.reduce((total, reading) => total + reading.retracted, 0),
    dropped: readings.reduce((total, reading) => total + reading.dropped, 0),
  }
}

/**
 * Every catalogue group, in panel order: each source's own groups, source by
 * source.
 */
const CATALOG_GROUPS: readonly SeriesSource.SeriesGroup[] = SERIES_SOURCES.flatMap(
  (source) => source.groups
)

/** The kind of series `source` says `id` names, or `null` when `source` cannot read it. */
const seriesKindOfIdIn = <TResources, TKey, TSeries extends Series.Series>(
  source: SeriesSource.SeriesSource<TResources, TKey, TSeries>,
  id: string
): Series.Series['kind'] | null => {
  const key = source.parseSeriesId(id)
  return key === null ? null : source.seriesKindOf(key)
}

/**
 * The kind of series `id` names, read by the source that can parse it — the
 * test a series id from a URL must pass to be kept, and the cap it counts
 * against.
 *
 * @returns `null` when no source can read `id`
 *
 * @remarks
 * Each source's parser only accepts ids its own `seriesIdOf` could have
 * written, so an id that has a kind is already in the one spelling the
 * source's series carry. Prefixes are distinct, so at most one source reads it.
 */
const seriesKindOfId = (id: string): Series.Series['kind'] | null =>
  seriesKindOfIdIn(observationSource, id) ?? seriesKindOfIdIn(medicationSource, id)

export { CATALOG_GROUPS, SERIES_SOURCES, readRecord, seriesKindOfId }
export type { FiledSeries, RecordReading, RecordResources }
