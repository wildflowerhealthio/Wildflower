import type { Bundle } from '@wildflowerhealthio/fhir-r4/data-types'
import { Observation, Provenance } from '@wildflowerhealthio/fhir-r4/resources'
import { Option, Schema } from 'effect'

import type * as DerivationPlan from '../derivation-plan/derivation-plan.ts'
import * as DerivationProvenance from '../derivation-provenance/derivation-provenance.ts'
import * as DerivedObservation from '../derived-observation/derived-observation.ts'
import * as RuleDevice from '../rule-device/rule-device.ts'

/** A `transaction` Bundle, each entry's resource in its wire form, as the FHIR base's `POST /` takes it. */
type Transaction = Bundle.BundleValue<unknown>

/** The writes that carry out `plan`, the new first, then the updated, then the orphaned withdrawn. */
const writesOf = (plan: DerivationPlan.Type): ReadonlyArray<DerivationProvenance.Write> => [
  ...plan.new.map((made) => DerivationProvenance.Write.Created({ made })),
  ...plan.updated.map(({ made }) => DerivationProvenance.Write.Updated({ made })),
  ...plan.orphaned.map((stored) =>
    DerivationProvenance.Write.Withdrawn({ withdrawn: DerivedObservation.withdraw(stored) })
  ),
]

/** The Observation `write` stores. */
const observationOf = DerivationProvenance.Write.$match({
  Created: ({ made }) => made.observation,
  Updated: ({ made }) => made.observation,
  Withdrawn: ({ withdrawn }) => withdrawn,
})

/** An entry PUTting `resource`, in its wire form, to `<resourceType>/<id>`. */
const putEntry = (
  resource: { readonly resourceType: string; readonly id: string },
  wire: unknown
): Bundle.BundleValue<unknown>['entry'][number] => ({
  id: null,
  extension: [],
  modifierExtension: [],
  fullUrl: null,
  link: [],
  request: {
    id: null,
    extension: [],
    modifierExtension: [],
    method: 'PUT',
    url: `${resource.resourceType}/${resource.id}`,
    ifNoneMatch: null,
    ifModifiedSince: null,
    ifMatch: null,
    ifNoneExist: null,
  },
  resource: wire,
  response: null,
  search: null,
})

const encodeObservation = Schema.encodeSync(Observation.Schema)
const encodeProvenance = Schema.encodeSync(Provenance.Schema)
const encodeRuleDevice = Schema.encodeSync(RuleDevice.Schema)

/**
 * A plan as the one transaction that carries it out: a PUT of the rule's
 * `RuleDevice`, then a PUT of each new, updated and withdrawn Observation,
 * each followed by a PUT of its Provenance. `None` when the plan writes
 * nothing.
 *
 * @remarks
 * One transaction, so a derived Observation is never stored without its
 * Provenance, nor either without the device they name. Current ones are not
 * written: an untouched day keeps its version and its Provenance's
 * `recorded`. Every write is a PUT to an id the rule decides, so generating
 * again replaces rather than adds.
 */
const toTransaction = (
  derivation: RuleDevice.RuleAtVersion,
  asked: DerivationProvenance.Asked,
  plan: DerivationPlan.Type
): Option.Option<Transaction> => {
  const writes = writesOf(plan)
  if (writes.length === 0) return Option.none()
  const ruleDevice = RuleDevice.make(derivation)
  return Option.some({
    resourceType: 'Bundle',
    type: 'transaction',
    id: null,
    implicitRules: null,
    language: null,
    meta: null,
    identifier: null,
    link: [],
    signature: null,
    timestamp: null,
    total: null,
    entry: [
      putEntry(ruleDevice, encodeRuleDevice(ruleDevice)),
      ...writes.flatMap((write) => {
        const observation = observationOf(write)
        const provenance = DerivationProvenance.make(derivation, asked, write)
        return [
          putEntry(observation, encodeObservation(observation)),
          putEntry(provenance, encodeProvenance(provenance)),
        ]
      }),
    ],
  })
}

/** How many of each kind of write a plan makes, for a person: "12 new, 1 updated". */
interface Counts {
  readonly new: number
  readonly updated: number
  readonly orphaned: number
}

const countsOf = (plan: DerivationPlan.Type): Counts => ({
  new: plan.new.length,
  updated: plan.updated.length,
  orphaned: plan.orphaned.length,
})

export { countsOf, toTransaction }
export type { Counts, Transaction }
