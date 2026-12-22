import { describe, expect, test } from 'vite-plus/test'

/**
 * The page loads nothing of the demo until its reader opens one: the FHIR
 * server a demo runs in the page, the entry that runs an app over it and the
 * made-up records that seed it are reached only through `openDemo`'s
 * `import()`. A fault in any of them can then only reach a reader who opens
 * the demo.
 *
 * Read off the source: every module `main.tsx` loads as the page boots, through
 * this app and every workspace package it imports, each at the `source` its
 * `package.json` exports.
 */

/** This folder, from the repository root: every path below is from there. */
const APP_SOURCE = 'apps/medications/medications-web/src/'
const APP_ROOT = `${APP_SOURCE}app-root.tsx`

/** `relative`, resolved against the file or folder at `base`. */
const resolvedFrom = (base: string, relative: string): string =>
  new URL(relative, `file:///${base}`).pathname.slice(1)

/** What a glob found, keyed from the repository root where the glob keys from this folder. */
const fromRepositoryRoot = <Loaded>(
  globbed: Readonly<Record<string, Loaded>>
): ReadonlyMap<string, Loaded> =>
  new Map(Object.entries(globbed).map(([path, loaded]) => [resolvedFrom(APP_SOURCE, path), loaded]))

/** Reads each workspace source file, by its path. */
const readSource = fromRepositoryRoot(
  import.meta.glob<string>(
    ['../../../../{apps,global,slices}/**/src/**/*.{ts,tsx}', '!**/*.test.*', '!**/dist/**'],
    { query: '?raw', import: 'default' }
  )
)

interface PackageManifest {
  readonly name?: string
  readonly exports?: Readonly<Record<string, { readonly source?: string } | string>>
}

/** Each workspace package's manifest, by the package's name, with the folder it sits in. */
const workspacePackages = new Map(
  [
    ...fromRepositoryRoot(
      import.meta.glob<PackageManifest>(
        ['../../../../{apps,global,slices}/**/package.json', '!**/dist/**'],
        { eager: true, import: 'default' }
      )
    ),
  ].map(([path, manifest]) => [
    manifest.name ?? path,
    { folder: path.slice(0, -'package.json'.length), manifest },
  ])
)

/** What a module asks for as it loads: `import … from`, `export … from` and bare `import`, but no `import type`. */
const LOADED_AS_THE_MODULE_LOADS =
  /^(?:import|export)\s+(?!type\b)(?:[^'"]*?\sfrom\s+)?'([^']+)'/gmu

/** What a module asks for only when its code says so: `import(…)`. */
const LOADED_ON_REQUEST = /\bimport\(\s*'([^']+)'\s*\)/gu

const specifiersIn = async (path: string, pattern: RegExp): Promise<readonly string[]> => {
  const read = readSource.get(path)
  if (read === undefined) throw new Error(`${path} is not a workspace source file`)
  return [...(await read()).matchAll(pattern)].map(([, specifier = '']) => specifier)
}

/** The source file a workspace `specifier` names, read from its package's `exports`; `undefined` for any other package. */
const workspaceSourceFor = (specifier: string): string | undefined => {
  const [scope = '', name = '', ...subpath] = specifier.split('/')
  const workspacePackage = workspacePackages.get(`${scope}/${name}`)
  if (workspacePackage === undefined) return undefined
  const entry = workspacePackage.manifest.exports?.[['.', ...subpath].join('/')]
  if (entry === undefined || typeof entry === 'string' || entry.source === undefined) {
    throw new Error(`${specifier} has no source entry`)
  }
  return resolvedFrom(workspacePackage.folder, entry.source)
}

/** Every workspace module loaded once `path` is, itself included. */
const modulesLoadedWith = async (
  path: string,
  loaded: Set<string> = new Set()
): Promise<Set<string>> => {
  if (loaded.has(path)) return loaded
  loaded.add(path)
  if (!/\.tsx?$/u.test(path)) return loaded
  const specifiers = await specifiersIn(path, LOADED_AS_THE_MODULE_LOADS)
  await Promise.all(
    specifiers
      .map((specifier) =>
        specifier.startsWith('.') ? resolvedFrom(path, specifier) : workspaceSourceFor(specifier)
      )
      .filter((source) => source !== undefined)
      .map((source) => modulesLoadedWith(source, loaded))
  )
  return loaded
}

/** Whether the module at `path` is the in-page server's, the entry that runs an app over it, or the seed's. */
const isTheDemos = (path: string): boolean =>
  /\/fhir-r4-in-process-server\/|\/smart\/in-process|\/synthetic-data\//u.test(path)

describe('the page, before a demo is opened', () => {
  test('loads the app root and the shared SMART wiring, across packages', async () => {
    const loadedAtBoot = await modulesLoadedWith(`${APP_SOURCE}main.tsx`)

    expect(loadedAtBoot).toContain(APP_ROOT)
    expect(loadedAtBoot).toContain('slices/fhir/fhir-r4-react/src/smart/index.ts')
  })

  test('loads nothing of the demo', async () => {
    const loadedAtBoot = await modulesLoadedWith(`${APP_SOURCE}main.tsx`)

    expect([...loadedAtBoot].filter(isTheDemos)).toEqual([])
  })

  test('reaches the demo, and the server it runs on, only when the app root opens it', async () => {
    const openedOnRequest = await specifiersIn(APP_ROOT, LOADED_ON_REQUEST)
    expect(openedOnRequest).toEqual([
      '@wildflowerhealthio/synthetic-data-published-snapshot/open-demo',
    ])

    const demoEntry = workspaceSourceFor(openedOnRequest[0] ?? '')
    const loadedWithTheDemo = await modulesLoadedWith(demoEntry ?? '')
    expect(
      [...loadedWithTheDemo].some((path) => path.includes('/fhir-r4-in-process-server/'))
    ).toBe(true)
  })
})
