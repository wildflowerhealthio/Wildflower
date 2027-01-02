import { createFileRoute, useNavigate } from '@tanstack/react-router'
import { HomeScreen, HomeScreenText } from '@wildflowerhealthio/apps-core-js'
import { AsyncErrorView, PageHeader } from '@wildflowerhealthio/react-tundraish'
import { Array, Option } from 'effect'
import type { JSX } from 'react'

import {
  homeScreenCanBeChanged,
  homeScreenQueryOptions,
  useStoredHomeScreen,
} from '../../../home-screen/home-screen-query.ts'
import { HomeScreenUnchangeableNotice } from '../../../home-screen/home-screen-save-notice.tsx'
import { BookmarkEditor } from './-bookmark-editor.tsx'

/** The bookmark whose minted id is `id`, on `homeScreen`. */
const findBookmark = (
  homeScreen: HomeScreen.Type,
  id: string
): Option.Option<HomeScreen.Bookmark> =>
  Array.findFirst(
    HomeScreen.knownEntriesOf(homeScreen),
    (entry): entry is HomeScreen.Bookmark => entry.type === 'bookmark' && entry.id === id
  )

/**
 * `/settings/apps/$id` — the page of the bookmark whose id is `id`. An
 * app's name and address are its client's on the server, so there is no
 * page to edit one; an id that is no bookmark on the home screen says so.
 */
const BookmarkScreen = ({ id }: { readonly id: string }): JSX.Element => {
  const navigate = useNavigate()
  const { data: storedHomeScreen } = useStoredHomeScreen()
  if (!homeScreenCanBeChanged(storedHomeScreen))
    return (
      <>
        <PageHeader title="Bookmark" backHref="/settings/apps" backLabel="Apps" />
        <HomeScreenUnchangeableNotice storedHomeScreen={storedHomeScreen} />
      </>
    )
  return storedHomeScreen.pipe(
    Option.flatMap(({ text }) =>
      HomeScreenText.$is('Readable')(text) ? Option.some(text.homeScreen) : Option.none()
    ),
    Option.flatMap((homeScreen) => findBookmark(homeScreen, id)),
    Option.map((bookmark) => (
      <BookmarkEditor
        key={bookmark.id}
        bookmark={bookmark}
        onDone={() => {
          void navigate({ to: '/settings/apps', search: { focus: 'entries' } })
        }}
      />
    )),
    Option.getOrElse(() => (
      <>
        <PageHeader title="Bookmark" backHref="/settings/apps" backLabel="Apps" />
        <p className="text-body-2">This bookmark isn’t on your home screen.</p>
      </>
    ))
  )
}

function BookmarkRoute(): JSX.Element {
  const { id } = Route.useParams()
  // Key on the id so a page-to-page navigation remounts the form (its fields
  // are seeded from the bookmark on mount).
  return <BookmarkScreen key={id} id={id} />
}

const Route = createFileRoute('/settings/apps/$id')({
  loader: ({ context }) =>
    context.queryClient.query({
      ...homeScreenQueryOptions(context.runAuthed),
      staleTime: 'static',
    }),
  component: BookmarkRoute,
  errorComponent: ({ error }) => <AsyncErrorView error={error} title="Apps" />,
})

export { BookmarkScreen, Route }
