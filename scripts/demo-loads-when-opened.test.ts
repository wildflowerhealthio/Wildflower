import { describe, expect, test } from 'vite-plus/test'

/**
 * An app's page loads nothing of its demo until its reader opens one: the FHIR
 * server a demo runs in the page, the entry that runs an app over it and the
 * made-up records that seed it are reached only through `openDemo`'s
 * `import()`, or, for the empty server, `smart-app-react`'s. A fault in any of
 * them can then only reach a reader who opens one.
 *
 * Read off the source of every app whose root is given a demo: each module its
 * `main.tsx` loads as the page boots, through the app and every workspace
 * package it imports, each at the `source` its `package.json` exports.
 *
 * Wildflower Authorization is not a SMART app under that root: its boot opens a
 * server of its own inside the page, by the same rule.
 */

/** This folder, from the repository root: every path below is from there. */
const THIS_FOLDER = 'scripts/'

/** `relative`, resolved against the file or folder at `base`. */
const resolvedFrom = (base: string, relative: string): string =>
  new URL(relative, `file:///${base}`).pathname.slice(1)

/** What a glob found, keyed from the repository root where the glob keys from this folder. */
const fromRepositoryRoot = <Loaded>(
  globbed: Readonly<Record<string, Loaded>>
): ReadonlyMap<string, Loaded> =>
  new Map(
    Object.entries(globbed).map(([path, loaded]) => [resolvedFrom(THIS_FOLDER, path), loaded])
  )

/** Reads each workspace source file, by its path. */
const readSource = fromRepositoryRoot(
  import.meta.glob<string>(
    ['../{apps,global,slices}/**/src/**/*.{ts,tsx}', '!**/*.test.*', '!**/dist/**'],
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
        ['../{apps,global,slices}/**/package.json', '!**/dist/**'],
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

/** Whether the module at `path` is the in-page server's, or the entry's that runs an app over it. */
const isTheDemosServer = (path: string): boolean =>
  /\/fhir-r4-in-process-server\/|\/smart\/in-process/u.test(path)

/**
 * Whether the module at `path` is a demo's seed or the entry that opens a demo,
 * for the app at `appRoot`. Every module of the synthetic data is, but for the
 * Synthetic Data Loader's: it reads snapshots on any server, so its page loads
 * their reader.
 */
const isTheDemosData = (appRoot: string, path: string): boolean =>
  appRoot.startsWith('apps/synthetic-data/')
    ? /\/synthetic-data-published-snapshot\/src\/(?:demo-seed|open-demo)\./u.test(path)
    : path.includes('/synthetic-data/')

/** The root of every app that gives `SmartAppRoot` a demo to open. */
const appRootsWithADemo = (
  await Promise.all(
    [...readSource]
      .filter(([path]) => path.endsWith('/src/app-root.tsx'))
      .map(async ([path, read]) => ((await read()).includes('openDemo={') ? [path] : []))
  )
).flat()

test('finds the apps that have a demo', () => {
  expect(appRootsWithADemo).toContain('apps/medications/medications-web/src/app-root.tsx')
})

describe.each(appRootsWithADemo)('the page of %s, before its demo is opened', (appRoot) => {
  const loadedAtBoot = modulesLoadedWith(resolvedFrom(appRoot, 'main.tsx'))

  test('loads the app root and the shared SMART wiring, across packages', async () => {
    expect(await loadedAtBoot).toContain(appRoot)
    expect(await loadedAtBoot).toContain('slices/fhir/fhir-r4-react/src/smart/index.ts')
  })

  test('loads nothing of the demo', async () => {
    expect(
      [...(await loadedAtBoot)].filter(
        (path) => isTheDemosServer(path) || isTheDemosData(appRoot, path)
      )
    ).toEqual([])
  })

  test('reaches the demo, and the server it runs on, only when the app root opens it', async () => {
    const openedOnRequest = await specifiersIn(appRoot, LOADED_ON_REQUEST)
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

describe('the page of Wildflower Authorization, before a server inside it is opened', () => {
  const authorizationSource = 'apps/authorization/authorization-web/src/'
  const serverInsideThePage = [
    `${authorizationSource}in-process-authorization-server.ts`,
    `${authorizationSource}demo-access-records.ts`,
  ]

  test('loads neither its server nor the demo’s records, nor any in-page FHIR server', async () => {
    const loadedAtBoot = await modulesLoadedWith(`${authorizationSource}main.tsx`)
    expect(loadedAtBoot).toContain(`${authorizationSource}boot.ts`)
    expect(
      [...loadedAtBoot].filter(
        (path) => isTheDemosServer(path) || serverInsideThePage.includes(path)
      )
    ).toEqual([])
  })

  test('reaches both only when the boot opens a server', async () => {
    const bootSource = `${authorizationSource}boot.ts`
    const openedOnRequest = await specifiersIn(bootSource, LOADED_ON_REQUEST)
    expect(
      new Set(openedOnRequest.map((specifier) => resolvedFrom(bootSource, specifier)))
    ).toEqual(new Set(serverInsideThePage))
  })
})
