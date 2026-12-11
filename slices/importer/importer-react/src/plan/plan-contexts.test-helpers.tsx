/* oxlint-disable react/only-export-components ---
  Test helpers, never fast-refreshed: the contexts' component and the
  functions that build and render what they hold are exported together. */
/**
 * The import plan page's two contexts, for a test that renders one of its
 * components without the page: the import's actions (`ImportActionsContext`)
 * and the `RecordSheetHost`'s `openRecord` (`OpenRecordActionContext`).
 *
 * @packageDocumentation
 */
import { render, type RenderResult } from '@testing-library/react'
import type { RecordKey } from '@wildflowerhealthio/importer-core/domain'
import type { JSX, ReactNode } from 'react'

import type { ImportActions } from '../use-import-machine.ts'
import { ImportActionsContext } from './import-actions-context.ts'
import { OpenRecordActionContext } from './open-record-action-context.ts'

/** A function the test does not expect called, named `name`: calling it throws, which fails the test. */
const unexpected = (name: string) => (): never => {
  throw new Error(`${name} was called, which the test does not expect`)
}

/** The `RecordSheetHost`'s `openRecord` for a test that opens no record's sheet. */
const unexpectedOpenRecord = unexpected('openRecord')

/**
 * The import's actions: those `given`, and every other one a function that
 * fails the test when called.
 */
const importActionsOf = (given: Partial<ImportActions> = {}): ImportActions => ({
  pickFiles: unexpected('pickFiles'),
  makeChoice: unexpected('makeChoice'),
  pickExistingRecord: unexpected('pickExistingRecord'),
  setRecordEdit: unexpected('setRecordEdit'),
  resetChoices: unexpected('resetChoices'),
  changeChoices: unexpected('changeChoices'),
  changeSettings: unexpected('changeSettings'),
  askToReadAgain: unexpected('askToReadAgain'),
  askToWrite: unexpected('askToWrite'),
  startOver: unexpected('startOver'),
  ...given,
})

/** What {@link PlanContexts} provides. */
interface PlanContextsProps {
  /** The import's actions, provided as they are: the same object on every render keeps a memoised row or card from rendering again. */
  readonly actions: ImportActions
  /** The `RecordSheetHost`'s `openRecord`, provided as it is; one that fails the test when called if none is given. */
  readonly openRecord?: (key: RecordKey.Type) => void
  readonly children: ReactNode
}

/** `children` under the import plan page's two contexts, which hold `actions` and `openRecord`. */
const PlanContexts = ({
  actions,
  openRecord = unexpectedOpenRecord,
  children,
}: PlanContextsProps): JSX.Element => (
  <ImportActionsContext value={actions}>
    <OpenRecordActionContext value={openRecord}>{children}</OpenRecordActionContext>
  </ImportActionsContext>
)

/**
 * `ui` rendered under {@link PlanContexts}, which hold the actions `actions`
 * gives (`importActionsOf`) and `openRecord`. The contexts are built once,
 * so the result's `rerender` renders again under the same actions and
 * `openRecord`.
 */
const renderInPlanContexts = (
  ui: ReactNode,
  {
    actions = {},
    openRecord,
  }: {
    readonly actions?: Partial<ImportActions>
    readonly openRecord?: (key: RecordKey.Type) => void
  } = {}
): RenderResult => {
  const providedActions = importActionsOf(actions)
  const InPlanContexts = ({ children }: { readonly children: ReactNode }): JSX.Element => (
    <PlanContexts actions={providedActions} openRecord={openRecord}>
      {children}
    </PlanContexts>
  )
  return render(ui, { wrapper: InPlanContexts })
}

export { importActionsOf, PlanContexts, renderInPlanContexts }
