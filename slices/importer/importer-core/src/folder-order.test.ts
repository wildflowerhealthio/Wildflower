import { globSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, posix } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'
import { describe, expect, it } from 'vite-plus/test'

/**
 * Holds the package's folders to their order: a production file outside a
 * folder imports from it only through its `index.ts`, and a file under
 * `src/<folder>/` only a folder that comes before its own; `registry.ts`
 * imports no folder, and no production file imports a test or a test
 * helper. Tests and test helpers may reach any file of any folder.
 */

/** The folder of `src/` that holds the pipeline's folders: one per step, numbered, and the folders beside them. */
const PIPELINE = 'pipeline'

/**
 * The folders of `src/` and of `src/pipeline/`, each by its path under
 * `src/`, in pipeline order: each one's production files import only from
 * the folders before it, beside `registry.ts` and other packages.
 */
const FOLDER_ORDER: readonly string[] = [
  'pipeline/1-batch',
  'pipeline/2-decode',
  'pipeline/3-place',
  'read',
  'pipeline/4-group',
  'pipeline/5-match',
  'pipeline/merging',
  'pipeline/plan',
  'pipeline/6-suggest',
  'pipeline/7-resolve',
  'pipeline/8-write',
  'state',
]

/** The files at the root of `src/` a folder may import, and that import no folder themselves. */
const ROOT_FILES = new Set(['registry.ts'])

/** The package's own name, which resolves to its index, `src/index.ts`. */
const PACKAGE_NAME = '@wildflowerhealthio/importer-core'

const srcDirectory = dirname(fileURLToPath(import.meta.url))

/** Whether `file`, a path under `src/`, is a test or a test helper, which the rules leave free. */
const isTestFile = (file: string): boolean => /\.test(?:-helpers)?\.ts$/u.test(file)

/**
 * The folder `file`, a path under `src/`, sits in, by its path under
 * `src/`: `pipeline/<folder>` for a file of a folder of `src/pipeline/`,
 * the first folder of its path for any other; undefined for a file at the
 * root.
 */
const folderOf = (file: string): string | undefined => {
  const [first, second, ...rest] = file.split('/')
  if (first === undefined || second === undefined) return undefined
  return first === PIPELINE && rest.length > 0 ? `${first}/${second}` : first
}

/**
 * The file under `src/` that `specifier`, imported by `file`, names: the
 * package's index for the package's own name, a folder's index for a
 * folder named without a file, the `.ts` file for any other path without
 * an extension; undefined for another package.
 */
const targetOf = (file: string, specifier: string): string | undefined => {
  if (specifier === PACKAGE_NAME) return 'index.ts'
  if (!specifier.startsWith('.')) return undefined
  const path = posix.normalize(posix.join(posix.dirname(file), specifier))
  if (path.endsWith('.ts')) return path
  return FOLDER_ORDER.includes(path) ? `${path}/index.ts` : `${path}.ts`
}

/**
 * Every specifier `source` imports, re-exports or loads: static, type-only,
 * side-effect and dynamic imports alike, as TypeScript reads them.
 */
const specifiersOf = (source: string): readonly string[] =>
  ts.preProcessFile(source, true, true).importedFiles.map(({ fileName }) => fileName)

/** What breaks a rule in `file`, a path under `src/`, importing `target` as `specifier`. */
const violationOfImport = (file: string, specifier: string, target: string): readonly string[] => {
  const folder = folderOf(file)
  const targetFolder = folderOf(target)
  const imports = `${file} imports ${specifier}`
  if (isTestFile(target)) return [`${imports}: a test or a test helper`]
  if (target === 'index.ts') {
    return file === 'index.ts' ? [] : [`${imports}: the package's own index`]
  }
  if (targetFolder === undefined) {
    return ROOT_FILES.has(target) ? [] : [`${imports}: not registry.ts`]
  }
  if (folder === undefined) {
    if (file !== 'index.ts') return [`${imports}: ${file} imports no folder`]
    return target === `${targetFolder}/index.ts`
      ? []
      : [`${imports}: a file of ${targetFolder}/, not its index.ts`]
  }
  if (targetFolder === folder) {
    return target === `${folder}/index.ts` ? [`${imports}: its own folder's index`] : []
  }
  return [
    ...(target === `${targetFolder}/index.ts`
      ? []
      : [`${imports}: a file of ${targetFolder}/, not its index.ts`]),
    ...(FOLDER_ORDER.includes(targetFolder) &&
    FOLDER_ORDER.indexOf(targetFolder) < FOLDER_ORDER.indexOf(folder)
      ? []
      : [`${imports}: ${targetFolder}/ does not come before ${folder}/`]),
  ]
}

/**
 * What breaks the folder rules among the imports of `file`, a path under
 * `src/` holding `source`: one line per broken rule, naming the file, what
 * it imports and the rule. None for a test or a test helper.
 */
const violationsOf = (file: string, source: string): readonly string[] => {
  if (isTestFile(file)) return []
  const folder = folderOf(file)
  if (folder !== undefined && !FOLDER_ORDER.includes(folder)) {
    return [`${file}: ${folder}/ is not in the folder order`]
  }
  return specifiersOf(source).flatMap((specifier) => {
    const target = targetOf(file, specifier)
    return target === undefined ? [] : violationOfImport(file, specifier, target)
  })
}

describe('the folder order', () => {
  it('should name every folder of src/ and of src/pipeline/, each once', () => {
    // Arrange
    const foldersOf = (directory: string): readonly string[] =>
      readdirSync(directory, { withFileTypes: true })
        .filter((entry) => entry.isDirectory())
        .map((entry) => entry.name)
    const folders = [
      ...foldersOf(srcDirectory).filter((folder) => folder !== PIPELINE),
      ...foldersOf(posix.join(srcDirectory, PIPELINE)).map((folder) => `${PIPELINE}/${folder}`),
    ]

    // Act
    const ordered = [...FOLDER_ORDER].toSorted()

    // Assert
    expect(ordered).toEqual(folders.toSorted())
  })

  it("should hold every production file under src/ to it: another folder's index only, only a folder before its own, and no test", () => {
    // Arrange
    const files = globSync('**/*.ts', { cwd: srcDirectory })

    // Act
    const violations = files.flatMap((file) =>
      violationsOf(file, readFileSync(posix.join(srcDirectory, file), 'utf8'))
    )

    // Assert
    expect({ checked: files.length > 50, violations }).toEqual({ checked: true, violations: [] })
  })
})

describe('violationsOf', () => {
  it.each([
    {
      name: "another folder's file",
      file: 'pipeline/plan/import-plan.ts',
      source: "import * as RecordKey from '../4-group/record-key.ts'\n",
      violations: [
        'pipeline/plan/import-plan.ts imports ../4-group/record-key.ts: a file of pipeline/4-group/, not its index.ts',
      ],
    },
    {
      name: 'a later folder, by its index',
      file: 'pipeline/merging/kept-record.ts',
      source: "import type { ReferenceTable } from '../7-resolve/index.ts'\n",
      violations: [
        'pipeline/merging/kept-record.ts imports ../7-resolve/index.ts: pipeline/7-resolve/ does not come before pipeline/merging/',
      ],
    },
    {
      name: "a later folder's file, re-exported",
      file: 'pipeline/3-place/index.ts',
      source: "export { recordKeyOf } from '../4-group/incoming-record.ts'\n",
      violations: [
        'pipeline/3-place/index.ts imports ../4-group/incoming-record.ts: a file of pipeline/4-group/, not its index.ts',
        'pipeline/3-place/index.ts imports ../4-group/incoming-record.ts: pipeline/4-group/ does not come before pipeline/3-place/',
      ],
    },
    {
      name: "the package's own index",
      file: 'state/review.ts',
      source: "import { resolvePlan } from '../index.ts'\n",
      violations: ["state/review.ts imports ../index.ts: the package's own index"],
    },
    {
      name: "the package's index re-exporting a folder's file",
      file: 'index.ts',
      source: "export { recordKeyOf } from './pipeline/4-group/incoming-record.ts'\n",
      violations: [
        'index.ts imports ./pipeline/4-group/incoming-record.ts: a file of pipeline/4-group/, not its index.ts',
      ],
    },
    {
      name: 'the registry importing a folder',
      file: 'registry.ts',
      source: "import type { PlacingFormat } from './pipeline/3-place/index.ts'\n",
      violations: [
        'registry.ts imports ./pipeline/3-place/index.ts: registry.ts imports no folder',
      ],
    },
    {
      name: 'another root file importing a folder',
      file: 'format-kinds.ts',
      source: "import type { RecordKey } from './pipeline/4-group/index.ts'\n",
      violations: [
        'format-kinds.ts imports ./pipeline/4-group/index.ts: format-kinds.ts imports no folder',
      ],
    },
    {
      name: 'a folder importing a root file other than the registry',
      file: 'pipeline/7-resolve/resolve-plan.ts',
      source: "import * as Memo from '../../memo.ts'\n",
      violations: ['pipeline/7-resolve/resolve-plan.ts imports ../../memo.ts: not registry.ts'],
    },
    {
      name: 'a test helper of its own folder',
      file: 'pipeline/plan/import-plan.ts',
      source: "import { samplePlan } from './import-plan.test-helpers.ts'\n",
      violations: [
        'pipeline/plan/import-plan.ts imports ./import-plan.test-helpers.ts: a test or a test helper',
      ],
    },
    {
      name: 'an index re-exporting a test helper',
      file: 'pipeline/5-match/index.ts',
      source: "export { inMemoryServer } from './in-memory-server.test-helpers.ts'\n",
      violations: [
        'pipeline/5-match/index.ts imports ./in-memory-server.test-helpers.ts: a test or a test helper',
      ],
    },
    {
      name: "its own folder's index",
      file: 'pipeline/6-suggest/plan-import.ts',
      source: "import { suggestPlan } from './index.ts'\n",
      violations: ["pipeline/6-suggest/plan-import.ts imports ./index.ts: its own folder's index"],
    },
    {
      name: "the package's own name",
      file: 'state/review.ts',
      source: "import { resolvePlan } from '@wildflowerhealthio/importer-core'\n",
      violations: [
        "state/review.ts imports @wildflowerhealthio/importer-core: the package's own index",
      ],
    },
    {
      name: 'a dynamic import of a later folder',
      file: 'pipeline/4-group/locate-references.ts',
      source: "const later = () => import('../7-resolve/index.ts')\n",
      violations: [
        'pipeline/4-group/locate-references.ts imports ../7-resolve/index.ts: pipeline/7-resolve/ does not come before pipeline/4-group/',
      ],
    },
    {
      name: "a side-effect import of another folder's file",
      file: 'pipeline/7-resolve/resolve-plan.ts',
      source: "import '../plan/import-plan.ts'\n",
      violations: [
        'pipeline/7-resolve/resolve-plan.ts imports ../plan/import-plan.ts: a file of pipeline/plan/, not its index.ts',
      ],
    },
    {
      name: 'an unextended specifier of a later folder',
      file: 'pipeline/plan/import-plan.ts',
      source: "import type { PlanTotals } from '../7-resolve'\n",
      violations: [
        'pipeline/plan/import-plan.ts imports ../7-resolve: pipeline/7-resolve/ does not come before pipeline/plan/',
      ],
    },
    {
      name: 'two imports on one line, double-quoted',
      file: 'pipeline/5-match/matcher.ts',
      source:
        'import { a } from "../plan/index.ts"; import { b } from "../4-group/record-key.ts"\n',
      violations: [
        'pipeline/5-match/matcher.ts imports ../plan/index.ts: pipeline/plan/ does not come before pipeline/5-match/',
        'pipeline/5-match/matcher.ts imports ../4-group/record-key.ts: a file of pipeline/4-group/, not its index.ts',
      ],
    },
    {
      name: 'a folder the order does not name',
      file: 'review/page.ts',
      source: "import { ImportPlan } from '../pipeline/plan/index.ts'\n",
      violations: ['review/page.ts: review/ is not in the folder order'],
    },
  ])('should report an import that breaks a rule: $name', ({ file, source, violations }) => {
    // Act
    const found = violationsOf(file, source)

    // Assert
    expect(found).toEqual(violations)
  })

  it.each([
    {
      name: "an earlier folder's index, from a nested file",
      file: 'pipeline/merging/differences-of/comparable-references.ts',
      source: "import {\n  IncomingRecord,\n} from '../../4-group/index.ts'\n",
    },
    {
      name: 'a file of its own folder',
      file: 'pipeline/7-resolve/resolve-plan.ts',
      source: "import * as KeptRecordWrites from './kept-record-writes.ts'\n",
    },
    {
      name: 'the registry, and the memo from kitchen-sink',
      file: 'state/review.ts',
      source:
        "import type { FormatSettings } from '../registry.ts'\nimport { Memo } from '@wildflowerhealthio/kitchen-sink'\n",
    },
    {
      name: "a test reaching a later folder's file",
      file: 'pipeline/4-group/record-key.test.ts',
      source: "import { planOf } from '../7-resolve/resolve-plan.test-helpers.ts'\n",
    },
    {
      name: "an earlier folder, unextended, and the package's index re-exporting it",
      file: 'index.ts',
      source:
        "export { ImportPlan } from './pipeline/plan'\nexport { formatKinds } from './registry.ts'\n",
    },
    {
      name: 'another package',
      file: 'pipeline/1-batch/claim-picks.ts',
      source: "import { Effect } from 'effect'\n",
    },
  ])('should report nothing for an import the rules allow: $name', ({ file, source }) => {
    // Act
    const found = violationsOf(file, source)

    // Assert
    expect(found).toEqual([])
  })
})
