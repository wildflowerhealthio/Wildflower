import { cn } from '@wildflowerhealthio/react-kitchen-sink'
import { TextField } from '@wildflowerhealthio/react-tundraish'
import { StrongLifts5x5, TrainingPlanDefinition } from '@wildflowerhealthio/strength-core'
import { Either, Option } from 'effect'
import type { JSX, SubmitEvent } from 'react'
import { useEffect, useRef, useState } from 'react'

import { problemDescription } from '../form/problem-description.tsx'
import { PROBLEM_LINE_ATTRIBUTE } from '../form/problem-line.tsx'
import { useFormState } from '../form/use-form-state.ts'
import { DayRow } from './day-row.tsx'
import { DraftPath, type DraftProblems } from './draft-problems.ts'
import {
  draftFromTrainingPlanDefinition,
  emptyDraft,
  newDayDraft,
  newExerciseDraft,
  typingNameOf,
  withExerciseChanged,
  withNameEntered,
  type DayDraft,
  type ExerciseChange,
  type NameBeingTyped,
  type TrainingPlanDefinitionDraft,
} from './training-plan-definition-draft.ts'
import { trainingPlanDefinitionFromDraft } from './training-plan-definition-from-draft.ts'
import styles from './training-plan-definition-editor.module.css'

interface TrainingPlanDefinitionEditorProps {
  /**
   * The training plan definition to edit, as stored now — or `null` to create
   * one from an empty form. The form is seeded from it once; see the remarks
   * for when it changes.
   */
  readonly current: TrainingPlanDefinition.Type | null
  /**
   * The id a training plan definition created here (from the empty form or the
   * template) is stored under, minted by the app; an edit of `current` keeps
   * `current.id`.
   */
  readonly newPlanDefinitionId: string
  /** Called with the training plan definition made from the form, once it saves without a problem. */
  readonly onSave: (trainingPlanDefinition: TrainingPlanDefinition.Type) => void
  /** Called when the person abandons the edit; no cancel action is shown without it. */
  readonly onCancel?: () => void
  /** A write is under way: the whole form is disabled until it settles. */
  readonly pending?: boolean
}

/** What the form was seeded from: the training plan definition as it was then, and the draft made of it. */
interface Seed {
  readonly trainingPlanDefinition: TrainingPlanDefinition.Type | null
  readonly draft: TrainingPlanDefinitionDraft
}

/** The form's seed from `trainingPlanDefinition`, or the empty form's from `null`. */
const seedOf = (trainingPlanDefinition: TrainingPlanDefinition.Type | null): Seed => ({
  trainingPlanDefinition,
  draft:
    trainingPlanDefinition === null
      ? emptyDraft
      : draftFromTrainingPlanDefinition(trainingPlanDefinition),
})

/**
 * Whether `current` is still what `seed` was made from: both none, or one
 * stored program as it stands (`TrainingPlanDefinition.isSameStoredProgram`).
 */
const isSeedOf = (seed: Seed, current: TrainingPlanDefinition.Type | null): boolean =>
  seed.trainingPlanDefinition === null || current === null
    ? seed.trainingPlanDefinition === current
    : TrainingPlanDefinition.isSameStoredProgram({
        firstTrainingPlanDefinition: seed.trainingPlanDefinition,
        laterTrainingPlanDefinition: current,
      })

/** No problems — what the form shows before its first save attempt. */
const NO_PROBLEMS: DraftProblems = new Map()

/** How a day is named in its actions' labels, even before it has a label. */
const dayNameOf = (dayDraft: DayDraft, index: number): string =>
  dayDraft.label.trim() === '' ? `day ${index + 1}` : `day ${dayDraft.label.trim()}`

/**
 * The **training plan definition editor**: create a training plan definition
 * or edit one — its title, and its days in cycle order, each with its label
 * and its exercises (definitions): name, sets × reps and the progression rule
 * that moves its load — or, for a new one, start from the StrongLifts 5×5
 * template.
 *
 * @remarks
 * Every field is text until "Save" makes the form level by level, as
 * `strength-core` makes a training plan definition (see
 * `trainingPlanDefinitionFromDraft`): each exercise row, each day, then the
 * whole. The first save that finds a problem shows each one under the field
 * its make's issue path names, with a `role="alert"` line counting them, and
 * each such save moves focus to the first, which scrolls it into view;
 * from then on the problems track the form as it is corrected; `onSave` only
 * ever receives a made `TrainingPlanDefinition.Type`.
 *
 * An exercise on several days is a row on each, and is defined alike on each:
 * a change to one row is made to the others (`withExerciseChanged`). A new row
 * named like an exercise takes its definition once the name is entered, which
 * is when focus leaves the row's field or the form is saved
 * (`withNameEntered`); one already defined otherwise is refused, under the
 * later row (`TrainingPlanDefinition.make`). An exercise keeps its id when
 * renamed; a new row's id is its name's slug, so a new row named like an
 * existing exercise is that exercise.
 *
 * Loads are not set here: they are the lifter's, on their `ExerciseRequest`s.
 * Start (or restart) the saved training plan definition through
 * `StartTrainingPlanDefinitionView`, which asks a starting load for every
 * exercise — the lifter's current loads offered for the ones they already
 * lift.
 *
 * `current` seeds the form on mount, and an edit is saved under its id, so a
 * save replaces it. When `current` stops being what the form was seeded from
 * — the program changed elsewhere, and the record was read again — a form
 * not yet edited seeds itself again from it; an edited one refuses to save,
 * says why above the buttons and offers to load the changed program,
 * dropping the edit, so a stale form never overwrites a newer program. While
 * `pending`, the form sits in a disabled `<fieldset>`.
 */
const TrainingPlanDefinitionEditor = ({
  current,
  newPlanDefinitionId,
  onSave,
  onCancel,
  pending = false,
}: TrainingPlanDefinitionEditorProps): JSX.Element => {
  const [seed, setSeed] = useState(() => seedOf(current))
  const form = useFormState<TrainingPlanDefinitionDraft>(() => seed.draft)
  const [saveAttempted, setSaveAttempted] = useState(false)
  const [refusedSaves, setRefusedSaves] = useState(0)
  const [nameBeingTyped, setNameBeingTyped] = useState<Option.Option<NameBeingTyped>>(Option.none())
  const formRef = useRef<HTMLFormElement>(null)
  // Once the problems of a refused save are on the page.
  useEffect(() => {
    if (refusedSaves === 0) return
    formRef.current?.querySelector<HTMLElement>(`[${PROBLEM_LINE_ATTRIBUTE}]`)?.focus()
  }, [refusedSaves])
  const edited = form.value !== seed.draft
  const seedOutdated = !isSeedOf(seed, current)
  const seedAgain = (): void => {
    const nextSeed = seedOf(current)
    setSeed(nextSeed)
    form.replace(nextSeed.draft)
    setSaveAttempted(false)
    setNameBeingTyped(Option.none())
  }
  // An untouched form follows the program as it is stored now.
  if (seedOutdated && !edited) seedAgain()
  const planDefinitionId = seed.trainingPlanDefinition?.id ?? newPlanDefinitionId
  const made = trainingPlanDefinitionFromDraft({ draft: form.value, planDefinitionId })
  const shownProblems: DraftProblems = saveAttempted
    ? Either.match(made, { onLeft: (problems) => problems, onRight: () => NO_PROBLEMS })
    : NO_PROBLEMS

  const changeExercise = (exerciseKey: string, change: ExerciseChange): void => {
    if (change.name !== undefined)
      setNameBeingTyped(typingNameOf({ nameBeingTyped, draft: form.value, exerciseKey }))
    form.update((draft) => withExerciseChanged(draft, { exerciseKey, change }))
  }
  /** `draft` with the name being typed entered, if one is. */
  const withTypedNameEntered = (draft: TrainingPlanDefinitionDraft): TrainingPlanDefinitionDraft =>
    Option.match(nameBeingTyped, {
      onNone: () => draft,
      onSome: (typed) => withNameEntered(draft, typed),
    })
  const enterName = (): void => {
    form.update(withTypedNameEntered)
    setNameBeingTyped(Option.none())
  }

  const save = (event: SubmitEvent<HTMLFormElement>): void => {
    event.preventDefault()
    if (seedOutdated) return
    setSaveAttempted(true)
    // Enter saves from inside a name still being typed.
    enterName()
    const madeToSave = trainingPlanDefinitionFromDraft({
      draft: withTypedNameEntered(form.value),
      planDefinitionId,
    })
    Either.match(madeToSave, {
      onLeft: () => {
        setRefusedSaves((earlierRefusedSaves) => earlierRefusedSaves + 1)
      },
      onRight: onSave,
    })
  }

  return (
    <form
      ref={formRef}
      className={styles['training-plan-definition-editor']}
      noValidate
      onSubmit={save}
    >
      <fieldset className={styles['training-plan-definition-editor__body']} disabled={pending}>
        <div className={styles['training-plan-definition-editor__title-row']}>
          <TextField
            label="Title"
            value={form.value.title}
            onChange={(title) => {
              form.set('title', title)
            }}
            autoCapitalize="words"
            description={problemDescription(shownProblems.get(DraftPath.title))}
          />
          {seed.trainingPlanDefinition === null ? (
            <button
              type="button"
              className="button-2 outline"
              onClick={() => {
                form.replace(
                  draftFromTrainingPlanDefinition(
                    StrongLifts5x5.trainingPlanDefinition(planDefinitionId)
                  )
                )
              }}
            >
              Start from StrongLifts 5×5
            </button>
          ) : null}
        </div>

        <section className={styles['training-plan-definition-editor__section']}>
          <h2
            className={cn(
              'text-heading-6',
              styles['training-plan-definition-editor__section-heading']
            )}
          >
            Days
          </h2>
          {problemDescription(shownProblems.get(DraftPath.days))}
          {form.list('days').map((day, index) => (
            <DayRow
              key={day.value.key}
              day={day}
              legend={`Day ${index + 1}`}
              dayName={dayNameOf(day.value, index)}
              problems={shownProblems}
              onChangeExercise={changeExercise}
              onExerciseFieldLeft={enterName}
              onAddExercise={() => {
                day.list('exercises').add(newExerciseDraft(form.value))
              }}
              onRemove={() => {
                form.list('days').remove(index)
              }}
            />
          ))}
          <div>
            <button
              type="button"
              className="button-3 outline"
              onClick={() => {
                form.list('days').add(newDayDraft(form.value))
              }}
            >
              Add day
            </button>
          </div>
        </section>

        {shownProblems.size === 0 ? null : (
          <p
            role="alert"
            className={cn('text-body-3', styles['training-plan-definition-editor__summary'])}
          >
            {shownProblems.size === 1
              ? '1 problem to fix — see the highlighted field.'
              : `${shownProblems.size} problems to fix — see the highlighted fields.`}
          </p>
        )}
        {seedOutdated ? (
          <p
            role="alert"
            className={cn('text-body-3', styles['training-plan-definition-editor__summary'])}
          >
            The program was changed on another device since you began this edit, so it can’t be
            saved. Load the changed program to edit it as it is now; your changes here will be lost.
          </p>
        ) : null}
        <div className={styles['training-plan-definition-editor__actions']}>
          {onCancel === undefined ? null : (
            <button type="button" className="button-2 outline" onClick={onCancel}>
              Cancel
            </button>
          )}
          {seedOutdated ? (
            <button type="button" className="button-2 outline" onClick={seedAgain}>
              Load the changed program
            </button>
          ) : null}
          <button type="submit" className="button-2 filled" disabled={seedOutdated}>
            {pending ? 'Saving…' : 'Save'}
          </button>
        </div>
      </fieldset>
    </form>
  )
}

export { TrainingPlanDefinitionEditor }
export type { TrainingPlanDefinitionEditorProps }
