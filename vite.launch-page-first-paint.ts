/*
 * The launch page, drawn by the HTML itself.
 *
 * A page's stylesheet applies before its module script runs, so until React
 * mounts the page is an empty canvas: a blank between the browser opening and
 * the launch page, and again when a sign-in comes back. This plugin writes
 * the launch page (`LaunchPage` in `slices/smart-app-react`: `BrandBar` over
 * `Loading…`) into `<div id="root">`, so the first paint is already it.
 * React's first commit replaces it: with the same page for a launch or a
 * boot, and with the app's own connecting screen when a sign-in comes back.
 * For an app with a titled column (`branding-core`'s `titledColumnOf`) the
 * page is `TitledLaunchPage`, and the app's connecting screen is the same
 * column with the same line in it, so that commit moves nothing either.
 *
 * It lives at the repo root because an app's Vite config loads it before any
 * package is built, and it reads the icon from `branding-react`'s source and
 * the titled columns from `branding-core`'s for the same reason.
 */

import type { HtmlTagDescriptor, Plugin } from 'vite-plus'

import {
  type TitledAppSectionId,
  titledColumnOf,
} from './slices/branding/branding-core/src/titled-column.ts'
import iconSrc from './slices/branding/branding-react/src/assets/app-icon.ts'

/**
 * Which arrivals a page's first paint is the launch page for.
 *
 * - `every-arrival`: a page whose own first screen is always the launch page
 *   (the launcher, Authorization).
 * - `launch-arrivals`: a SMART app, on the arrivals `SmartAppRoot` goes on
 *   loading for: a launch (`iss`) and a sign-in coming back (`code`, or
 *   `state` alone from an open server). Any other arrival's first screen is
 *   the app's landing page, a refused sign-in (`error`, which our server
 *   sends with an `iss`) included.
 */
type FirstPaintArrivals = 'every-arrival' | 'launch-arrivals'

/** Options for {@link launchPageFirstPaint}. */
interface LaunchPageFirstPaintOptions {
  readonly arrivals: FirstPaintArrivals
  /**
   * The app, when its screens sit in a titled column: the page drawn is its
   * `TitledLaunchPage`, and the page's `<title>` is the column's title. Left
   * out, the page drawn is the plain `LaunchPage`.
   */
  readonly app?: TitledAppSectionId
}

/**
 * Marks the root so the markup stays hidden unless the page's query string
 * is one `rootArrivalFrom` (`fhir-r4-react/smart`) reads as a launch or a
 * sign-in's return. The page's bundle is not loaded yet, so this repeats that
 * rule; `launch-page-first-paint.test.tsx` runs the two over the same query
 * strings.
 */
const HIDE_UNLESS_LAUNCH_ARRIVAL = `
var query = new URLSearchParams(location.search)
var signInReturn = !query.get('error') && (query.get('code') || query.has('state'))
var launch = query.get('iss') && !query.has('error') && !query.has('code') && !query.has('state')
if (!signInReturn && !launch) document.documentElement.dataset.firstPaint = 'none'`

/**
 * Runs in the head, before anything is drawn. The palette is keyed off
 * `data-color-scheme`, which the bundle writes only once it runs
 * (`addOsColorSchemeListener`), so without it the markup below would be drawn
 * in the light palette's ink on the dark canvas.
 */
const headScriptFor = (arrivals: FirstPaintArrivals): string =>
  [
    "document.documentElement.dataset.colorScheme = matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'",
    ...(arrivals === 'launch-arrivals' ? [HIDE_UNLESS_LAUNCH_ARRIVAL] : []),
  ].join('\n')

/**
 * The rules of `brand-bar.module.css`, `app-icon.module.css`,
 * `launch-page.module.css` and `read-status-lines.module.css` the launch page
 * uses, under names of their own: a CSS module's class names are not known to
 * the HTML. The tokens are the bundle's; `launch-page-first-paint.test.tsx`
 * in `smart-app-react` holds the two to the same declarations.
 */
const FIRST_PAINT_STYLE = `
[data-first-paint='none'] .first-paint { display: none; }
.first-paint__bar { display: flex; align-items: center; border-bottom: 1px solid var(--color-divider); }
.first-paint__home { display: flex; flex: 1; align-items: center; gap: var(--space-5); padding: var(--space-5) var(--page-padding-x); color: var(--color-neutral-1); }
.first-paint__icon { display: block; border-radius: var(--radius-2); object-fit: cover; }
.first-paint__wordmark { font-size: var(--font-size-4); font-weight: var(--font-weight-3); }
.first-paint__page { padding: var(--space-9) var(--space-7) var(--space-13); }
.first-paint__status { font-size: var(--font-size-3); color: var(--color-neutral-5); }
`

/**
 * The rules of `titled-column.module.css`, which `TitledLaunchPage` adds to
 * the launch page's, held to it by the same test.
 */
const TITLED_FIRST_PAINT_STYLE = `.first-paint__column { margin: 0 auto; padding: var(--space-9) var(--space-7) var(--space-13); }
.first-paint__title { margin-bottom: var(--space-3); }
`

/** The brand bar's markup. */
const BAR_MARKUP = `<header class="first-paint__bar"><div class="first-paint__home"><img class="first-paint__icon" src="${iconSrc}" alt="" width="24" height="24" /><span class="first-paint__wordmark">Wildflower</span></div></header>`

/** The loading line's markup. */
const STATUS_MARKUP = '<p class="first-paint__status">Loading…</p>'

/** The launch page's markup; React's first commit replaces it. */
const FIRST_PAINT_MARKUP = `<div class="first-paint">${BAR_MARKUP}<main class="first-paint__page">${STATUS_MARKUP}</main></div>`

/**
 * The markup of `app`'s `TitledLaunchPage`. The title's type is tundra's
 * `text-heading-3`, a global class the page's stylesheet already holds.
 */
const titledFirstPaintMarkupOf = (app: TitledAppSectionId): string => {
  const { title, maxWidth } = titledColumnOf(app)
  return `<div class="first-paint">${BAR_MARKUP}<main class="first-paint__column" style="max-width: ${maxWidth}"><header class="first-paint__title"><h1 class="text-heading-3">${title}</h1></header>${STATUS_MARKUP}</main></div>`
}

/** The empty mount point every app's `index.html` has. */
const EMPTY_ROOT = '<div id="root"></div>'

/**
 * `html` with the launch page in its root, and the tags for its head: the
 * script, the page's style and, for an app with a titled column, its
 * `<title>`, which is the column's title.
 */
const firstPaintInto = (
  html: string,
  { arrivals, app }: LaunchPageFirstPaintOptions
): { readonly html: string; readonly tags: HtmlTagDescriptor[] } => {
  if (!html.includes(EMPTY_ROOT)) {
    throw new Error(`launchPageFirstPaint: index.html has no ${EMPTY_ROOT} to draw into`)
  }
  const headScript: HtmlTagDescriptor = {
    tag: 'script',
    children: headScriptFor(arrivals),
    injectTo: 'head-prepend',
  }
  if (app === undefined) {
    return {
      html: html.replace(EMPTY_ROOT, `<div id="root">${FIRST_PAINT_MARKUP}</div>`),
      tags: [headScript, { tag: 'style', children: FIRST_PAINT_STYLE, injectTo: 'head' }],
    }
  }
  if (/<title[\s>]/i.test(html)) {
    throw new Error(`launchPageFirstPaint: ${app}'s index.html has a <title>; the plugin writes it`)
  }
  return {
    html: html.replace(EMPTY_ROOT, `<div id="root">${titledFirstPaintMarkupOf(app)}</div>`),
    tags: [
      headScript,
      { tag: 'title', children: titledColumnOf(app).title, injectTo: 'head' },
      { tag: 'style', children: FIRST_PAINT_STYLE + TITLED_FIRST_PAINT_STYLE, injectTo: 'head' },
    ],
  }
}

/**
 * Draws the launch page from the page's own HTML, before its script runs.
 *
 * @example
 * ```ts
 * export default defineConfig({
 *   ...base,
 *   plugins: [react(), launchPageFirstPaint({ arrivals: 'launch-arrivals', app: 'medications' })],
 * })
 * ```
 */
const launchPageFirstPaint = (options: LaunchPageFirstPaintOptions): Plugin => ({
  name: 'wildflower:launch-page-first-paint',
  transformIndexHtml: (html) => firstPaintInto(html, options),
})

export { firstPaintInto, headScriptFor, launchPageFirstPaint }
export type { FirstPaintArrivals, LaunchPageFirstPaintOptions }
