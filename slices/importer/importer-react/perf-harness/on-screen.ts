// What the mounted page holds, shared by the page (harnessed.tsx) and the
// harness that drives it (main.tsx).
import type { ReviewMachine } from '@wildflowerhealthio/importer-core/review'

import type { ImportActions } from '../src/use-import-machine.ts'

const onScreen: {
  /** The machine state on screen, read by the actions as the real machine reads its own. */
  state: ReviewMachine.State | undefined
  /** The actions on screen, for a choice made without the DOM. */
  actions: ImportActions | undefined
  /** The last apply's timing, written by the actions. */
  readonly lastApply: { start: number; end: number }
} = { state: undefined, actions: undefined, lastApply: { start: 0, end: 0 } }

export { onScreen }
