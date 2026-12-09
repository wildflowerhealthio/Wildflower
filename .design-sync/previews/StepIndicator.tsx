import { StepIndicator } from '@wildflowerhealthio/react-tundraish'

/** The Importer's steps (slices/importer/importer-react), as its Import tab shows them. */
const importSteps = [
  { value: 'ChooseFiles', label: 'Choose files' },
  { value: 'Plan', label: 'Plan' },
  { value: 'Import', label: 'Import' },
] as const

/** On the first step: choosing the files to import. */
export const FirstStep = () => (
  <StepIndicator aria-label="Steps" steps={importSteps} current="ChooseFiles" />
)

/** Reviewing the import plan, the second step current. */
export const MiddleStep = () => <StepIndicator aria-label="Steps" steps={importSteps} current="Plan" />

/** The last step: the plan written. */
export const LastStep = () => <StepIndicator aria-label="Steps" steps={importSteps} current="Import" />
