// oxlint-disable import/max-dependencies -- the table names each titled app's three files, each its own import
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { cleanup, render } from '@testing-library/react'
import {
  APP_DESCRIPTIONS,
  isTitledApp,
  type TitledAppSectionId,
} from '@wildflowerhealthio/branding-core'
import { Record } from 'effect'
import type { JSX } from 'react'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'

import { rootArrivalFrom } from '@wildflowerhealthio/fhir-r4-react/smart'

import { firstPaintInto, headScriptFor } from '../../../vite.launch-page-first-paint.ts'
import { LaunchPage, TitledLaunchPage } from './launch-page.tsx'

afterEach(cleanup)

// Read from disk: Vitest stubs CSS imports to an empty string.
const read = (relative: string): string => readFileSync(join(import.meta.dirname, relative), 'utf8')

const withoutComments = (css: string): string => css.replaceAll(/\/\*[\s\S]*?\*\//g, '')

/** The declarations of `selector`'s rule in `css`, sorted, comments dropped. */
const declarationsOf = (css: string, selector: string): readonly string[] => {
  const rule = new RegExp(`(?:^|\\n)\\${selector}\\s*\\{([^}]*)\\}`).exec(withoutComments(css))
  return (rule?.[1] ?? '')
    .split(';')
    .map((declaration) => declaration.trim().replaceAll(/\s+/g, ' '))
    .filter((declaration) => declaration !== '')
    .toSorted()
}

/** The selector of every rule in `css`, at-rules' too, in order. */
const selectorsOf = (css: string): readonly string[] =>
  Array.from(withoutComments(css).matchAll(/([^{}]+)\{/g), ([, selector = '']) => selector.trim())

const brandBar = read('../../branding/branding-react/src/brand-bar.module.css')
const titledColumn = read('./titled-column.module.css')

/** Every app with a titled column. */
const TITLED_APPS = Record.keys(APP_DESCRIPTIONS).filter(isTitledApp)

/** One rule of the HTML's own style, and the launch page's rule it repeats. */
interface RepeatedRule {
  readonly firstPaintSelector: string
  readonly moduleCss: string
  readonly moduleSelector: string
  /** Declarations only the bar's link needs; the HTML draws a `div` there. */
  readonly linkOnly: readonly string[]
}

/** The bar and the line, which every launch page has. */
const BAR_AND_LINE_RULES: readonly RepeatedRule[] = [
  {
    firstPaintSelector: '.first-paint__bar',
    moduleCss: brandBar,
    moduleSelector: '.brand-bar',
    linkOnly: [],
  },
  {
    firstPaintSelector: '.first-paint__home',
    moduleCss: brandBar,
    moduleSelector: '.brand-bar__home',
    linkOnly: ['text-decoration: none'],
  },
  {
    firstPaintSelector: '.first-paint__wordmark',
    moduleCss: brandBar,
    moduleSelector: '.brand-bar__wordmark',
    linkOnly: [],
  },
  {
    firstPaintSelector: '.first-paint__icon',
    moduleCss: read('../../branding/branding-react/src/app-icon.module.css'),
    moduleSelector: '.app-icon',
    linkOnly: [],
  },
  {
    firstPaintSelector: '.first-paint__status',
    moduleCss: read('./read-status-lines.module.css'),
    moduleSelector: '.status',
    linkOnly: [],
  },
]

/** The page of an app that lays out its own. */
const LAUNCH_PAGE_RULES: readonly RepeatedRule[] = [
  ...BAR_AND_LINE_RULES,
  {
    firstPaintSelector: '.first-paint__page',
    moduleCss: read('./launch-page.module.css'),
    moduleSelector: '.launch-page',
    linkOnly: [],
  },
]

/** The column and the title of an app with a titled column. */
const TITLED_COLUMN_RULES: readonly RepeatedRule[] = [
  {
    firstPaintSelector: '.first-paint__column',
    moduleCss: titledColumn,
    moduleSelector: '.titled-column',
    linkOnly: [],
  },
  {
    firstPaintSelector: '.first-paint__title',
    moduleCss: titledColumn,
    moduleSelector: '.titled-column__header',
    linkOnly: [],
  },
]

/** What a page's copy must share with React's for the two to be drawn alike. */
interface DrawnPage {
  readonly text: string | null
  /** The elements in order, so the reset styles them alike; the bar's link is a `div`. */
  readonly elements: readonly string[]
  readonly icon: readonly (string | null | undefined)[]
  /** The title's global class and the column's own width, where the page has them. */
  readonly titleClass: string | undefined
  readonly columnMaxWidth: string | undefined
}

const drawnPageOf = (page: Element): DrawnPage => ({
  text: page.textContent,
  elements: [...page.querySelectorAll('*')].map(({ tagName }) =>
    tagName === 'A' ? 'DIV' : tagName
  ),
  icon: ['src', 'width', 'height'].map((name) => page.querySelector('img')?.getAttribute(name)),
  titleClass: page.querySelector('h1')?.className,
  columnMaxWidth: page.querySelector('main')?.style.maxWidth,
})

/** What the plugin makes of an `index.html`, as a browser would read it. */
interface FirstPaint {
  /** The page drawn in the root. */
  readonly page: DrawnPage
  /** The rules the plugin adds to the head. */
  readonly style: string
  /** The `<title>` the plugin adds, when it adds one. */
  readonly title: string | undefined
}

/** The first paint the plugin builds for `app`, or for an app that lays out its own page. */
const firstPaintOf = (app?: TitledAppSectionId): FirstPaint => {
  const { html, tags } = firstPaintInto(
    '<!doctype html><html><head></head><body><div id="root"></div></body></html>',
    app === undefined ? { arrivals: 'launch-arrivals' } : { arrivals: 'launch-arrivals', app }
  )
  const root = new DOMParser().parseFromString(html, 'text/html').querySelector('#root')
  const textOf = (tagName: string): readonly string[] =>
    tags.flatMap(({ tag, children }) =>
      tag === tagName && typeof children === 'string' ? [children] : []
    )
  return {
    page: drawnPageOf(root?.firstElementChild ?? document.createElement('div')),
    style: textOf('style').join('\n'),
    title: textOf('title')[0],
  }
}

/** The page React draws as `launchPage`. */
const drawnByReact = (launchPage: JSX.Element): DrawnPage =>
  drawnPageOf(render(launchPage).container)

/**
 * Whether `style` repeats `rule`'s declarations. React's first commit then
 * moves nothing. One rule each in the module: a second, in a media query say,
 * would be one the HTML doesn't repeat.
 */
const expectRepeated = (
  style: string,
  { firstPaintSelector, moduleCss, moduleSelector, linkOnly }: RepeatedRule
): void => {
  const launchPage = declarationsOf(moduleCss, moduleSelector)
  expect(moduleCss.split(`${moduleSelector} {`)).toHaveLength(2)
  expect(launchPage).not.toHaveLength(0)
  expect(declarationsOf(style, firstPaintSelector)).toEqual(
    launchPage.filter((declaration) => !linkOnly.includes(declaration))
  )
}

describe('the launch page drawn by the HTML', () => {
  it.each(LAUNCH_PAGE_RULES)(
    'should style $firstPaintSelector as the launch page styles its own',
    (rule) => {
      // Act
      const { style } = firstPaintOf()

      // Assert
      expectRepeated(style, rule)
    }
  )

  it('should say what the launch page says, around the same icon', () => {
    // Act
    const { page, title } = firstPaintOf()
    const react = drawnByReact(<LaunchPage />)

    // Assert — and the page's own `<title>` is left to its `index.html`
    expect(page).toEqual(react)
    expect(react.text).toBe('WildflowerLoading…')
    expect(title).toBeUndefined()
  })
})

describe('the titled column drawn by the HTML', () => {
  it('should repeat every rule the column has', () => {
    // Act
    const rules = selectorsOf(titledColumn)

    // Assert — a rule added to the module is one the HTML must repeat too
    expect(rules).toEqual(TITLED_COLUMN_RULES.map(({ moduleSelector }) => moduleSelector))
  })

  it('should be drawn for an app', () => {
    // Assert — the cases below run once per app
    expect(TITLED_APPS).not.toHaveLength(0)
  })
})

describe.each(TITLED_APPS)("%s's launch page drawn by the HTML", (app) => {
  it.each([...BAR_AND_LINE_RULES, ...TITLED_COLUMN_RULES])(
    'should style $firstPaintSelector as the launch page styles its own',
    (rule) => {
      // Act
      const { style } = firstPaintOf(app)

      // Assert
      expectRepeated(style, rule)
    }
  )

  it("should draw the app's title and column as its launch page does", () => {
    // Act
    const { page, title } = firstPaintOf(app)
    const react = drawnByReact(<TitledLaunchPage app={app} />)

    // Assert — a title in the heading's type, in a column of a width, and the
    // same title on the browser's tab
    expect(page).toEqual(react)
    expect(react.titleClass).toBe('text-heading-3')
    expect(react.columnMaxWidth).toMatch(/^\d+rem$/)
    expect(`Wildflower${title}Loading…`).toBe(react.text)
  })
})

describe('the launch page an app with a titled column builds', () => {
  it('should refuse an index.html with a <title> of its own', () => {
    // Act
    const build = (): unknown =>
      firstPaintInto('<title>Medications</title><div id="root"></div>', {
        arrivals: 'launch-arrivals',
        app: 'medications',
      })

    // Assert
    expect(build).toThrow('the plugin writes it')
  })
})

describe("a SMART app's head script", () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    delete document.documentElement.dataset['firstPaint']
    window.history.replaceState(null, '', '/')
  })

  /** Whether the HTML's launch page is left showing for a page opened at `search`. */
  const showsLaunchPageAt = (search: string): boolean => {
    window.history.replaceState(null, '', `/${search}`)
    vi.stubGlobal('matchMedia', () => ({ matches: false }))
    const script = document.createElement('script')
    script.textContent = headScriptFor('launch-arrivals')
    document.head.append(script)
    script.remove()
    return document.documentElement.dataset['firstPaint'] !== 'none'
  }

  it.each([
    '',
    '?iss=https://fhir.example/r4',
    '?iss=https://fhir.example/r4&launch=abc',
    '?iss=',
    '?launch=abc',
    '?code=c&state=s',
    '?code=c&state=s&iss=https://fhir.example',
    '?code=c',
    '?code=&state=s',
    '?state=s',
    '?state=',
    '?error=access_denied&state=s&iss=https://fhir.example',
    '?error=access_denied',
    '?error=&iss=https://fhir.example/r4',
    '?error=&code=c&state=s',
    '?code=&iss=https://fhir.example/r4',
    '?iss=https://fhir.example/r4&state=',
    '?launchError=abc',
    '?iss=https://fhir.example/r4&redirect=%2Fpatients',
    '?patient=iss%3Dx',
  ])('should show the launch page at "%s" only when the app goes on loading there', (search) => {
    // Act
    const arrival = rootArrivalFrom(search)._tag

    // Assert — the arrivals `SmartAppRoot` draws the launch page or the app for.
    expect(showsLaunchPageAt(search)).toBe(
      arrival === 'LaunchRequest' ||
        arrival === 'SignInReturn' ||
        arrival === 'SelfAddressedSignInReturn'
    )
  })
})
