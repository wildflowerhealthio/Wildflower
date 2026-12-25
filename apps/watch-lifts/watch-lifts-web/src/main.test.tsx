import { beforeEach, describe, expect, it, vi } from 'vite-plus/test'

/**
 * Every test imports the entry afresh, loading its whole module graph cold,
 * which takes several seconds alone and well past Vitest's 5 s default beside
 * other suites: generous, so a loaded runner fits.
 */
const IMPORT_TIMEOUT_MILLIS = 30_000

/**
 * The entry module's URL work, which must happen before anything reads the
 * URL or navigates away. `main.tsx` mounts React only when `#root` exists, so
 * these tests leave the document empty.
 */
const importEntry = async (url: string): Promise<void> => {
  window.history.replaceState(null, '', url)
  await import('./main.tsx')
}

/**
 * jsdom ships no `matchMedia`, which the entry's OS colour-scheme listener
 * calls. Stubbed as "light, never changes" so importing the entry gets past it.
 */
const stubMatchMedia = (): void => {
  vi.stubGlobal('matchMedia', (media: string) => ({
    matches: false,
    media,
    addEventListener: (): void => undefined,
    removeEventListener: (): void => undefined,
  }))
}

describe('main.tsx', () => {
  beforeEach(() => {
    vi.resetModules()
    document.body.innerHTML = ''
    window.sessionStorage.clear()
    stubMatchMedia()
  })

  it(
    'should restore a 404 redirect into the address bar, keeping the weights and return_to',
    async () => {
      await importEntry(
        '/watch-lifts/?redirect=/watch-lifts/index.html&weights=%7B%7D&return_to=pebblejs%3A%2F%2Fclose%23'
      )

      const params = new URLSearchParams(window.location.search)
      expect(window.location.pathname).toBe('/watch-lifts/index.html')
      expect(params.has('redirect')).toBe(false)
      expect(params.get('weights')).toBe('{}')
      expect(params.get('return_to')).toBe('pebblejs://close#')
    },
    IMPORT_TIMEOUT_MILLIS
  )

  it(
    'should keep the weights and return_to the page was opened with, for after the sign-in',
    async () => {
      const weights = '{"weights":[[1,2,3,4,5],[6,7,8,9,10]]}'

      await importEntry(
        `/watch-lifts/?weights=${encodeURIComponent(weights)}&return_to=pebblejs%3A%2F%2Fclose%23`
      )

      expect(window.sessionStorage.getItem('watch-lifts:weights')).toBe(weights)
      expect(window.sessionStorage.getItem('watch-lifts:return-to')).toBe('pebblejs://close#')
    },
    IMPORT_TIMEOUT_MILLIS
  )

  it(
    'should leave what it kept alone when the sign-in lands back without them',
    async () => {
      await importEntry('/watch-lifts/?weights=%7B%7D&return_to=pebblejs%3A%2F%2Fclose%23')
      vi.resetModules()

      await importEntry('/watch-lifts/?code=abc&state=xyz')

      expect(window.sessionStorage.getItem('watch-lifts:weights')).toBe('{}')
      expect(window.sessionStorage.getItem('watch-lifts:return-to')).toBe('pebblejs://close#')
    },
    IMPORT_TIMEOUT_MILLIS
  )
})
