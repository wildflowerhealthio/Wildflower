import { HealthCardProvince } from '@wildflowerhealthio/fhir-ca-infoway'
import type { SettingsPickerProps } from '@wildflowerhealthio/importer-fundamentals'
import {
  type LifeLabsPdfSettings,
  makeLifeLabsPdfSettings,
} from '@wildflowerhealthio/lifelabs-pdf-importer-core'
import {
  useDebouncedCallback,
  usePreviousDistinctValue,
} from '@wildflowerhealthio/react-kitchen-sink'
import {
  Field,
  TIME_ZONE_SETTLE_DELAY_MS,
  TimeZoneField,
} from '@wildflowerhealthio/react-tundraish'
import { type JSX, useId, useState } from 'react'

import { SUGGESTED_TIME_ZONES } from './time-zones.ts'

/**
 * The LifeLabs PDF format's settings picker: the IANA time zone the report's
 * printed clock is in, and the province that issued the health card it prints.
 *
 * @remarks
 * The zone is a `react-tundraish` `TimeZoneField` over the two LifeLabs
 * provinces' zones. It reports only a zone the runtime recognizes, after a
 * short wait (flushed on blur or Enter): each zone it reports re-reads the
 * LifeLabs report under the new settings, and a half-typed name would make
 * it unreadable, dropping its records from the import plan and the
 * reviewer's choices on them. A zone set from outside while it is mounted replaces
 * what it shows.
 *
 * The province is a `<select>` of `fhir-ca-infoway`'s `HealthCardProvince`s:
 * Ontario, British Columbia, and "Other province" for a card from anywhere
 * else. It shows the province picked at once and reports it after the zone
 * field's wait, flushed on blur: a closed select changes its value per arrow
 * press on Windows and in Firefox, and each province reported re-reads the
 * report, so arrowing past one reads nothing. A province set from outside
 * while it is mounted replaces what it shows; its own report echoing back
 * does not, however late it lands. The picker is a fragment of the two
 * fields, so the container it is placed in lays them out.
 */
const LifeLabsPdfSettingsPicker = ({
  settings,
  onChange,
}: SettingsPickerProps<LifeLabsPdfSettings>): JSX.Element => {
  const provinceId = useId()
  const [shownProvince, setShownProvince] = useState(settings.healthCardProvince)
  // The province the select and its caller last agreed on: the one it last
  // reported, or the one it last took in. A changed province that equals it
  // is a report echoing back; one that differs was set from outside. Only a
  // province that changed is either: the caller may take a report in renders
  // after the select made it, and until then still passes the old province.
  const [agreedProvince, setAgreedProvince] = useState(settings.healthCardProvince)
  const previousProvince = usePreviousDistinctValue(settings.healthCardProvince)
  if (
    settings.healthCardProvince !== previousProvince &&
    settings.healthCardProvince !== agreedProvince
  ) {
    setAgreedProvince(settings.healthCardProvince)
    setShownProvince(settings.healthCardProvince)
  }
  const reportProvince = useDebouncedCallback((healthCardProvince: HealthCardProvince.Type) => {
    if (healthCardProvince !== shownProvince) return
    setAgreedProvince(healthCardProvince)
    onChange(makeLifeLabsPdfSettings({ ...settings, healthCardProvince }))
  }, TIME_ZONE_SETTLE_DELAY_MS)
  return (
    <>
      <TimeZoneField
        label="Report time zone"
        value={settings.timeZone}
        suggestions={SUGGESTED_TIME_ZONES}
        onChange={(timeZone) => onChange(makeLifeLabsPdfSettings({ ...settings, timeZone }))}
      />
      <Field label="Health card province" htmlFor={provinceId}>
        <select
          id={provinceId}
          className="input-3"
          value={shownProvince}
          onChange={(event) => {
            const healthCardProvince = event.currentTarget.value
            if (!HealthCardProvince.is(healthCardProvince)) return
            setShownProvince(healthCardProvince)
            if (healthCardProvince === settings.healthCardProvince) reportProvince.cancel()
            else reportProvince.call(healthCardProvince)
          }}
          onBlur={reportProvince.flush}
        >
          {HealthCardProvince.all.map((province) => (
            <option key={province} value={province}>
              {HealthCardProvince.names[province]}
            </option>
          ))}
        </select>
      </Field>
    </>
  )
}

export { LifeLabsPdfSettingsPicker }
