import { HomeScreen } from '@wildflowerhealthio/apps-core-js'
import { ConfirmDialog, PageHeader } from '@wildflowerhealthio/react-tundraish'
import { Option } from 'effect'
import { useState, type JSX } from 'react'

import { useHomeScreenChanges } from '../../../home-screen/home-screen-changes.ts'
import { HomeScreenSaveNotice } from '../../../home-screen/home-screen-save-notice.tsx'
import { BookmarkFieldInputs, bookmarkFieldsOf, bookmarkInputOf } from './-forms.tsx'
import formStyles from './-forms.module.css'

interface BookmarkEditorProps {
  readonly bookmark: HomeScreen.Bookmark
  /** Called once a change is saved, or the bookmark removed — the route goes back to the list. */
  readonly onDone: () => void
}

/**
 * A bookmark's page: its fields to edit, where it stands on the home screen,
 * and Remove, which asks first. Each is one write of the home screen.
 * Presentational + prop-driven so it renders in tests without a live router.
 */
const BookmarkEditor = ({ bookmark, onDone }: BookmarkEditorProps): JSX.Element => {
  const { changeHomeScreen, isSaving, saveFailure } = useHomeScreenChanges()
  const [input, setInput] = useState(bookmarkInputOf(Option.some(bookmark)))
  // Whether the last press was stopped by a field with a problem.
  const [showsProblems, setShowsProblems] = useState(false)
  const [confirmingRemoval, setConfirmingRemoval] = useState(false)

  const save = (): void => {
    const fields = bookmarkFieldsOf(input)
    setShowsProblems(Option.isNone(fields))
    if (Option.isNone(fields)) return
    changeHomeScreen(
      (homeScreen) =>
        HomeScreen.withBookmarkEdited(homeScreen, HomeScreen.entryKeyOf(bookmark), fields.value),
      onDone
    )
  }

  return (
    <>
      <PageHeader title={bookmark.name} backHref="/settings/apps" backLabel="Apps" />
      <form
        className={formStyles['form']}
        onSubmit={(event) => {
          event.preventDefault()
          save()
        }}
      >
        <HomeScreenSaveNotice saveFailure={saveFailure} />
        <BookmarkFieldInputs
          input={input}
          changeInput={setInput}
          showsProblems={showsProblems}
          disabled={isSaving}
        />
        <div className={formStyles['actions']}>
          <button type="submit" className="button-3 filled" disabled={isSaving}>
            Save
          </button>
        </div>
      </form>
      <hr className={formStyles['divider']} aria-hidden="true" />
      <div className={formStyles['actions']}>
        <button
          type="button"
          className="button-3 outline accent-red"
          style={{ width: '100%' }}
          aria-label={`Remove ${bookmark.name}`}
          disabled={isSaving}
          onClick={() => {
            setConfirmingRemoval(true)
          }}
        >
          Remove
        </button>
      </div>
      <ConfirmDialog
        open={confirmingRemoval}
        title={`Remove ${bookmark.name}?`}
        confirmLabel="Remove"
        destructive
        pending={false}
        onConfirm={() => {
          setConfirmingRemoval(false)
          changeHomeScreen(
            (homeScreen) => HomeScreen.withoutEntry(homeScreen, HomeScreen.entryKeyOf(bookmark)),
            onDone
          )
        }}
        onCancel={() => {
          setConfirmingRemoval(false)
        }}
      >
        {`${bookmark.name} will be taken off your home screen.`}
      </ConfirmDialog>
    </>
  )
}

export { BookmarkEditor }
