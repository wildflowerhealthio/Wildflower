import { createContext } from 'react'

/**
 * Whether the times below say their year: true where no heading on the page
 * dates them, as for the values on no day on the rule page; false under a
 * day's heading, which gives the year.
 */
const YearsShown = createContext(false)

export { YearsShown }
