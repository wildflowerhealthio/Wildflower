import { createFileRoute, useNavigate } from '@tanstack/react-router'
import { HomeScreen } from '@wildflowerhealthio/apps-core-js'
import { AsyncErrorView, PageHeader } from '@wildflowerhealthio/react-tundraish'
import { Option } from 'effect'
import { useState, type JSX } from 'react'

import { useHomeScreenChanges } from '../../../home-screen/home-screen-changes.ts'
import {
  homeScreenCanBeChanged,
  homeScreenQueryOptions,
  useStoredHomeScreen,
} from '../../../home-screen/home-screen-query.ts'
import {
  HomeScreenSaveNotice,
  HomeScreenUnchangeableNotice,
} from '../../../home-screen/home-screen-save-notice.tsx'
import { useRunAuthed } from '../../../router-context.ts'
import { BookmarkFieldInputs, bookmarkFieldsOf, bookmarkInputOf } from './-forms.tsx'
import formStyles from './-forms.module.css'

interface NewBookmarkBodyProps {
  /** Called once the bookmark is on the home screen — the route goes back to the list. */
  readonly onAdded: () => void
}

/**
 * Adding a bookmark: a web page on the home screen, opened as a plain link.
 * Add puts it at the end of the home screen, one write; a field with a
 * problem says so instead.
 */
const NewBookmarkBody = ({ onAdded }: NewBookmarkBodyProps): JSX.Element => {
  const runAuthed = useRunAuthed()
  const { changeHomeScreen, isSaving, saveFailure } = useHomeScreenChanges()
  const [input, setInput] = useState(bookmarkInputOf(Option.none()))
  // Whether the last press was stopped by a field with a problem.
  const [showsProblems, setShowsProblems] = useState(false)

  const add = async (): Promise<void> => {
    const fields = bookmarkFieldsOf(input)
    setShowsProblems(Option.isNone(fields))
    if (Option.isNone(fields)) return
    const bookmark = await runAuthed(HomeScreen.makeBookmark(fields.value))
    changeHomeScreen((homeScreen) => HomeScreen.withBookmark(homeScreen, bookmark), onAdded)
  }

  return (
    <>
      <PageHeader title="Add Bookmark" backHref="/settings/apps" backLabel="Apps" />
      <form
        className={formStyles['form']}
        onSubmit={(event) => {
          event.preventDefault()
          void add()
        }}
      >
        <p className="text-body-3">
          A bookmark puts a web page on your home screen. It opens like any link.
        </p>
        <HomeScreenSaveNotice saveFailure={saveFailure} />
        <BookmarkFieldInputs
          input={input}
          changeInput={setInput}
          showsProblems={showsProblems}
          disabled={isSaving}
        />
        <div className={formStyles['actions']}>
          <button
            type="submit"
            className="button-2 filled"
            style={{ width: '100%' }}
            disabled={isSaving}
          >
            {isSaving ? 'Adding…' : 'Add'}
          </button>
        </div>
      </form>
    </>
  )
}

const NewBookmarkScreen = (): JSX.Element => {
  const navigate = useNavigate()
  const { data: storedHomeScreen } = useStoredHomeScreen()
  if (!homeScreenCanBeChanged(storedHomeScreen))
    return (
      <>
        <PageHeader title="Add Bookmark" backHref="/settings/apps" backLabel="Apps" />
        <HomeScreenUnchangeableNotice storedHomeScreen={storedHomeScreen} />
      </>
    )
  return (
    <NewBookmarkBody
      onAdded={() => {
        void navigate({ to: '/settings/apps', search: { focus: 'entries' } })
      }}
    />
  )
}

/**
 * The `/settings/apps/new` file route — adding a bookmark. Its loader reads
 * the home screen only to know whether it may be changed; the save reads it
 * again.
 */
const Route = createFileRoute('/settings/apps/new')({
  loader: ({ context }) =>
    context.queryClient.query({
      ...homeScreenQueryOptions(context.runAuthed),
      staleTime: 'static',
    }),
  component: NewBookmarkScreen,
  errorComponent: ({ error }) => <AsyncErrorView error={error} title="Add Bookmark" />,
})

export { NewBookmarkBody, Route }
