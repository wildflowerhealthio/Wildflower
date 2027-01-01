import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { render } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'

import { rootArrivalFrom } from '@wildflowerhealthio/fhir-r4-react/smart'

import {
  FIRST_PAINT_MARKUP,
  FIRST_PAINT_STYLE,
  headScriptFor,
} from '../../../vite.launch-page-first-paint.ts'
import { LaunchPage } from './launch-page.tsx'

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
]

describe('the launch page drawn by the HTML', () => {
  it.each(REPEATED_RULES)(
    'should style $firstPaintSelector as the launch page styles its own',
    ({ firstPaintSelector, moduleCss, moduleSelector, linkOnly }) => {
      // Act
      const firstPaint = declarationsOf(FIRST_PAINT_STYLE, firstPaintSelector)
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
    // Arrange
    const firstPaint = document.createElement('div')
    firstPaint.innerHTML = FIRST_PAINT_MARKUP

    // Act
    const { container } = render(<LaunchPage />)

    // Assert
    expect(firstPaint.textContent).toBe(container.textContent)
    // The same elements, so the reset styles them alike; the bar's link is a `div`.
    const elementsOf = (page: Element): readonly string[] =>
      [...page.querySelectorAll('*')].map(({ tagName }) => (tagName === 'A' ? 'DIV' : tagName))
    expect(elementsOf(firstPaint.firstElementChild ?? firstPaint)).toEqual(elementsOf(container))
    const iconOf = (page: Element): readonly (string | null | undefined)[] =>
      ['src', 'width', 'height'].map((name) => page.querySelector('img')?.getAttribute(name))
    expect(iconOf(firstPaint)).toEqual(iconOf(container))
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
