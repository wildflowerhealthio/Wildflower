import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { cleanup, render } from '@testing-library/react'
import { type TitledAppSectionId } from '@wildflowerhealthio/branding-core'
import { Record } from 'effect'
import type { JSX } from 'react'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'

import { rootArrivalFrom } from '@wildflowerhealthio/fhir-r4-react/smart'

/* oxlint-disable import/default -- `?raw` gives a module's text as its default export */
import medicationsAppRoot from '../../../apps/medications/medications-web/src/app-root.tsx?raw'
import medicationsAppScreen from '../../../apps/medications/medications-web/src/app.tsx?raw'
import medicationsViteConfig from '../../../apps/medications/medications-web/vite.config.ts?raw'
/* oxlint-enable import/default */
import {
  FIRST_PAINT_MARKUP,
  FIRST_PAINT_STYLE,
  headScriptFor,
  TITLED_FIRST_PAINT_STYLE,
  titledFirstPaintMarkupOf,
} from '../../../vite.launch-page-first-paint.ts'
import { LaunchPage, TitledLaunchPage } from './launch-page.tsx'

afterEach(cleanup)

// Read from disk: Vitest stubs CSS imports to an empty string.
const read = (relative: string): string => readFileSync(join(import.meta.dirname, relative), 'utf8')

/** The declarations of `selector`'s rule in `css`, sorted, comments dropped. */
const declarationsOf = (css: string, selector: string): readonly string[] => {
  const withoutComments = css.replaceAll(/\/\*[\s\S]*?\*\//g, '')
  const rule = new RegExp(`(?:^|\\n)\\${selector}\\s*\\{([^}]*)\\}`).exec(withoutComments)
  return (rule?.[1] ?? '')
    .split(';')
    .map((declaration) => declaration.trim().replaceAll(/\s+/g, ' '))
    .filter((declaration) => declaration !== '')
    .toSorted()
}

const brandBar = read('../../branding/branding-react/src/brand-bar.module.css')
const titledColumn = read('./titled-column.module.css')

/** The three files of an app's web package that name the app. */
interface TitledAppSources {
  readonly viteConfig: string
  readonly appRoot: string
  readonly appScreen: string
}

/**
 * Each app with a titled column, by the source of those three files. They
 * are imported, so a change to one of them runs this test again.
 */
const TITLED_APP_SOURCES: Record<TitledAppSectionId, TitledAppSources> = {
  medications: {
    viteConfig: medicationsViteConfig,
    appRoot: medicationsAppRoot,
    appScreen: medicationsAppScreen,
  },
}
const TITLED_APPS = Record.toEntries(TITLED_APP_SOURCES)

/** One rule of the HTML's own style, and the launch page's rule it repeats. */
interface RepeatedRule {
  readonly firstPaintSelector: string
  readonly moduleCss: string
  readonly moduleSelector: string
  /** Declarations only the bar's link needs; the HTML draws a `div` there. */
  readonly linkOnly: readonly string[]
}

const REPEATED_RULES: readonly RepeatedRule[] = [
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
    firstPaintSelector: '.first-paint__page',
    moduleCss: read('./launch-page.module.css'),
    moduleSelector: '.launch-page',
    linkOnly: [],
  },
  {
    firstPaintSelector: '.first-paint__status',
    moduleCss: read('./read-status-lines.module.css'),
    moduleSelector: '.status',
    linkOnly: [],
  },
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

/** The page the HTML draws with `markup`, beside the one React draws as `launchPage`. */
const drawnByHtmlAndReact = (
  markup: string,
  launchPage: JSX.Element
): { readonly html: DrawnPage; readonly react: DrawnPage } => {
  const firstPaint = document.createElement('div')
  firstPaint.innerHTML = markup
  const { container } = render(launchPage)
  return {
    html: drawnPageOf(firstPaint.firstElementChild ?? firstPaint),
    react: drawnPageOf(container),
  }
}

describe('the launch page drawn by the HTML', () => {
  it.each(REPEATED_RULES)(
    'should style $firstPaintSelector as the launch page styles its own',
    ({ firstPaintSelector, moduleCss, moduleSelector, linkOnly }) => {
      // Act
      const firstPaint = declarationsOf(
        FIRST_PAINT_STYLE + TITLED_FIRST_PAINT_STYLE,
        firstPaintSelector
      )
      const launchPage = declarationsOf(moduleCss, moduleSelector)

      // Assert — React's first commit then moves nothing. One rule each: a
      // second, in a media query say, would be one the HTML doesn't repeat.
      expect(moduleCss.split(`${moduleSelector} {`)).toHaveLength(2)
      expect(launchPage).not.toHaveLength(0)
      expect(firstPaint).toEqual(
        launchPage.filter((declaration) => !linkOnly.includes(declaration))
      )
    }
  )

  it('should say what the launch page says, around the same icon', () => {
    // Act
    const { html, react } = drawnByHtmlAndReact(FIRST_PAINT_MARKUP, <LaunchPage />)

    // Assert
    expect(html).toEqual(react)
    expect(react.text).toBe('WildflowerLoading…')
  })
})

describe.each(TITLED_APPS)("%s's launch page drawn by the HTML", (app, sources) => {
  it("should draw the app's title and column as its launch page does", () => {
    // Act
    const { html, react } = drawnByHtmlAndReact(
      titledFirstPaintMarkupOf(app),
      <TitledLaunchPage app={app} />
    )

    // Assert — a title in the heading's type, in a column of a width.
    expect(html).toEqual(react)
    expect(react.titleClass).toBe('text-heading-3')
    expect(react.columnMaxWidth).toMatch(/^\d+rem$/)
  })

  it('should be the page the app builds and the column the app connects in', () => {
    // Act
    const { viteConfig, appRoot, appScreen } = sources

    // Assert — the three name one app: the HTML's page, the launch page
    // `SmartAppRoot` draws, and the column around the app's connecting line.
    expect(viteConfig).toContain(
      `launchPageFirstPaint({ arrivals: 'launch-arrivals', app: '${app}' })`
    )
    expect(appRoot).toContain(`app="${app}"`)
    expect(appScreen).toContain(`<TitledColumn app="${app}">`)
    expect(appScreen).toContain('<SmartHandshakeGate connecting={<LoadingLine />}>')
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
