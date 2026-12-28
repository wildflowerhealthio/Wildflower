import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createMemoryHistory, RouterProvider } from '@tanstack/react-router'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, type MockInstance, vi } from 'vite-plus/test'

import catalogJson from '../../public/apps.json' with { type: 'json' }
import { buildRouter } from '../router.ts'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

/**
 * Render the site at `url` under a root basepath, over a retry-free client
 * (a failed fetch fails at once), with every `fetch` answered `body` as
 * JSON. Returns the fetch spy.
 */
const renderSiteAt = (url: string, body: unknown): MockInstance<typeof fetch> => {
  const fetchSpy = vi
    .spyOn(globalThis, 'fetch')
    .mockImplementation(async () => new Response(JSON.stringify(body)))
  const router = buildRouter({
    history: createMemoryHistory({ initialEntries: [url] }),
    basepath: '/',
  })
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  )
  return fetchSpy
}

/** The names of the apps the list shows, in its order. */
const listedAppNames = async (): Promise<readonly string[]> =>
  (await screen.findAllByRole('heading', { level: 2 })).map(({ textContent }) => textContent)

describe('the catalog list at /', () => {
  it('should list every app of the catalog it fetches from apps, under the page title', async () => {
    const fetchSpy = renderSiteAt('/', catalogJson)
    expect({
      names: await listedAppNames(),
      fetched: fetchSpy.mock.calls.map(([path]) => path),
      title: document.title,
    }).toEqual({
      names: catalogJson.map(({ name }) => name),
      fetched: ['/apps'],
      title: 'Wildflower App Catalog',
    })
  })

  it('should list only the apps carrying a tag once its chip is pressed', async () => {
    renderSiteAt('/', catalogJson)
    const fitnessChip = await screen.findByRole('button', { name: /^Fitness \d+$/ })
    fireEvent.click(fitnessChip)
    await screen.findByRole('button', { name: /^Fitness \d+$/, pressed: true })
    expect(await listedAppNames()).toEqual(
      catalogJson.filter(({ tags }) => tags.includes('fitness')).map(({ name }) => name)
    )
  })

  it('should show ?q= in the search field and list only the apps it finds', async () => {
    renderSiteAt('/?q=ohif', catalogJson)
    expect({
      names: await listedAppNames(),
      field: screen.getByRole<HTMLInputElement>('searchbox', { name: 'Search' }).value,
    }).toEqual({
      names: ['Wildflower Imaging (OHIF)'],
      field: 'ohif',
    })
  })

  it('should say when nothing matches, above a button that clears the search', async () => {
    renderSiteAt('/?q=nothing-is-called-this', catalogJson)
    const clearButton = await screen.findByRole('button', { name: 'Clear search and filters' })
    expect(clearButton.previousElementSibling?.textContent).toBe('No apps match.')
    fireEvent.click(clearButton)
    expect({
      names: await listedAppNames(),
      field: screen.getByRole<HTMLInputElement>('searchbox', { name: 'Search' }).value,
    }).toEqual({
      names: catalogJson.map(({ name }) => name),
      field: '',
    })
  })

  it('should show why, rather than a list, when the document is not a catalog', async () => {
    renderSiteAt('/', [{ ...catalogJson[0], id: 'not-a-uuid' }])
    const errorHeading = await screen.findByRole('heading', {
      name: 'The catalog could not be loaded',
    })
    expect({
      heading: errorHeading.textContent,
      namesTheFault: screen.getByText(/not-a-uuid/).textContent.includes('UUID'),
      retry: screen.getByRole('button', { name: 'Retry' }).textContent,
    }).toEqual({
      heading: 'The catalog could not be loaded',
      namesTheFault: true,
      retry: 'Retry',
    })
  })
})
