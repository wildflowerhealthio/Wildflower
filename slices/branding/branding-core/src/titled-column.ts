import { APP_DESCRIPTIONS, type AppSectionId } from './app-descriptions.ts'

/**
 * How wide each app with a titled column lets it grow: the widest its own
 * pages read well at.
 */
const TITLED_COLUMN_MAX_WIDTHS = {
  assistant: '80rem',
  derivation: '64rem',
  fhirSyncPebble: '40rem',
  medications: '48rem',
  plots: '80rem',
  strength: '48rem',
  syntheticData: '64rem',
} as const satisfies Partial<Record<AppSectionId, string>>

/** An app whose every screen sits in a titled column. */
type TitledAppSectionId = keyof typeof TITLED_COLUMN_MAX_WIDTHS

/**
 * The column an app draws every screen in, centred in the window, under its
 * title: the launch page while it signs in, the line while it connects, and
 * its own pages after. Each of them reads the two from here, so the title
 * and the column's edges stay where the first paint put them.
 */
interface TitledColumnSpec {
  /** The app's name, as its landing page says it: its `APP_DESCRIPTIONS` name. */
  readonly title: string
  /** The CSS `max-width` of the column. */
  readonly maxWidth: string
}

/** Whether `app`'s screens sit in a titled column. */
const isTitledApp = (app: AppSectionId): app is TitledAppSectionId =>
  Object.hasOwn(TITLED_COLUMN_MAX_WIDTHS, app)

/** The title and width of the column `app` draws every screen in. */
const titledColumnOf = (app: TitledAppSectionId): TitledColumnSpec => ({
  title: APP_DESCRIPTIONS[app].name,
  maxWidth: TITLED_COLUMN_MAX_WIDTHS[app],
})

export { isTitledApp, titledColumnOf }
export type { TitledAppSectionId, TitledColumnSpec }
