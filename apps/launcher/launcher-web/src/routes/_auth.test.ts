import { QueryClient } from '@tanstack/react-query'
import { Layer } from 'effect'
// The page's renderer, which `preconnect` works through.
import 'react-dom/client'
import { expect, test } from 'vite-plus/test'

import { ServerKind } from '../session/server-kind.ts'
import { authLoader } from './_auth.tsx'

test('connects to the host of the apps’ icons before the home screen is read', () => {
  void authLoader({
    context: {
      queryClient: new QueryClient(),
      // The home screen never answers.
      runAuthed: () => new Promise(() => undefined),
      runtimeLayer: Layer.die('runtimeLayer not used by the loader'),
      awaitAuthReady: () => Promise.resolve(),
      serverKind: ServerKind.Wildflower(),
    },
  })

  expect(
    [...document.head.querySelectorAll('link[rel="preconnect"]')].map((link) =>
      link.getAttribute('href')
    )
  ).toEqual(['https://app-catalog.wildflowerhealth.io/'])
})
