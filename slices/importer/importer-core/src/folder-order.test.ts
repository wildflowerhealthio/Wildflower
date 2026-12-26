import { globSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, posix } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'
import { describe, expect, it } from 'vite-plus/test'

/**
 * Holds the package's folders to their order. A production file imports
 * only from folders before its own, and only through their `index.ts`;
 * folders at the same place in the order never import each other. Inside
 * a folder, files import each other directly, never through their own
 * folder's index, and a sub-folder has no index. A folder's sub-folders
 * are in an order too: a sub-folder imports, of its own folder, only the
 * sub-folders before it, and none of the folder's own files. `import-with-suggestions/`
 * names no machine, and imports no machine's folder whole. No production
 * file imports a test, a test helper,
 * `testing/` or the package's own name. Tests, test helpers and `testing/`
 * may reach any file of any folder.
 */

/**
 * The top-level folders of `src/` by their place in the order: a
 * production file imports only folders with a smaller place, so folders
 * that share a place never import each other.
 */
const FOLDER_ORDER: Readonly<Record<string, number>> = {
  formats: 0,
  domain: 1,
  merging: 2,
  planning: 3,
  review: 3,
  writing: 3,
  'import-machine': 4,
  'import-with-suggestions': 4,
}

/** The folder of `src/` that holds the test helpers several folders' tests share and the test entry, its index: never imported by production. */
const TESTING = 'testing'

/**
 * The sub-folders of each folder that has any, by their path under it, in
 * order: each imports, of its own folder, only those before it. The
 * folder's own files come after them all. For `planning/` and `review/`
 * the order is the pipeline's: a batch is read before it is planned, its
 * records are given candidates before they are suggested, and a plan is resolved
 * before it is reviewed.
 */
const SUB_FOLDER_ORDER: Readonly<Record<string, readonly string[]>> = {
  domain: ['records', 'batch', 'candidates', 'differences', 'plan'],
  planning: ['read-files', 'plan-batch/find-on-server', 'plan-batch'],
  review: ['resolve'],
}

/** The folder that runs an import with no reviewer, which names no machine. */
const WITH_NO_REVIEWER = 'import-with-suggestions'

/** The machines' names, which {@link WITH_NO_REVIEWER} never imports. */
const MACHINES: ReadonlySet<string> = new Set([
  'PlanningMachine',
  'ReviewMachine',
  'WritingMachine',
  'ImportMachine',
])

/** The folders that hold a machine, which {@link WITH_NO_REVIEWER} never imports whole. */
const MACHINE_FOLDERS: ReadonlySet<string> = new Set([
  'planning',
  'review',
  'writing',
  'import-machine',
])

/** What an import binds when it takes a whole module: a namespace, a side effect, or `export *`. */
const WHOLE_MODULE = '*'

/** The package's own name, which a production file never imports, nor any of its sub-paths. */
const PACKAGE_NAME = '@wildflowerhealthio/importer-core'

const srcDirectory = dirname(fileURLToPath(import.meta.url))

/** Whether `file`, a path under `src/`, is a test (a `*.test.ts`, or a `*.bench.ts` that Vitest's benchmark mode runs) or a test helper, which the rules leave free. */
const isTestFile = (file: string): boolean => /\.(?:test(?:-helpers)?|bench)\.ts$/u.test(file)

/** The top-level folder `file`, a path under `src/`, sits in; undefined for a file at the root. */
const folderOf = (file: string): string | undefined => {
  const [first, ...rest] = file.split('/')
  return rest.length > 0 ? first : undefined
}

/**
 * The sub-folder `file`, a path under `src/`, sits in, by its path under
 * the file's top-level folder; undefined for one of the folder's own files.
 */
const subFolderOf = (file: string): string | undefined => {
  const between = file.split('/').slice(1, -1)
  return between.length > 0 ? between.join('/') : undefined
}

/**
 * The place of `subFolder` among the sub-folders of `folder`; the
 * folder's own files, with no sub-folder, come after them all.
 */
const subFolderPlaceOf = (folder: string, subFolder: string | undefined): number => {
  const order = SUB_FOLDER_ORDER[folder] ?? []
  return subFolder === undefined ? order.length : order.indexOf(subFolder)
}

/** How a violation names `subFolder` of `folder`, or the folder's own files. */
const subFolderNameOf = (folder: string, subFolder: string | undefined): string =>
  subFolder === undefined ? `${folder}/'s own files do` : `${folder}/${subFolder}/ does`

/** The index of `folder`, a top-level folder of `src/`. */
const indexOf = (folder: string): string => `${folder}/index.ts`

/** One import of a file: what it names and the names it binds, {@link WHOLE_MODULE} for a whole module. */
interface Import {
  readonly specifier: string
  readonly names: readonly string[]
}

/** The names an import or export declaration binds from its module. */
const namesOf = (statement: ts.ImportDeclaration | ts.ExportDeclaration): readonly string[] => {
  const bindings = ts.isImportDeclaration(statement)
    ? statement.importClause?.namedBindings
    : statement.exportClause
  if (bindings === undefined) return [WHOLE_MODULE]
  if (ts.isNamespaceImport(bindings) || ts.isNamespaceExport(bindings)) return [WHOLE_MODULE]
  return bindings.elements.map((element) => (element.propertyName ?? element.name).text)
}

/** The module an `import('…')` type names, when it names one by a string literal. */
const importTypeSpecifierOf = (node: ts.ImportTypeNode): string | undefined =>
  ts.isLiteralTypeNode(node.argument) && ts.isStringLiteralLike(node.argument.literal)
    ? node.argument.literal.text
    : undefined

/** The module an `import x = require('…')` names, when it names one by a string literal. */
const importEqualsSpecifierOf = (node: ts.ImportEqualsDeclaration): string | undefined =>
  ts.isExternalModuleReference(node.moduleReference) &&
  ts.isStringLiteralLike(node.moduleReference.expression)
    ? node.moduleReference.expression.text
    : undefined

/**
 * Every import of `source`, as TypeScript reads them: static, type-only and
 * side-effect imports, re-exports, dynamic imports, `import('…')` types and
 * `import x = require('…')`.
 */
const importsOf = (source: string): readonly Import[] => {
  const found: Import[] = []
  const visit = (node: ts.Node): void => {
    if (
      (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
      node.moduleSpecifier !== undefined &&
      ts.isStringLiteral(node.moduleSpecifier)
    ) {
      found.push({ specifier: node.moduleSpecifier.text, names: namesOf(node) })
    } else if (
      ts.isCallExpression(node) &&
      node.expression.kind === ts.SyntaxKind.ImportKeyword &&
      node.arguments[0] !== undefined &&
      ts.isStringLiteralLike(node.arguments[0])
    ) {
      found.push({ specifier: node.arguments[0].text, names: [WHOLE_MODULE] })
    } else if (ts.isImportTypeNode(node)) {
      const specifier = importTypeSpecifierOf(node)
      if (specifier !== undefined) found.push({ specifier, names: [WHOLE_MODULE] })
    } else if (ts.isImportEqualsDeclaration(node)) {
      const specifier = importEqualsSpecifierOf(node)
      if (specifier !== undefined) found.push({ specifier, names: [WHOLE_MODULE] })
    }
    ts.forEachChild(node, visit)
  }
  visit(ts.createSourceFile('file.ts', source, ts.ScriptTarget.Latest, true))
  return found
}

/**
 * The file under `src/` that `specifier`, imported by `file`, names: a
 * folder's index for a folder named without a file, the `.ts` file for any
 * other path without an extension; undefined for another package.
 */
const targetOf = (file: string, specifier: string): string | undefined => {
  if (!specifier.startsWith('.')) return undefined
  const path = posix.normalize(posix.join(posix.dirname(file), specifier))
  if (path.endsWith('.ts')) return path
  return path in FOLDER_ORDER ? indexOf(path) : `${path}.ts`
}

/** What breaks a rule in `file`, a production file under `src/`, importing `target` as `imported`. */
const violationsOfImport = (file: string, imported: Import, target: string): readonly string[] => {
  const folder = folderOf(file)
  const targetFolder = folderOf(target)
  const imports = `${file} imports ${imported.specifier}`
  if (isTestFile(target)) return [`${imports}: a test or a test helper`]
  if (targetFolder === TESTING) return [`${imports}: testing/`]
  if (folder === undefined || targetFolder === undefined) return [`${imports}: not in a folder`]
  if (targetFolder === folder) {
    if (target === indexOf(folder)) return [`${imports}: its own folder's index`]
    const subFolder = subFolderOf(file)
    const targetSubFolder = subFolderOf(target)
    return subFolderPlaceOf(folder, targetSubFolder) > subFolderPlaceOf(folder, subFolder)
      ? [
          `${imports}: ${subFolderNameOf(folder, targetSubFolder)} not come before ${folder}/${subFolder ?? ''}/`,
        ]
      : []
  }
  return [
    ...(target === indexOf(targetFolder)
      ? []
      : [`${imports}: a file of ${targetFolder}/, not its index.ts`]),
    ...((FOLDER_ORDER[targetFolder] ?? Infinity) < (FOLDER_ORDER[folder] ?? -Infinity)
      ? []
      : [`${imports}: ${targetFolder}/ does not come before ${folder}/`]),
  ]
}

/**
 * What breaks the rule that the run with no reviewer names no machine, in
 * `file` importing `imported` from `target`: a machine's name, or the whole
 * of a folder that holds a machine, through which any of its names is
 * reached.
 */
const machinesNamedBy = (
  file: string,
  imported: Import,
  target: string | undefined
): readonly string[] => {
  if (folderOf(file) !== WITH_NO_REVIEWER) return []
  const targetFolder = target === undefined ? undefined : folderOf(target)
  return imported.names.flatMap((name) => {
    if (MACHINES.has(name)) return [`${file} imports ${name} from ${imported.specifier}: a machine`]
    return name === WHOLE_MODULE && targetFolder !== undefined && MACHINE_FOLDERS.has(targetFolder)
      ? [`${file} imports the whole of ${imported.specifier}: a machine's folder`]
      : []
  })
}

/**
 * What breaks the folder rules in `file`, a path under `src/` holding
 * `source`: one line per broken rule, naming the file, what it imports and
 * the rule. None for a test, a test helper or a file of `testing/`.
 */
const violationsOf = (file: string, source: string): readonly string[] => {
  const folder = folderOf(file)
  if (isTestFile(file) || folder === TESTING) return []
  if (folder === undefined) return [`${file}: not in a folder`]
  if (!(folder in FOLDER_ORDER)) return [`${file}: ${folder}/ is not in the folder order`]
  if (posix.basename(file) === 'index.ts' && file !== indexOf(folder)) {
    return [`${file}: an index in a sub-folder`]
  }
  return importsOf(source).flatMap((imported) => {
    if (imported.specifier === PACKAGE_NAME || imported.specifier.startsWith(`${PACKAGE_NAME}/`)) {
      return [`${file} imports ${imported.specifier}: the package's own name`]
    }
    const target = targetOf(file, imported.specifier)
    return [
      ...(target === undefined ? [] : violationsOfImport(file, imported, target)),
      ...machinesNamedBy(file, imported, target),
    ]
  })
}

/** The names of the folders directly under `directory`. */
const foldersOf = (directory: string): readonly string[] =>
  readdirSync(directory, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)

/** Each of `folders` beside its `subFolders`, both sorted, the folders with none left out. */
const sortedSubFolders = (
  subFoldersByFolder: Readonly<Record<string, readonly string[]>>
): readonly (readonly [string, readonly string[]])[] =>
  Object.entries(subFoldersByFolder)
    .filter(([, subFolders]) => subFolders.length > 0)
    .map(([folder, subFolders]) => [folder, [...new Set(subFolders)].toSorted()] as const)
    .toSorted(([first], [second]) => first.localeCompare(second))

describe('the folder order', () => {
  it('should name every top-level folder of src/ but testing/, and every sub-folder that holds a file', () => {
    // Arrange
    const folders = foldersOf(srcDirectory)
    const subFolders = Object.groupBy(
      globSync('**/*.ts', { cwd: srcDirectory }).filter(
        (file) => folderOf(file) !== TESTING && subFolderOf(file) !== undefined
      ),
      (file) => folderOf(file) ?? ''
    )

    // Act
    const named = {
      folders: [...Object.keys(FOLDER_ORDER), TESTING],
      subFolders: SUB_FOLDER_ORDER,
    }

    // Assert
    expect({
      folders: [...named.folders].toSorted(),
      subFolders: sortedSubFolders(named.subFolders),
    }).toEqual({
      folders: [...folders].toSorted(),
      subFolders: sortedSubFolders(
        Object.fromEntries(
          Object.entries(subFolders).map(([folder, files = []]) => [
            folder,
            files.flatMap((file) => subFolderOf(file) ?? []),
          ])
        )
      ),
    })
  })

  it('should find one index.ts in each ordered folder', () => {
    // Arrange
    const files = new Set(globSync('**/*.ts', { cwd: srcDirectory }))

    // Act
    const missing = Object.keys(FOLDER_ORDER).filter((folder) => !files.has(indexOf(folder)))

    // Assert
    expect(missing).toEqual([])
  })

  it('should hold every production file under src/ to it', () => {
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
      file: 'review/review.ts',
      source: "import type { PlannedBatch } from '../domain/plan/planned-batch.ts'\n",
      violations: [
        'review/review.ts imports ../domain/plan/planned-batch.ts: a file of domain/, not its index.ts',
      ],
    },
    {
      name: 'a later folder, by its index',
      file: 'merging/merge-sequences-by-record-merged-into.ts',
      source: "import type { PlanResolution } from '../review/index.ts'\n",
      violations: [
        'merging/merge-sequences-by-record-merged-into.ts imports ../review/index.ts: review/ does not come before merging/',
      ],
    },
    {
      name: 'a folder at the same place in the order',
      file: 'writing/writing-machine.ts',
      source: "import { ImportWrite } from '../review/index.ts'\n",
      violations: [
        'writing/writing-machine.ts imports ../review/index.ts: review/ does not come before writing/',
      ],
    },
    {
      name: 'a later sub-folder of domain/',
      file: 'domain/records/incoming-record.ts',
      source: "import * as ImportPlan from '../plan/import-plan.ts'\n",
      violations: [
        'domain/records/incoming-record.ts imports ../plan/import-plan.ts: domain/plan/ does not come before domain/records/',
      ],
    },
    {
      name: 'planning a batch, from reading its files',
      file: 'planning/read-files/read-picked-files.ts',
      source: "import { planImport } from '../plan-batch/plan-import.ts'\n",
      violations: [
        'planning/read-files/read-picked-files.ts imports ../plan-batch/plan-import.ts: planning/plan-batch/ does not come before planning/read-files/',
      ],
    },
    {
      name: 'suggesting a plan, from finding its records’ candidates',
      file: 'planning/plan-batch/find-on-server/find-candidates.ts',
      source: "import { suggestPlan } from '../suggest-plan.ts'\n",
      violations: [
        'planning/plan-batch/find-on-server/find-candidates.ts imports ../suggest-plan.ts: planning/plan-batch/ does not come before planning/plan-batch/find-on-server/',
      ],
    },
    {
      name: "a folder's own file, from its sub-folder",
      file: 'review/resolve/resolve-plan.ts',
      source: "import type { Review } from '../review.ts'\n",
      violations: [
        "review/resolve/resolve-plan.ts imports ../review.ts: review/'s own files do not come before review/resolve/",
      ],
    },
    {
      name: 'a machine, from the run with no reviewer',
      file: 'import-with-suggestions/import-with-suggestions.ts',
      source: "import { PlanningMachine, planImport } from '../planning/index.ts'\n",
      violations: [
        'import-with-suggestions/import-with-suggestions.ts imports PlanningMachine from ../planning/index.ts: a machine',
      ],
    },
    {
      name: "a machine's folder whole, from the run with no reviewer",
      file: 'import-with-suggestions/import-with-suggestions.ts',
      source: "import * as Planning from '../planning/index.ts'\n",
      violations: [
        "import-with-suggestions/import-with-suggestions.ts imports the whole of ../planning/index.ts: a machine's folder",
      ],
    },
    {
      name: "a machine's folder re-exported whole, from the run with no reviewer",
      file: 'import-with-suggestions/index.ts',
      source: "export * from '../review/index.ts'\n",
      violations: [
        "import-with-suggestions/index.ts imports the whole of ../review/index.ts: a machine's folder",
      ],
    },
    {
      name: 'a test helper',
      file: 'review/review.ts',
      source: "import { planOf } from '../testing/resolve-plan.test-helpers.ts'\n",
      violations: [
        'review/review.ts imports ../testing/resolve-plan.test-helpers.ts: a test or a test helper',
      ],
    },
    {
      name: 'a file of testing/',
      file: 'planning/planning-machine.ts',
      source: "import { sample } from '../testing/sample.ts'\n",
      violations: ['planning/planning-machine.ts imports ../testing/sample.ts: testing/'],
    },
    {
      name: "a test helper of its own folder, re-exported by the folder's index",
      file: 'import-machine/index.ts',
      source: "export { importOf } from './import-state.test-helpers.ts'\n",
      violations: [
        'import-machine/index.ts imports ./import-state.test-helpers.ts: a test or a test helper',
      ],
    },
    {
      name: "its own folder's index",
      file: 'planning/plan-batch/plan-import.ts',
      source: "import { suggestPlan } from '../index.ts'\n",
      violations: [
        "planning/plan-batch/plan-import.ts imports ../index.ts: its own folder's index",
      ],
    },
    {
      name: "the package's own name",
      file: 'review/review.ts',
      source: "import { ImportPlan } from '@wildflowerhealthio/importer-core/domain'\n",
      violations: [
        "review/review.ts imports @wildflowerhealthio/importer-core/domain: the package's own name",
      ],
    },
    {
      name: 'a dynamic import of a later folder',
      file: 'domain/plan/import-plan.ts',
      source: "const later = () => import('../../review/index.ts')\n",
      violations: [
        'domain/plan/import-plan.ts imports ../../review/index.ts: review/ does not come before domain/',
      ],
    },
    {
      name: "an import('…') type of a later folder",
      file: 'domain/plan/import-plan.ts',
      source: "type Review = import('../../review/index.ts').Review\n",
      violations: [
        'domain/plan/import-plan.ts imports ../../review/index.ts: review/ does not come before domain/',
      ],
    },
    {
      name: "an import x = require('…') of a later folder",
      file: 'domain/plan/import-plan.ts',
      source: "import review = require('../../review/index.ts')\n",
      violations: [
        'domain/plan/import-plan.ts imports ../../review/index.ts: review/ does not come before domain/',
      ],
    },
    {
      name: 'an unextended specifier of a later folder',
      file: 'formats/registry.ts',
      source: "import type { PlacingFormat } from '../planning'\n",
      violations: [
        'formats/registry.ts imports ../planning: planning/ does not come before formats/',
      ],
    },
    {
      name: 'an index in a sub-folder',
      file: 'review/resolve/index.ts',
      source: "export { resolvePlan } from './resolve-plan.ts'\n",
      violations: ['review/resolve/index.ts: an index in a sub-folder'],
    },
    {
      name: 'a production file at the root of src/',
      file: 'index.ts',
      source: "export * from './domain/index.ts'\n",
      violations: ['index.ts: not in a folder'],
    },
    {
      name: 'a folder the order does not name',
      file: 'pipeline/plan/import-plan.ts',
      source: "import { RecordKey } from '../../domain/index.ts'\n",
      violations: ['pipeline/plan/import-plan.ts: pipeline/ is not in the folder order'],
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
      file: 'review/resolve/resolve-plan.ts',
      source: "import {\n  ImportPlan,\n  type PlannedBatch,\n} from '../../domain/index.ts'\n",
    },
    {
      name: 'a file of its own folder, in a sub-folder',
      file: 'review/review.ts',
      source: "import { resolvePlan } from './resolve/resolve-plan.ts'\n",
    },
    {
      name: 'an earlier sub-folder of domain/',
      file: 'domain/plan/import-plan.ts',
      source: "import * as RecordKey from '../records/record-key.ts'\n",
    },
    {
      name: 'finding records’ candidates, from planning a batch',
      file: 'planning/plan-batch/plan-import.ts',
      source: "import type * as FindCandidates from './find-on-server/find-candidates.ts'\n",
    },
    {
      name: "each of a folder's sub-folders, from its own file",
      file: 'planning/planning-machine.ts',
      source:
        "import { readPickedFiles } from './read-files/read-picked-files.ts'\nimport { planImport } from './plan-batch/plan-import.ts'\n",
    },
    {
      name: "the review's step function, from the run with no reviewer",
      file: 'import-with-suggestions/import-with-suggestions.ts',
      source: "import { ImportWrite, resolvePlan } from '../review/index.ts'\n",
    },
    {
      name: 'a shared folder whole, from the run with no reviewer',
      file: 'import-with-suggestions/import-with-suggestions.ts',
      source: "import * as Domain from '../domain/index.ts'\n",
    },
    {
      name: "a test reaching a later folder's file",
      file: 'domain/records/record-key.test.ts',
      source: "import { planOf } from '../../testing/resolve-plan.test-helpers.ts'\n",
    },
    {
      name: 'the test entry, collecting a test helper',
      file: 'testing/index.ts',
      source: "export { planOf } from './resolve-plan.test-helpers.ts'\n",
    },
    {
      name: 'another package',
      file: 'planning/read-files/claim-picks.ts',
      source: "import { Effect } from 'effect'\n",
    },
  ])('should report nothing for an import the rules allow: $name', ({ file, source }) => {
    // Act
    const found = violationsOf(file, source)

    // Assert
    expect(found).toEqual([])
  })
})
