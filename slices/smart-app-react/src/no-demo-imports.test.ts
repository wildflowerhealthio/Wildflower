import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { describe, expect, test } from 'vite-plus/test'

/**
 * No module of this package loads the FHIR server that runs in the page, the
 * entry that runs an app over it, or what seeds a demo as it loads itself. The
 * empty server's one `import(…)` is of that entry, and an app's `openDemo` is
 * the only way in to a demo's seed. The walk starts at the package's index and
 * follows its own files; it does not follow imports into other packages. That
 * neither is opened until a sign-in to it comes back is
 * `smart-app-root-demo.test.tsx`'s.
 */

/** What a module loads as it loads itself: `… from '…'` and a bare `import '…'`. */
const IMPORTED = /(?:\bfrom\s+|\bimport\s+)'([^']+)'/gu

/** What a module loads only when its code says so: `import('…')`. */
const IMPORTED_ON_REQUEST = /\bimport\(\s*'([^']+)'/gu

const specifiersIn = (path: string, pattern: RegExp): readonly string[] =>
  [...readFileSync(path, 'utf8').matchAll(pattern)].map(([, specifier = '']) => specifier)

/** The module at `path` and every relative module it imports. */
const ownModulesFrom = (path: string, seen: Set<string> = new Set()): Set<string> => {
  if (seen.has(path)) return seen
  seen.add(path)
  for (const specifier of specifiersIn(path, IMPORTED)) {
    if (specifier.startsWith('.')) ownModulesFrom(resolve(dirname(path), specifier), seen)
  }
  return seen
}

/** Whether `specifier` is the in-page FHIR server, the entry that runs an app over it, or a demo's seed. */
const loadsAnInPageServer = (specifier: string): boolean =>
  !specifier.startsWith('.') && /in-process|synthetic-data/u.test(specifier)

describe('smart-app-react’s own modules', () => {
  const modules = [...ownModulesFrom(resolve(dirname(fileURLToPath(import.meta.url)), 'index.ts'))]

  test('import the SMART wiring every connection shares, and nothing an in-page server runs on', () => {
    const imported = modules.flatMap((path) => specifiersIn(path, IMPORTED))
    expect(imported).toContain('@wildflowerhealthio/fhir-r4-react/smart')
    expect(imported.filter(loadsAnInPageServer)).toEqual([])
  })

  test('load only the entry that opens the empty server on request', () => {
    expect(modules.flatMap((path) => specifiersIn(path, IMPORTED_ON_REQUEST))).toEqual([
      '@wildflowerhealthio/fhir-r4-react/smart/in-process',
    ])
  })
})
