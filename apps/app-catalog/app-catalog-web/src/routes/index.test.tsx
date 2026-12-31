import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createMemoryHistory, RouterProvider } from '@tanstack/react-router'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { AppCatalog, search } from '@wildflowerhealthio/app-catalog-core-js'
import { Schema } from 'effect'
import { afterEach, describe, expect, it, type MockInstance, vi } from 'vite-plus/test'

import catalogJson from '../../public/apps.json' with { type: 'json' }
import { buildRouter } from '../router.ts'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

/** The served catalog, decoded, for `search` to say what a query finds. */
const catalog = Schema.decodeUnknownSync(AppCatalog.Catalog)(catalogJson)

/** What {@link renderSiteAt} hands the test. */
interface RenderedSite {
  readonly fetchSpy: MockInstance<typeof fetch>
  readonly router: ReturnType<typeof buildRouter>
}

/**
 * Render the site at `url` under a root basepath, over a query client
 * built as `main.tsx` builds it, with every `fetch` answered `responseBody`.
 */
const renderSiteAt = (
  url: string,
  responseBody: string = JSON.stringify(catalogJson)
): RenderedSite => {
  const fetchSpy = vi
    .spyOn(globalThis, 'fetch')
    .mockImplementation(async () => new Response(responseBody))
  const router = buildRouter({
    history: createMemoryHistory({ initialEntries: [url] }),
    basepath: '/',
  })
  render(
    <QueryClientProvider client={new QueryClient()}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  )
  return { fetchSpy, router }
}

/** The names of the apps the list shows, in its order, once it shows some. */
const listedAppNames = async (): Promise<readonly string[]> =>
  (await screen.findAllByRole('heading', { level: 2 })).map(({ textContent }) => textContent)

/** The names of the catalog's apps for which `keep` holds, in file order. */
const catalogNamesWhere = (keep: (app: (typeof catalogJson)[number]) => boolean): string[] =>
  catalogJson.filter(keep).map(({ name }) => name)

/** The search field, once the catalog has loaded. */
const searchField = (): Promise<HTMLInputElement> =>
  screen.findByRole<HTMLInputElement>('searchbox', { name: 'Search' })

/** A chip's accessible name: its label, then how many apps it holds. */
const chipName = (label: string): RegExp => new RegExp(`^${label}, \\d+ apps?$`)

describe('the catalog list at /', () => {
  it('should list every app of the catalog it fetches from apps, under the page title', async () => {
    const { fetchSpy } = renderSiteAt('/')
    expect({
      names: await listedAppNames(),
      fetched: fetchSpy.mock.calls.map(([path]) => path),
      title: document.title,
    }).toEqual({
      names: catalogNamesWhere(() => true),
      fetched: ['/apps'],
      title: 'Wildflower App Catalog',
    })
  })

  it('should name each chip with its label and app count, one app or several', async () => {
    renderSiteAt('/')
    const fitnessApps = catalogNamesWhere(({ tags }) => tags.includes('fitness')).length
    const imagingApps = catalogNamesWhere(({ tags }) => tags.includes('imaging')).length
    expect([
      (await screen.findByRole('button', { name: `Fitness, ${fitnessApps} apps` })).ariaPressed,
      screen.getByRole('button', { name: `Imaging, ${imagingApps} app` }).ariaPressed,
    ]).toEqual(['false', 'false'])
  })

  it('should list only the apps carrying a tag once its chip is pressed, and put it in the URL', async () => {
    const { router } = renderSiteAt('/')
    fireEvent.click(await screen.findByRole('button', { name: chipName('Fitness') }))
    await screen.findByRole('button', { name: chipName('Fitness'), pressed: true })
    expect({
      names: await listedAppNames(),
      search: router.state.location.search,
    }).toEqual({
      names: catalogNamesWhere(({ tags }) => tags.includes('fitness')),
      search: { tag: ['fitness'] },
    })
  })

  it('should open and close the filters from the Filter button, which says how many are on', async () => {
    renderSiteAt('/?tag=fitness&tag=vitals')
    const filterButton = await screen.findByRole('button', { name: 'Filter (2 on)' })
    // What the button names, which the stylesheet shows by `data-open` on a phone.
    const filters = document.getElementById(filterButton.getAttribute('aria-controls') ?? '')
    const shown = (): readonly unknown[] => [
      filterButton.getAttribute('aria-expanded'),
      filters?.dataset['open'],
    ]
    expect(filters?.contains(screen.getByRole('button', { name: chipName('Fitness') }))).toBe(true)
    expect(shown()).toEqual(['false', 'false'])
    fireEvent.click(filterButton)
    expect(shown()).toEqual(['true', 'true'])
    fireEvent.click(filterButton)
    expect(shown()).toEqual(['false', 'false'])
  })

  it('should list only the apps of a publisher once its chip is pressed', async () => {
    renderSiteAt('/')
    fireEvent.click(await screen.findByRole('button', { name: chipName('The MITRE Corporation') }))
    await screen.findByRole('button', { name: chipName('The MITRE Corporation'), pressed: true })
    expect(await listedAppNames()).toEqual(
      catalogNamesWhere(({ publisher }) => publisher.name === 'The MITRE Corporation')
    )
  })

  it('should keep the page where it is while searching and filtering, and start an opened app at its top', async () => {
    const scrollTo = vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined)
    const { router } = renderSiteAt('/')
    const scrollsOnceSettledAt = async (inSearch: string): Promise<number> => {
      await waitFor(() => {
        expect(router.state.status).toBe('idle')
        expect(router.state.location.searchStr).toContain(inSearch)
      })
      return scrollTo.mock.calls.length
    }
    const publisher = catalog[0]?.publisher
    const field = await searchField()
    const before = await scrollsOnceSettledAt('')

    fireEvent.change(field, { target: { value: 'data' } })
    const afterTyping = await scrollsOnceSettledAt('q=data')
    fireEvent.click(screen.getByRole('button', { name: chipName('Fitness') }))
    const afterTag = await scrollsOnceSettledAt('tag=')
    fireEvent.click(screen.getByRole('button', { name: chipName(publisher?.name ?? '') }))
    const afterPublisher = await scrollsOnceSettledAt('publisher=')
    await router.navigate({ to: '/app/$id', params: { id: catalog[0]?.id ?? '' } })
    await screen.findByRole('link', { name: 'All apps' })

    expect([afterTyping, afterTag, afterPublisher]).toEqual([before, before, before])
    await waitFor(() => {
      expect(scrollTo.mock.calls.length).toBeGreaterThan(before)
      expect(scrollTo.mock.lastCall?.[0]).toMatchObject({ top: 0 })
    })
  })

  it('should show ?q= in the search field and list only the apps it finds', async () => {
    renderSiteAt('/?q=ohif')
    expect({ names: await listedAppNames(), field: (await searchField()).value }).toEqual({
      names: ['Wildflower Imaging (OHIF)'],
      field: 'ohif',
    })
  })

  it('should keep every key typed quickly in the field, and search for all of them', async () => {
    const { router } = renderSiteAt('/')
    const field = await searchField()
    for (const typed of ['o', 'oh', 'ohi', 'ohif'])
      fireEvent.change(field, { target: { value: typed } })
    const fieldRightAfterTyping = field.value
    await waitFor(() => {
      expect(router.state.location.search).toEqual({ q: 'ohif' })
    })
    expect({ fieldRightAfterTyping, field: field.value, names: await listedAppNames() }).toEqual({
      fieldRightAfterTyping: 'ohif',
      field: 'ohif',
      names: ['Wildflower Imaging (OHIF)'],
    })
  })

  it.each([
    {
      url: '/?tag=fitness',
      field: '',
      names: catalogNamesWhere(({ tags }) => tags.includes('fitness')),
    },
    {
      url: '/?tag=fitness&tag=vitals',
      field: '',
      names: catalogNamesWhere(({ tags }) => tags.includes('fitness') && tags.includes('vitals')),
    },
    { url: '/?tag=%5B%22nope%22%5D', field: '', names: catalogNamesWhere(() => true) },
    { url: '/?q=2024', field: '2024', names: search(catalog, '2024').map(({ name }) => name) },
    { url: '/?q=true', field: 'true', names: search(catalog, 'true').map(({ name }) => name) },
  ])(
    'should open a hand-written $url, ignoring what it cannot read',
    async ({ url, field, names }) => {
      renderSiteAt(url)
      const fieldValue = (await searchField()).value
      expect({
        field: fieldValue,
        names: screen.queryAllByRole('heading', { level: 2 }).map(({ textContent }) => textContent),
      }).toEqual({ field, names })
    }
  )

  it('should offer a chip to clear a selected tag no app carries', async () => {
    renderSiteAt('/?tag=pediatrics')
    const pediatricsChip = await screen.findByRole('button', {
      name: "Children's health, 0 apps",
      pressed: true,
    })
    fireEvent.click(pediatricsChip)
    expect(await listedAppNames()).toEqual(catalogNamesWhere(() => true))
  })

  it('should say when nothing matches, above a button that clears the search', async () => {
    renderSiteAt('/?q=nothing-is-called-this')
    const clearButton = await screen.findByRole('button', { name: 'Clear search and filters' })
    const message = screen.getByText('No apps match.')
    expect(
      message.compareDocumentPosition(clearButton) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy()
    fireEvent.click(clearButton)
    expect({ names: await listedAppNames(), field: (await searchField()).value }).toEqual({
      names: catalogNamesWhere(() => true),
      field: '',
    })
  })

  it.each([
    {
      document: 'not a catalog',
      responseBody: JSON.stringify([{ ...catalogJson[0], id: 'not-a-uuid' }]),
    },
    { document: 'not JSON', responseBody: '<!doctype html><title>Not found</title>' },
  ])(
    'should say at once, without retrying, when the document is $document',
    async ({ responseBody }) => {
      const { fetchSpy } = renderSiteAt('/', responseBody)
      await screen.findByRole('heading', { name: 'The catalog could not be read' })
      expect({
        message: screen.getByText(/Retry tries again\.$/).textContent,
        retry: screen.getByRole('button', { name: 'Retry' }).textContent,
        fetches: fetchSpy.mock.calls.length,
      }).toEqual({
        message:
          'The page could not fetch the catalog, or what came back is not a catalog. Retry tries again.',
        retry: 'Retry',
        fetches: 1,
      })
    }
  )
})
