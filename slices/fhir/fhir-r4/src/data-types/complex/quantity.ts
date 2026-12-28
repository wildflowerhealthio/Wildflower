import { Array as Arr, Option, pipe, Predicate, Schema } from 'effect'

import {
  OrNullAsOptional,
  StructNoContext,
  mutableEncoded,
} from '@wildflowerhealthio/kitchen-sink/schema'

import type * as FhirR4 from 'fhir/r4.d.ts'

import { Code } from '../base/code.ts'
import { registerDatatypeSchema } from '../base/datatype-registry.ts'
import * as Element from '../base/element.ts'
import * as FhirString from '../base/fhir-string.ts'
// Type-only: SimpleQuantity and Quantity don't import each other at runtime, so
// this keeps the widening helper here without introducing a module cycle.
import type * as SimpleQuantity from './simple-quantity.ts'

const QuantityStruct = mutableEncoded(
  StructNoContext({
    ...Element.fields,
    code: OrNullAsOptional(Code),
    comparator: OrNullAsOptional(
      Schema.Union(
        Schema.Literal('<'),
        Schema.Literal('<='),
        Schema.Literal('>='),
        Schema.Literal('>')
      )
    ),
    system: OrNullAsOptional(Schema.String),
    unit: FhirString.Optional,
    value: OrNullAsOptional(Schema.Finite),
  })
)

const QuantitySchema: Schema.Schema<typeof QuantityStruct.Type, FhirR4.Quantity, never> =
  QuantityStruct

registerDatatypeSchema('Quantity', QuantitySchema)

/**
 * Widen a {@link SimpleQuantity} (no `comparator`, unbranded `code`) to a full
 * `Quantity`: brand `code` as a FHIR `code` primitive and add the absent
 * `comparator` slot. Every other field is shared and passes through unchanged.
 */
const fromSimpleQuantity = (
  simple: typeof SimpleQuantity.Schema.Type
): typeof QuantityStruct.Type => ({
  id: simple.id,
  extension: simple.extension,
  code: simple.code === null ? null : Code.make(simple.code),
  comparator: null,
  system: simple.system,
  unit: simple.unit,
  value: simple.value,
})

type Type = typeof QuantityStruct.Type

const isQuantitySchema = Schema.is(Schema.typeSchema(QuantitySchema))

/**
 * Whether a decoded value is a `Quantity`, as its schema decides; an `Age`
 * or a `Duration`, which share its shape, is one too. The key tests only
 * spare the schema check on the values that cannot be one, a `Coding` among
 * them.
 */
const is = (value: unknown): value is Type =>
  Predicate.hasProperty(value, 'value') &&
  Predicate.hasProperty(value, 'unit') &&
  isQuantitySchema(value)

/**
 * The fields {@link text} reads. A decoded quantity has them, and so does one
 * still in raw wire JSON (where absence may be `undefined`), so both are
 * worded by the same rule.
 */
interface TextFields {
  readonly value?: number | null | undefined
  readonly comparator?: string | null | undefined
  readonly unit?: string | null | undefined
  readonly code?: string | null | undefined
}

/**
 * The quantity as a reader sees it: its `comparator` and `value`, then its
 * `unit`, else its `code`, as in `5.4 mmol/L` and `<5 mg`; `None` when it
 * has no value, unit or code. A blank `unit` or `code` (see
 * {@link FhirString.isBlank}) counts as absent.
 *
 * @remarks
 * `unit` is the unit as the source wrote it; `code` is its computable form,
 * shown only when there is no `unit`. The comparator is part of the value:
 * `<5` is not 5.
 */
const text = (quantity: TextFields): Option.Option<string> => {
  const amount = Option.map(
    Option.fromNullable(quantity.value),
    (value) => `${quantity.comparator ?? ''}${value}`
  )
  const unit = Arr.findFirst([quantity.unit, quantity.code], (written) =>
    pipe(
      Option.fromNullable(written),
      Option.filter(Predicate.not(FhirString.isBlank)),
      Option.map((stated) => stated.trim())
    )
  )
  const parts = Arr.getSomes([amount, unit])
  return Arr.isNonEmptyReadonlyArray(parts) ? Option.some(parts.join(' ')) : Option.none()
}

/**
 * Whether a quantity of any kind names the system its unit code is from.
 * R4's `qty-3` asks it of a quantity that has a code.
 */
const hasSystem = ({ system }: { readonly system: string | null }): boolean => system !== null

export { QuantitySchema as Schema, fromSimpleQuantity, hasSystem, is, text }
export type { Type }
