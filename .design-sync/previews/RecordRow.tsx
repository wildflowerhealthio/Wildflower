import { Chip, RecordRow, type RecordRowChoice } from '@wildflowerhealthio/react-tundraish'

type Choice = 'use' | 'create' | 'skip'

const choices: readonly RecordRowChoice<Choice>[] = [
  { value: 'use', label: 'Use Tyra Banks', tone: 'neutral' },
  { value: 'create', label: 'Save as a new record', tone: 'accent' },
  { value: 'skip', label: "Don't add", tone: 'muted' },
]

/** A record matched by identifier, its choice the suggestion's. */
export const Matched = () => (
  <RecordRow
    title="Tyra Banks"
    detail="1990-01-02 · female"
    reason="a.har · Identifier match · same as existing"
    choices={choices}
    choice="use"
    placeholder="Select…"
    onChoose={() => {}}
    choiceLabel="On import: Tyra Banks"
    action={{ label: 'Choose another existing record…', onClick: () => {} }}
  />
)

/** A record the reader changed: its chip, Reset, and an action beside it. */
export const Changed = () => (
  <RecordRow
    title="Tyra Banks"
    badge={<Chip>Changed</Chip>}
    detail="No birthDate"
    reason="a.har · New · no match"
    choices={choices.slice(1)}
    choice="skip"
    placeholder="Select…"
    onChoose={() => {}}
    choiceLabel="On import: Tyra Banks"
    onReset={() => {}}
    action={{ label: 'Use existing…', onClick: () => {} }}
  />
)
