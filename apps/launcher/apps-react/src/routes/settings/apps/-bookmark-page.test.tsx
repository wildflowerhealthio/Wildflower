import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { HomeScreen } from '@wildflowerhealthio/apps-core-js'
import { Option } from 'effect'
import { type ReactNode, Suspense } from 'react'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vite-plus/test'

// The root context the `useRouteContext` mock reads, and where the page navigates.
const { routeContext, navigatedTo } = vi.hoisted(() => ({
  routeContext: { runAuthed: {} },
  navigatedTo: [] as unknown[],
}))

vi.mock('@tanstack/react-router', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>()
  return {
    ...actual,
    createFileRoute: () => (config: unknown) => config,
    Link: ({ to, children }: { to?: string; children?: ReactNode }) => <a href={to}>{children}</a>,
    useNavigate: () => (target: unknown) => {
      navigatedTo.push(target)
    },
    useRouteContext: ({ select }: { select: (context: unknown) => unknown }) =>
      select(routeContext),
  }
})

import {
  homeScreenStore,
  renderWithQueryClient,
  stubCatalogAndServer,
  testRunAuthed,
} from '../../../stub-server.test-helpers.tsx'
import { BookmarkScreen } from './$id.tsx'

routeContext.runAuthed = testRunAuthed

const clinic: HomeScreen.Bookmark = {
  type: 'bookmark',
  id: 'clinic-bookmark',
  name: 'My clinic',
  subtitle: Option.none(),
  url: 'https://clinic.example/book',
}

// jsdom does not implement the native <dialog>; stub the two methods `Dialog` drives.
const originalShowModal = Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, 'showModal')
const originalClose = Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, 'close')

beforeEach(() => {
  navigatedTo.length = 0
  HTMLDialogElement.prototype.showModal = function showModal(): void {
    this.setAttribute('open', '')
  }
  HTMLDialogElement.prototype.close = function close(): void {
    this.removeAttribute('open')
    this.dispatchEvent(new Event('close'))
  }
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  for (const [key, descriptor] of [
    ['showModal', originalShowModal],
    ['close', originalClose],
  ] as const) {
    if (descriptor === undefined) Reflect.deleteProperty(HTMLDialogElement.prototype, key)
    else Object.defineProperty(HTMLDialogElement.prototype, key, descriptor)
  }
})

describe('<BookmarkScreen>', () => {
  test('goes back to Settings → Apps once a removal is saved, though the bookmark’s page has gone', async () => {
    const store = homeScreenStore(Option.some(HomeScreen.make([clinic])))
    // The write answers only after the page has shown the removal, as over a network.
    stubCatalogAndServer([], (request) =>
      request.method === 'PUT'
        ? new Promise<Response>((resolve) => {
            setTimeout(() => {
              resolve(Option.getOrThrow(store.answer(request)))
            }, 50)
          })
        : Option.getOrThrow(store.answer(request))
    )
    renderWithQueryClient(
      <Suspense fallback={null}>
        <BookmarkScreen id={clinic.id} />
      </Suspense>
    )

    fireEvent.click(await screen.findByRole('button', { name: 'Remove My clinic' }))
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Remove' }))

    await waitFor(() => {
      expect(navigatedTo).toEqual([{ to: '/settings/apps', search: { focus: 'entries' } }])
    })
    expect(store.storedHomeScreen()).toEqual(Option.some(HomeScreen.make([])))
  })
})
