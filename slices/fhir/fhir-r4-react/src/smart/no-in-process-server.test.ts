import { readdirSync, readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { describe, expect, test } from 'vite-plus/test'

/**
 * The `./smart` entry, which every SMART app loads, reaches nothing of the
 * FHIR server in the page: that is `./smart/in-process`'s alone, so a fault
 * in the server can only reach a page that opens one.
 */

const SMART_FOLDER = dirname(fileURLToPath(import.meta.url))

/**
 * Every way a module names another: `… from '…'`, a bare `import '…'`, and
 * `import('…')`. A dynamic import counts like the rest: nothing the entry
 * reaches has cause to load the server at any time.
 */
const IMPORTED = /(?:\bfrom\s+|\bimport\s+|\bimport\(\s*)'([^']+)'/gu

/** The modules `path` names, itself included: each relative import followed, each bare one named. */
const modulesLoadedFrom = (path: string, seen: Set<string> = new Set()): Set<string> => {
  if (seen.has(path)) return seen
  seen.add(path)
  if (!path.startsWith('/')) return seen
  for (const [, specifier = ''] of readFileSync(path, 'utf8').matchAll(IMPORTED)) {
    modulesLoadedFrom(
      specifier.startsWith('.') ? resolve(dirname(path), specifier) : specifier,
      seen
    )
  }
  return seen
}

describe('the smart entry', () => {
  const loaded = [...modulesLoadedFrom(resolve(SMART_FOLDER, 'index.ts'))]

  test('loads the runtime a sign-in and a server in the page both run on', () => {
    expect(loaded).toContain(resolve(SMART_FOLDER, 'smart-runtime.ts'))
  })

  test('loads no module of the server in the page', () => {
    const inProcessModules = readdirSync(SMART_FOLDER)
      .filter((file) => file.startsWith('in-process') && !file.includes('.test.'))
      .map((file) => resolve(SMART_FOLDER, file))
    expect(inProcessModules).not.toEqual([])
    expect(
      loaded.filter(
        (module) => inProcessModules.includes(module) || module.includes('in-process-server')
      )
    ).toEqual([])
  })
})
