import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { describe, expect, test } from 'vite-plus/test'

/**
 * No module of this package imports the FHIR server a demo runs in the page,
 * the entry that runs an app over it, or what seeds it: an app's `openDemo`
 * is their only way in. The walk starts at the package's index and follows
 * its own files; it does not follow imports into other packages. That
 * `openDemo` is not called until a sign-in to the server inside the page
 * comes back is `smart-app-root-demo.test.tsx`'s.
 */

/**
 * Every way a module names another: `… from '…'`, a bare `import '…'`, and
 * `import('…')`. A dynamic import counts like the rest, since nothing in this
 * package has cause to load a demo at any time.
 */
const IMPORTED = /(?:\bfrom\s+|\bimport\s+|\bimport\(\s*)'([^']+)'/gu

/** The bare specifiers the module at `path` and the relative modules it imports name. */
const bareImportsFrom = (path: string, seen: Set<string> = new Set()): Set<string> => {
  const bare = new Set<string>()
  if (seen.has(path)) return bare
  seen.add(path)
  const source = readFileSync(path, 'utf8')
  for (const [, specifier = ''] of source.matchAll(IMPORTED)) {
    if (specifier.startsWith('.')) {
      for (const nested of bareImportsFrom(resolve(dirname(path), specifier), seen)) {
        bare.add(nested)
      }
    } else {
      bare.add(specifier)
    }
  }
  return bare
}

/** Whether `specifier` is the in-page FHIR server, the entry that runs an app over it, or its seed. */
const loadsADemo = (specifier: string): boolean => /in-process|synthetic-data/u.test(specifier)

describe('smart-app-react’s own modules', () => {
  const loaded = [...bareImportsFrom(resolve(dirname(fileURLToPath(import.meta.url)), 'index.ts'))]

  test('import the SMART wiring the demo and a sign-in share', () => {
    expect(loaded).toContain('@wildflowerhealthio/fhir-r4-react/smart')
  })

  test('import nothing a demo runs on', () => {
    expect(loaded.filter(loadsADemo)).toEqual([])
  })
})
