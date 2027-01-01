import { APP_DESCRIPTIONS, type AppSectionId } from './app-descriptions.ts'

/**
 * How wide each app with a titled column lets it grow: the widest its own
 * pages read well at, from a phone's settings page to a chart beside its panel.
 */
const TITLED_COLUMN_MAX_WIDTHS = {
  medications: '48rem',
} as const satisfies Partial<Record<AppSectionId, string>>

/** An app whose every screen sits in a {@link TitledColumn}. */
type TitledAppSectionId = keyof typeof TITLED_COLUMN_MAX_WIDTHS

/**
 * The column an app draws every screen in, centred in the window, under its
 * title: the launch page while it signs in, the line while it connects, and
 * its own pages after. Each of them reads the two from here, so the title
 * and the column's edges stay where the first paint put them.
 */
interface TitledColumn {
  /** The app's name, as its landing page and its launcher tile say it. */
  readonly title: string
  /** The CSS `max-width` of the column. */
  readonly maxWidth: string
}

/** Whether `app`'s screens sit in a {@link TitledColumn}. */
const isTitledApp = (app: AppSectionId): app is TitledAppSectionId =>
  Object.hasOwn(TITLED_COLUMN_MAX_WIDTHS, app)

/** The {@link TitledColumn} `app` draws every screen in. */
const titledColumnOf = (app: TitledAppSectionId): TitledColumn => ({
  title: APP_DESCRIPTIONS[app].name,
  maxWidth: TITLED_COLUMN_MAX_WIDTHS[app],
})

export { isTitledApp, TITLED_COLUMN_MAX_WIDTHS, titledColumnOf }
export type { TitledAppSectionId, TitledColumn }
