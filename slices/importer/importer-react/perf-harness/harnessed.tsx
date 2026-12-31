// The import plan page as the harness mounts it: the real ImportPlanPage under
// the real ImportActionsProvider, its actions wired to ReviewMachine.apply plus
// a state set, both within the event's handler. The screen's own path from a
// choice to the page (the event delivered to the import machine, its apply,
// and ImporterScreen and ReviewedPlan rendering again on its notification) is
// in no timing.
import { RequestedSettings } from '@wildflowerhealthio/importer-core/domain'
import { SettingsStatus } from '@wildflowerhealthio/importer-core/import-machine'
import { ReviewMachine } from '@wildflowerhealthio/importer-core/review'
import { Option } from 'effect'
import { type JSX, useLayoutEffect, useMemo, useState } from 'react'

import { ImportActionsProvider } from '../src/plan/import-actions-provider.tsx'
import { ImportPlanPage } from '../src/plan/import-plan-page.tsx'
import { WriteInFlightContext } from '../src/plan/write-in-flight-context.ts'
import {
  type ChoiceChangeEvent,
  choiceActionsOf,
  type ImportActions,
} from '../src/use-import-machine.ts'
import { onScreen } from './on-screen.ts'

const notInHarness = (name: string) => (): never => {
  throw new Error(`${name} is not wired in the harness`)
}

/** The page's actions: each event applied to the state on screen, timed, and the outcome shown by `show`. */
const actionsOf = (show: (state: ReviewMachine.State) => void): ImportActions => {
  const step = (event: ReviewMachine.Event): void => {
    const before = onScreen.state
    if (before === undefined) return
    onScreen.lastApply.start = performance.now()
    const outcome = ReviewMachine.apply({ state: before, event })
    onScreen.lastApply.end = performance.now()
    if (outcome._tag === 'Continues') {
      onScreen.state = outcome.destination
      show(outcome.destination)
    }
  }
  const changeChoices = (change: ChoiceChangeEvent): Promise<'Changed'> => {
    step(change)
    return Promise.resolve('Changed')
  }
  return {
    pickFiles: notInHarness('pickFiles'),
    ...choiceActionsOf(changeChoices),
    changeChoices,
    combineIncomingRecords: (combination) =>
      changeChoices(ReviewMachine.Event.IncomingRecordsCombined(combination)),
    answerSamePersonQuestion: (answer) =>
      changeChoices(ReviewMachine.Event.SamePersonAnswered(answer)),
    takeBackSamePersonAnswer: notInHarness('takeBackSamePersonAnswer'),
    setRecordEdit: (key, edit) => step(ReviewMachine.Event.RecordEditSet({ key, edit })),
    changeSettings: notInHarness('changeSettings'),
    askToReadAgain: notInHarness('askToReadAgain'),
    askToWrite: notInHarness('askToWrite'),
    startOver: notInHarness('startOver'),
  }
}

const SETTINGS_APPLIED = SettingsStatus.Applied()

/** The page over `initial`; tells `onCommit` when each state it shows has committed. */
const Harnessed = ({
  initial,
  onCommit,
}: {
  readonly initial: ReviewMachine.State
  readonly onCommit: (at: number) => void
}): JSX.Element => {
  const [state, setState] = useState(initial)
  const actions = useMemo(() => actionsOf(setState), [])
  useLayoutEffect(() => {
    onScreen.state = state
    onScreen.actions = actions
    onCommit(performance.now())
  }, [state, actions, onCommit])
  return (
    <ImportActionsProvider actions={actions} reviewMachineState={state}>
      <WriteInFlightContext value={false}>
        <ImportPlanPage
          review={state.review}
          writeFailure={Option.none()}
          requestedSettings={RequestedSettings.empty}
          settingsStatus={SETTINGS_APPLIED}
          choicesNotCarriedOver={state.choicesNotCarriedOver.length}
          editsNotCarriedOver={state.editsNotCarriedOver.length}
        />
      </WriteInFlightContext>
    </ImportActionsProvider>
  )
}

export { Harnessed }
