import { createContext, type JSX, type ReactNode, useContext, useMemo, useState } from 'react'

/** Whether a phone's filters are open, and how to change that. */
interface FiltersOpen {
  readonly filtersOpen: boolean
  readonly toggleFilters: () => void
}

const FiltersOpenContext = createContext<FiltersOpen>({
  filtersOpen: false,
  toggleFilters: () => undefined,
})

/**
 * Keeps whether the filters are open above the routes, so opening an app and
 * going Back finds the list as it was left, at the same height.
 */
const FiltersOpenProvider = ({ children }: { readonly children: ReactNode }): JSX.Element => {
  const [filtersOpen, setFiltersOpen] = useState(false)
  const value = useMemo(
    () => ({
      filtersOpen,
      toggleFilters: () => {
        setFiltersOpen((open) => !open)
      },
    }),
    [filtersOpen]
  )
  return <FiltersOpenContext.Provider value={value}>{children}</FiltersOpenContext.Provider>
}

const useFiltersOpen = (): FiltersOpen => useContext(FiltersOpenContext)

export { FiltersOpenProvider, useFiltersOpen }
