import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { describe, expect, test } from 'vite-plus/test'

/**
 * What an app loads by importing this package, before any demo is opened:
 * nothing of the FHIR server a demo runs in the page, or of what seeds it. A
 * fault in either can then only reach a reader who opens a demo.
 */

/** The bare specifiers the module at `path` and the relative modules it imports load. */
const bareImportsFrom = (path: string, seen: Set<string> = new Set()): Set<string> => {
  const bare = new Set<string>()
  if (seen.has(path)) return bare
  seen.add(path)
  const source = readFileSync(path, 'utf8')
  for (const [, specifier = ''] of source.matchAll(/\bfrom '([^']+)'/gu)) {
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

describe('importing smart-app-react', () => {
  const loaded = [...bareImportsFrom(resolve(dirname(fileURLToPath(import.meta.url)), 'index.ts'))]

  test('loads the SMART wiring the demo and a sign-in share', () => {
    expect(loaded).toContain('@wildflowerhealthio/fhir-r4-react/smart')
  })

  test('loads nothing a demo runs on', () => {
    expect(loaded.filter(loadsADemo)).toEqual([])
  })
})
