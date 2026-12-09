import { MedicationsView } from '@wildflowerhealthio/medication-sponsorship-react'
import { useElementEntersViewListener } from '@wildflowerhealthio/react-kitchen-sink'
import { LoadingMoreLine, ReadFailureLine } from '@wildflowerhealthio/smart-app-react'
import { type JSX, useCallback, useRef } from 'react'

import { useMedicationRead } from '../../-medication-read.ts'

/**
 * The Medications tab: the list, with sponsorship chips, growing a page at a
 * time as its end scrolls into view. A failed later page keeps the rows
 * already loaded and shows an inline line beneath them.
 */
function MedicationsTab(): JSX.Element {
  const { pagedQuery, views } = useMedicationRead()
  const { hasNextPage, isFetchingNextPage, fetchNextPage } = pagedQuery
  const listEndIntersectionTargetRef = useRef<HTMLDivElement | null>(null)
  const handleListEndEntersView = useCallback((): void => {
    if (hasNextPage && !isFetchingNextPage) void fetchNextPage()
  }, [hasNextPage, isFetchingNextPage, fetchNextPage])
  useElementEntersViewListener(listEndIntersectionTargetRef, handleListEndEntersView)
  return (
    <>
      <MedicationsView medications={views} />
      {pagedQuery.isFetchingNextPage && <LoadingMoreLine />}
      {pagedQuery.isFetchNextPageError && (
        <ReadFailureLine subject="medications" error={pagedQuery.error} />
      )}
      <div ref={listEndIntersectionTargetRef} aria-hidden="true" />
    </>
  )
}

export { MedicationsTab }
