import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createMemoryHistory, RouterProvider } from '@tanstack/react-router'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'

import catalogJson from '../../public/apps.json' with { type: 'json' }
import { buildRouter } from '../router.ts'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

/** Renders the site at `url`, its catalog answered as `served`, by default as committed. */
const renderSiteAt = (
  url: string,
  served: readonly unknown[] = catalogJson
): { readonly router: ReturnType<typeof buildRouter>; readonly queryClient: QueryClient } => {
  const queryClient = new QueryClient()
  vi.spyOn(globalThis, 'fetch').mockImplementation(async () => Response.json(served))
  const router = buildRouter({
    history: createMemoryHistory({ initialEntries: [url] }),
    basepath: '/',
  })
  render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  )
  return { router, queryClient }
}

/** The page's own content: the site's header and footer link to the apps and policies too. */
const inMain = (): ReturnType<typeof within> => within(screen.getByRole('main'))

const [medications] = catalogJson
if (medications === undefined) throw new Error('apps.json lists no app')

describe('an app’s page at /app/<id>', () => {
  it('should show what the catalog says of the app', async () => {
    renderSiteAt(`/app/${medications.id}`)
    expect(
      (await screen.findByRole('heading', { level: 1, name: medications.name })).textContent
    ).toBe(medications.name)
    expect(document.title).toBe('Wildflower Medications · Wildflower App Catalog')
    for (const text of [
      medications.descriptionShort,
      medications.description,
      medications.eligibilityCriteria,
      'read and search Patient demographics, for everyone on your server',
    ]) {
      expect(screen.getByText(text)).toBeTruthy()
    }
    expect(
      within(screen.getByRole('list', { name: 'Screenshots of Wildflower Medications' }))
        .getAllByRole('img')
        .map((image) => image.getAttribute('src'))
    ).toEqual(medications.screenshots)
    expect(inMain().getByRole('link', { name: 'Privacy policy' }).getAttribute('href')).toBe(
      medications.privacyPolicyUrl
    )
  })

  it('should open from the app’s name in the list, and go back to the list', async () => {
    const { router } = renderSiteAt('/')
    await screen.findByRole('main')
    fireEvent.click(await inMain().findByRole('link', { name: medications.name }))
    fireEvent.click(await screen.findByRole('link', { name: 'All apps' }))
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Wildflower App Catalog' })
    ).toBeTruthy()
    expect(router.state.location.pathname).toBe('/')
  })

  it('should tell an app that asks for nothing beyond sign-in from one whose entry doesn’t say', async () => {
    const { scopes: _scopes, ...unsaid } = medications
    renderSiteAt(`/app/${medications.id}`, [{ ...medications, scopes: ['launch', 'openid'] }])
    expect(await screen.findByText('Nothing beyond signing you in.')).toBeTruthy()
    cleanup()
    renderSiteAt(`/app/${medications.id}`, [unsaid])
    expect(await screen.findByText(/^The catalog doesn’t say\./)).toBeTruthy()
  })

  it('should read a contact’s addresses as one list', async () => {
    renderSiteAt(`/app/${medications.id}`, [
      {
        ...medications,
        contacts: [
          {
            title: 'Support',
            email: 'help@example.org',
            phone: '+1 555 0100',
            url: 'https://support.example.org/',
          },
        ],
      },
    ])
    expect((await screen.findByText(/^Support/)).textContent).toBe(
      'Support: help@example.org, +1 555 0100, support.example.org'
    )
  })

  it('should keep showing the app when reading the catalog again fails', async () => {
    const { router, queryClient } = renderSiteAt('/')
    await screen.findByRole('searchbox', { name: 'Search' })
    vi.mocked(fetch).mockImplementation(async () => new Response('not a catalog'))
    await router.navigate({ to: '/app/$id', params: { id: medications.id } })
    await waitFor(() => {
      expect(queryClient.getQueryState(['catalog', '/apps'])?.status).toBe('error')
    })
    expect(screen.getByRole('heading', { level: 1, name: medications.name })).toBeTruthy()
    expect(screen.queryByText('The catalog could not be read')).toBeNull()
  })

  it('should leave the filters open for coming Back', async () => {
    const { router } = renderSiteAt('/')
    fireEvent.click(await screen.findByRole('button', { name: 'Filter' }))
    await router.navigate({ to: '/app/$id', params: { id: medications.id } })
    await screen.findByRole('heading', { level: 1, name: medications.name })
    router.history.back()
    expect(
      (await screen.findByRole('button', { name: 'Filter' })).getAttribute('aria-expanded')
    ).toBe('true')
  })

  it('should say so when the catalog lists no app with the id', async () => {
    renderSiteAt('/app/00000000-0000-4000-8000-000000000000')
    expect(await screen.findByRole('heading', { level: 1, name: 'App not found' })).toBeTruthy()
    expect(screen.getByRole('link', { name: 'See all apps' })).toBeTruthy()
  })
})
