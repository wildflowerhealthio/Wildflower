import { Option } from 'effect'
import type { JSX } from 'react'

import type * as FieldValueText from './wording/field-value-text.ts'
import { NOT_RECORDED } from './wording/plan-text.ts'

/**
 * A field's value as shown (`FieldValueText.ShownValue`), the whole of it in
 * a tooltip when it is cut short; "Not recorded" when there is none.
 */
const FieldValue = ({
  shown,
}: {
  readonly shown: Option.Option<FieldValueText.ShownValue>
}): JSX.Element =>
  shown.pipe(
    Option.map((value) => (
      <span key="value" title={Option.getOrUndefined(value.whole)}>
        {value.text}
      </span>
    )),
    Option.getOrElse(() => <>{NOT_RECORDED}</>)
  )

export { FieldValue }
