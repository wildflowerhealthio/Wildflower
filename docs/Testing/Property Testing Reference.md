# Property Testing Reference

Property-based testing is the default approach. Describe the general properties of your code rather than checking specific input/output pairs. Use example-based tests only for regression testing or documentation.

Reference implementation: [`scripts/package-graph.test.ts`](../../scripts/package-graph.test.ts)

## Opaque Arbitraries

Generate opaque, branded values instead of concrete data. This forces tests to verify structural relationships (provenance, identity) rather than relying on specific values.

```typescript
type A = unknown & Brand.Brand<'A'>
const arbitraryA: fc.Arbitrary<A> = fc.anything().map((a) => vi.mockObject(a) as A)
```

Compose arbitraries to match the shape your code consumes:

```typescript
const eitherArb = fc.oneof(arbitraryA.map(Either.right), arbitraryE.map(Either.left))
const streamEitherArb = fc.array(eitherArb).map(Stream.fromIterable)
```

For FHIR resources and Effect Schemas, use `Arbitrary.make(Schema)` instead.

### Custom `Schema.declare` combinators need annotations first

`Arbitrary.make` and schema-equality both walk the schema graph, and a `Schema.declare(...)` combinator derives neither unless it carries `arbitrary` + `equivalence` annotations: `Arbitrary.make` throws `MissingAnnotation`, and `Schema.equivalence` falls back to reference equality (a "not schema-equivalent … no visual difference" failure on identical values). If a property test that generates or compares through such a combinator fails inexplicably, annotate the combinator — see [Schema.declare combinators need annotations](../Effect/Patterns%20Reference.md#schemadeclare-combinators-need-arbitrary--equivalence-annotations) in the Effect Patterns Reference.

## Verified Mocks

Use `vi.fn` implementations that embed their input in the output. This lets you assert provenance — that a specific output came from a specific input — without knowing what the input was ahead of time.

```typescript
const f = vi.fn((a: A) => Effect.succeed({ mappedFrom: a }))
```

Then assert the chain: `f` was called with the input, and the output references it.

```typescript
expect(f).toHaveBeenCalledWith(input.right)
expect(out.right.mappedFrom).toBe(input.right) // referential identity
```

Use `.toBe` for provenance (same reference), `.toEqual` for preserved passthrough values.

## Apply-and-Collect Pattern

For stream or collection transformations, zip inputs with outputs and assert per-element:

```typescript
const applyAndCollect = <A, B>(
  inputStream: Stream.Stream<A>,
  transformation: (s: Stream.Stream<A>) => Stream.Stream<B>
): Effect.Effect<readonly [A, B][]> =>
  Effect.gen(function* () {
    const inputs = yield* collect(inputStream)
    const outputs = yield* collect(transformation(inputStream))
    return inputs.map((a, i) => [a, outputs[i]] as [A, B])
  })
```

## MECE Assertion Chains

For each input/output pair, enumerate every valid case and fail on anything else. Every element must fall into exactly one branch.

```typescript
for (const [input, out] of cases) {
  if (Either.isRight(input) && Either.isRight(out)) {
    expect(f).toHaveBeenCalledWith(input.right)
    expect(out.right.mappedFrom).toBe(input.right)
  } else if (Either.isLeft(input) && Either.isLeft(out)) {
    expect(input.left).toEqual(out.left)
  } else {
    assert.fail('Input and output should both be Left or both be Right')
  }
}
```

The `assert.fail` branch makes the exhaustiveness check explicit.

## Describe Blocks for Input Classes

When behavior depends on a parameter (e.g., whether `f` succeeds or fails), use separate `describe` blocks with tailored mocks:

```typescript
describe('mapEffect', () => {
  describe('with an effectful function that succeeds', () => {
    it.effect.prop('...', { stream: streamEitherArb }, ({ stream }) =>
      Effect.gen(function* () {
        const f = vi.fn((a: A) => Effect.succeed({ mappedFrom: a }))
        // ...
      })
    )
  })
  describe('with an effectful function that fails', () => {
    it.effect.prop('...', { stream: streamEitherArb }, ({ stream }) =>
      Effect.gen(function* () {
        const f = vi.fn((a: A) => Effect.fail({ mappedFrom: a }))
        // ...
      })
    )
  })
})
```

## Algebraic Properties

When applicable, test for mathematical truths:

- **Round-tripping:** `decode(encode(x)) === x` — the gold standard for schemas
- **Idempotence:** `f(f(x)) === f(x)`
- **Invariants:** "the list size never decreases", "the total remains constant"
- **Helper identity:** `get(with(x, val)) === val`

## Use raw `fast-check`, not `@fast-check/vitest`

`@fast-check/vitest`'s `it.prop(...)` is broken under Vite+ — it registers tests against the `vitest` package's runner instance, a different module instance than `vite-plus/test`'s, so collection dies with `Error: Vitest failed to find the current suite. This is a bug in Vitest.` (it isn't; it's the same dual-runner mismatch that breaks `@effect/vitest`). The `/javascript-testing-expert` skill's appendix recommends `@fast-check/vitest` — do not follow it on this repo.

The convention that works: take fast-check from `effect` as `FastCheck as fc`, write properties inside a normal `test(...)`/`it(...)`, and pass `numRuns` from `numRunsFor`. This is also what lets the test plan scale runs down.

Import it from `effect`, not from `fast-check`. `effect` re-exports fast-check through fast-check's CommonJS type declarations while a direct import reads its ES module declarations, so the type checker sees two `Arbitrary` classes and Oxlint's `typescript/no-unsafe-class-instance-assignment` rejects every `Arbitrary.make(...)` passed to `fc.property` or `fc.record`. At run time there is one copy. Only packages that do not depend on `effect` import `fast-check` directly.

```typescript
import { numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import { FastCheck as fc, Schema } from 'effect'
import { expect, test } from 'vite-plus/test'

test('property: every encoded value decodes back to itself', () => {
  fc.assert(
    fc.property(arb, (value) => {
      expect(Schema.decodeSync(S)(Schema.encodeSync(S)(value))).toEqual(value)
    }),
    { numRuns: numRunsFor({ base: 100 }) }
  )
})
```

Use `fc.asyncProperty` + `await fc.assert(...)` for effectful bodies. Canonical shape: [`browser-sniffer-core/src/bridge.test.ts`](../../slices/browser-sniffer/browser-sniffer-core/src/bridge.test.ts).

## Never hardcode `numRuns` — always `numRunsFor({ base })`

Pass every property's iteration count through `numRunsFor` from `kitchen-sink/test`, never a bare `{ numRuns: 100 }`. `numRunsFor({ base, minimum? })` multiplies `base` by the `FC_RUN_SCALE` environment variable at call time, so a run can be scaled down without editing test source.

How the scaling resolves:

- The test plan ([`scripts/ci/test-shards.ts`](../../scripts/ci/test-shards.ts)) runs only the projects a branch's changes can affect, at full scale (`FC_RUN_SCALE=1`). When the changes reach no package but touch a file outside every package other than Markdown — CI plumbing, the repo scripts, Rust — it runs every project at `FC_RUN_SCALE=0.2`: a fifth of `base`, floored at `min(minimum, base)` with `minimum` defaulting to 10. CI computes the scale once, in `ci.yml`'s `Detect changes` job, and hands it to every test shard; `vp run test:changed` sets it the same way. See [Testing Reference](./Testing%20Reference.md#test-shards-in-ci).
- Plain `vp test` leaves `FC_RUN_SCALE` unset, so `base` is used as-is; so does a value that isn't a finite, non-negative number.

Opting out of the rule is invisible — nothing fails, the suite is just un-scalable — so a repo-tooling test enforces it: [`scripts/property-test-num-runs.test.ts`](../../scripts/property-test-num-runs.test.ts) sweeps every `*.test.{ts,tsx,mts,cts}` in the working tree and fails, listing the offending paths, when a file calls `fc.assert(` without mentioning `numRunsFor`. It derives the list from the tree — a new property test is covered the moment it lands — skipping dependency and build directories (`node_modules`, `dist*`, `coverage`, `target`, `vendor`) and the parallel worktree checkouts under `.worktrees/` and `.claude/worktrees/`, whose contents belong to another branch. The check is file-scoped, so a `const RUNS = numRunsFor({ base: 25 })` hoisted above several asserts satisfies it. A package whose test imports `numRunsFor` for the first time needs the `kitchen-sink` workspace dev-dependency and a `vp install`.

A property that needs an exact run count — an exhaustive sweep over a finite domain, say — still goes through the helper: pass `minimum` equal to `base`, as [`fnv1a.test.ts`](../../global/kitchen-sink/src/fnv1a.test.ts) does with `numRunsFor({ base: 256, minimum: 256 })`, so the opt-out is visible in the call rather than a bare literal.

## Keep property tests fast

`Arbitrary.make(WholeSchema)` walks the entire schema graph every iteration. For richly-linked schemas (FHIR resources: Reference→Identifier cycles, `CodeableConcept` with `Coding[]`, Element/Extension fan-out, JSON column encode/decode) the fan-out is untenable. Three levers, in order of impact:

- **Decompose by field.** Round-trip one field at a time instead of the whole schema — generate the field's content from the same component schema the struct embeds and spread it over a fixed shell value. Drove the (since-deleted) `emr-core` suite from 745s / 14 timeouts to ~78s / 0. Two viable variants: pick-only round-trip (fastest) and shell-spread + whole-schema round-trip (used in `fhir-r4` to keep wire-format coverage end-to-end).
- **Cap unbounded arrays for generation only.** `AnnotateArrayWithArbitrary({ maxLength: N })` (from `kitchen-sink/schema`) is a **test-only knob** — it only shapes `Arbitrary.make(...)`'s output; encode/decode behaviour and production array lengths are unchanged. Cap arrays whose size only matters for fan-out (e.g. `CodeableConcept.coding`, `Meta.security`/`tag`). Capping `CodeableConcept.coding` to `maxLength: 2` alone gave ~5× on every `CodeableConcept`-bearing test.
- **Don't normalise via `Arbitrary.make(...).map(v => decodeSync(S)(encodeSync(S)(v)))`.** It "fixes" `Schema.optional` fields that emit `undefined` from the arbitrary but get stripped on encode — at the cost of doubling every iteration's encode/decode work. Applied universally it tips other tests over their timeouts. Prefer a fixture-based test for the specific optional case, or constrain the field's arbitrary annotation.

### `Schema.pick(...)` and `Schema.suspend` — the sanctioned context cast

When a `Schema.Struct` has fields reaching `Schema.suspend(...)` (e.g. a Reference→Identifier cycle), `Schema.Struct.pick(...)` widens the result's `Context` parameter to `unknown` at the type level even though every column is no-context at runtime. `Schema.encodeSync`/`Schema.decodeSync` then fail to typecheck because they require `R = never`. In test files only, bridge the structural-vs-named-type mismatch with a cast plus an explanatory disable:

```typescript
// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- pick() widens R to unknown through Schema.suspend; runtime is no-context
const sub = WholeSchema.pick(name) as unknown as Schema.Schema.AnyNoContext
```

Use `as unknown as fc.Arbitrary<Pick<T, K>>` instead when the helper returns the Arbitrary. The runtime is correct; the cast only reconciles TS inference.
