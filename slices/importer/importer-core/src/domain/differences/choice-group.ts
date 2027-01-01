/**
 * Choice groups: the top-level fields of a resource that are forms of one
 * choice element (`deceased[x]`, `value[x]`), of which a resource states at
 * most one.
 *
 * @packageDocumentation
 */
import { hasValue } from '@wildflowerhealthio/fhir-r4/clients'
import { ChoiceElementSet } from '@wildflowerhealthio/fhir-r4/data-types'
import { groupInOrder } from '@wildflowerhealthio/kitchen-sink'
import { String as Str } from 'effect'

/** The fields that are the forms of one choice element: `deceasedBoolean` and `deceasedDateTime` for `deceased[x]`. */
type Type = readonly string[]

/**
 * The choice groups of every resource type, by the type: read once off
 * fhir-r4's table of every choice element of FHIR R4
 * (`ChoiceElementSet.FhirR4SetChoices`), the one its schemas build these
 * fields from. The table names an element by its path, `Patient.deceased[x]`;
 * one nested in another element, `Dosage.asNeeded[x]` under a backbone, is
 * no top-level field and is left out.
 */
const GROUPS_BY_RESOURCE_TYPE: ReadonlyMap<string, readonly Type[]> = new Map(
  groupInOrder(
    Object.entries(ChoiceElementSet.FhirR4SetChoices).flatMap(([element, datatypeNames]) => {
      const [resourceType, prefix, ...nested] = element.slice(0, -'[x]'.length).split('.')
      return resourceType !== undefined && prefix !== undefined && nested.length === 0
        ? [
            {
              resourceType,
              group: datatypeNames.map((name) => `${prefix}${Str.capitalize(name)}`),
            },
          ]
        : []
    }),
    ({ resourceType }) => resourceType
  ).map(({ key, items }) => [key, items.map(({ group }) => group)] as const)
)

/**
 * The choice groups of a resource of `resourceType`: for each top-level
 * element it states in one of several forms, the names of the fields that
 * are its forms. A resource states at most one field of a group. None for a
 * type with no such element.
 */
const groupsOf = (resourceType: string): readonly Type[] =>
  GROUPS_BY_RESOURCE_TYPE.get(resourceType) ?? []

/**
 * The other forms of the choice element `field` is a form of, in a resource
 * of `resourceType`: `deceasedBoolean` for a Patient's `deceasedDateTime`.
 * None for a field that is no form of one.
 */
const otherFormsOf = (resourceType: string, field: string): readonly string[] =>
  groupsOf(resourceType).flatMap((group) =>
    group.includes(field) ? group.filter((form) => form !== field) : []
  )

/**
 * `under` with `over` laid over it, both the encoded fields of a resource of
 * `resourceType`: each field of `over` in place of `under`'s, and each it
 * has a value for in place of every other form of its choice element
 * `under` states ({@link otherFormsOf}), so the result states one form of
 * an element at most. A field `over` holds no value for replaces no other
 * form: encoded fields list every form of an element, stated or not.
 */
const laidOver = (
  resourceType: string,
  under: Readonly<Record<string, unknown>>,
  over: Readonly<Record<string, unknown>>
): Readonly<Record<string, unknown>> => {
  const replaced = new Set(
    Object.entries(over).flatMap(([field, value]) =>
      hasValue(value) ? otherFormsOf(resourceType, field) : []
    )
  )
  return {
    ...Object.fromEntries(Object.entries(under).filter(([field]) => !replaced.has(field))),
    ...over,
  }
}

export { groupsOf, laidOver, otherFormsOf }
export type { Type }
