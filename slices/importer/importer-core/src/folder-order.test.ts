import { globSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, posix } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vite-plus/test'

/**
 * Holds the package's folders to their order: a production file under
 * `src/<folder>/` imports another folder only through its `index.ts`, and
 * only a folder that comes before its own. Tests and test helpers may reach
 * any file of any folder.
 */

/**
 * The folders of `src/`, in pipeline order: each one's production files
 * import only from the folders before it, beside `registry.ts`, `memo.ts`
 * and other packages.
 */
const FOLDER_ORDER: readonly string[] = [
  'batch',
  'place',
  'decode',
  'read',
  'group',
  'match',
  'merging',
  'plan',
  'suggest',
  'resolve',
  'write',
  'state',
]

/** The files at the root of `src/` a folder may import: the package's index is not one. */
const ROOT_FILES = new Set(['registry.ts', 'memo.ts'])

const srcDirectory = dirname(fileURLToPath(import.meta.url))

/** Whether `file`, a path under `src/`, is a test or a test helper, which the rules leave free. */
const isTestFile = (file: string): boolean => /\.test(?:-helpers)?\.ts$/u.test(file)

/** The relative specifiers `source` imports or re-exports from, each `from '…'`. */
const relativeSpecifiersOf = (source: string): readonly string[] =>
  Array.from(
    source.matchAll(/^\s*(?:import|export)\b[^'";]*?\bfrom\s*'(\.{1,2}\/[^']+)'/gmu),
    ([, specifier]) => specifier ?? ''
  )

/** The folder `file`, a path under `src/`, sits in; undefined for a file at the root. */
const folderOf = (file: string): string | undefined =>
  file.includes('/') ? file.slice(0, file.indexOf('/')) : undefined

/**
 * What breaks the folder rules among the imports of `file`, a path under
 * `src/` holding `source`: one line per import, naming the file, what it
 * imports and the rule it breaks. None for a test, a test helper or a file
 * at the root of `src/`.
 */
const violationsOf = (file: string, source: string): readonly string[] => {
  const folder = folderOf(file)
  if (folder === undefined || isTestFile(file)) return []
  const position = FOLDER_ORDER.indexOf(folder)
  if (position === -1) return [`${file}: ${folder}/ is not in the folder order`]
  return relativeSpecifiersOf(source).flatMap((specifier) => {
    const target = posix.normalize(posix.join(posix.dirname(file), specifier))
    const targetFolder = folderOf(target)
    if (targetFolder === folder) return []
    if (targetFolder === undefined) {
      return ROOT_FILES.has(target) ? [] : [`${file} imports ${specifier}: the package's own index`]
    }
    const targetPosition = FOLDER_ORDER.indexOf(targetFolder)
    return [
      ...(target === `${targetFolder}/index.ts`
        ? []
        : [`${file} imports ${specifier}: a file of ${targetFolder}/, not its index.ts`]),
      ...(targetPosition !== -1 && targetPosition < position
        ? []
        : [`${file} imports ${specifier}: ${targetFolder}/ does not come before ${folder}/`]),
    ]
  })
}

describe('the folder order', () => {
  it('should name every folder of src/, each once', () => {
    // Arrange
    const folders = readdirSync(srcDirectory, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)

    // Act
    const ordered = [...FOLDER_ORDER].toSorted()

    // Assert
    expect(ordered).toEqual(folders.toSorted())
  })

  it("should hold every production file under src/ to it: another folder's index only, and only a folder before its own", () => {
    // Arrange
    const files = globSync('*/**/*.ts', { cwd: srcDirectory })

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
      file: 'plan/import-plan.ts',
      source: "import * as RecordKey from '../group/record-key.ts'\n",
      violations: [
        'plan/import-plan.ts imports ../group/record-key.ts: a file of group/, not its index.ts',
      ],
    },
    {
      name: 'a later folder, by its index',
      file: 'merging/kept-record.ts',
      source: "import type { ReferenceTable } from '../resolve/index.ts'\n",
      violations: [
        'merging/kept-record.ts imports ../resolve/index.ts: resolve/ does not come before merging/',
      ],
    },
    {
      name: "a later folder's file, re-exported",
      file: 'place/index.ts',
      source: "export { recordKeyOf } from '../group/incoming-record.ts'\n",
      violations: [
        'place/index.ts imports ../group/incoming-record.ts: a file of group/, not its index.ts',
        'place/index.ts imports ../group/incoming-record.ts: group/ does not come before place/',
      ],
    },
    {
      name: "the package's own index",
      file: 'state/review.ts',
      source: "import { resolvePlan } from '../index.ts'\n",
      violations: ["state/review.ts imports ../index.ts: the package's own index"],
    },
    {
      name: 'a folder the order does not name',
      file: 'review/page.ts',
      source: "import { ImportPlan } from '../plan/index.ts'\n",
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
      file: 'merging/differences-of/comparable-references.ts',
      source: "import {\n  IncomingRecord,\n} from '../../group/index.ts'\n",
    },
    {
      name: 'a file of its own folder',
      file: 'resolve/resolve-plan.ts',
      source: "import * as KeptRecordWrites from './kept-record-writes.ts'\n",
    },
    {
      name: 'the registry and the memo',
      file: 'state/review.ts',
      source:
        "import type { FormatSettings } from '../registry.ts'\nimport * as Memo from '../memo.ts'\n",
    },
    {
      name: "a test reaching a later folder's file",
      file: 'group/record-key.test.ts',
      source: "import { planOf } from '../resolve/resolve-plan.test-helpers.ts'\n",
    },
    {
      name: 'another package',
      file: 'batch/claim-picks.ts',
      source: "import { Effect } from 'effect'\n",
    },
  ])('should report nothing for an import the rules allow: $name', ({ file, source }) => {
    // Act
    const found = violationsOf(file, source)

    // Assert
    expect(found).toEqual([])
  })
})
