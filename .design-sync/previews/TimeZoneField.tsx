import { DateTime } from 'effect'
import { useState } from 'react'
import { TimeZoneField } from '@wildflowerhealthio/react-tundraish'

/** The canonical use — a report's zone, with the likely ones suggested. */
export const WithSuggestions = () => {
  const [timeZone, setTimeZone] = useState(() => DateTime.zoneUnsafeMakeNamed('America/Toronto'))
  return (
    <div style={{ maxWidth: 360 }}>
      <TimeZoneField
        label="Report time zone"
        value={timeZone}
        onChange={setTimeZone}
        suggestions={['America/Toronto', 'America/Vancouver']}
        description="The zone the report's printed times are in."
      />
    </div>
  )
}

/** Without a description; type a name that is not a zone to see it flagged. */
export const EquipmentZone = () => {
  const [timeZone, setTimeZone] = useState(() => DateTime.zoneUnsafeMakeNamed('America/Halifax'))
  return (
    <div style={{ maxWidth: 360 }}>
      <TimeZoneField
        label="Equipment time zone"
        value={timeZone}
        onChange={setTimeZone}
        suggestions={['America/Toronto', 'America/Halifax', 'UTC']}
      />
    </div>
  )
}
