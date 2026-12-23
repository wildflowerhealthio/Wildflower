import { Effect, Schema } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import { unreadFieldsOf } from './index.ts'

/** An answer's counts as entries, in order, so a test reads them whole. */
const countsOf = <A, I, R>(
  schema: Schema.Schema<A, I, R>,
  json: unknown,
  stepsToJson: readonly string[] = []
): readonly (readonly [string, number])[] => [...unreadFieldsOf(schema, json, stepsToJson)]

const Store = Schema.Struct({ id: Schema.String, name: Schema.optional(Schema.String) })

const Fill = Schema.Struct({
  fillId: Schema.String,
  when: Schema.NullOr(Schema.String),
  store: Schema.optionalWith(Store, { nullable: true }),
})

describe('unreadFieldsOf', () => {
  it('counts each unread field by its path, array positions left out, once per object holding it', () => {
    expect(
      countsOf(Schema.Struct({ fills: Schema.Array(Fill) }), {
        fills: [
          {
            fillId: 'f-1',
            when: null,
            daysSupply: 30,
            store: { id: 's-1', hours: 'nine to five' },
          },
          { fillId: 'f-2', when: '2026-03-01', daysSupply: 90 },
        ],
        page: 1,
      })
    ).toEqual([
      ['fills[].daysSupply', 2],
      ['fills[].store.hours', 1],
      ['page', 1],
    ])
  })

  it('names nothing under an unread field', () => {
    expect(
      countsOf(Fill, {
        fillId: 'f-1',
        when: null,
        prescriber: { name: 'Dr Jane Doe', licence: 'L-1' },
      })
    ).toEqual([['prescriber', 1]])
  })

  it('reads a field any member of a union names, under every member that names it', () => {
    const Either = Schema.Union(
      Schema.Struct({ kind: Schema.Literal('fill'), fill: Fill }),
      Schema.Struct({ kind: Schema.Literal('note'), text: Schema.String })
    )
    expect(
      countsOf(Schema.Array(Either), [
        {
          kind: 'fill',
          fill: { fillId: 'f-1', when: null, extra: true },
          text: 'read by the other member',
        },
        { kind: 'note', text: 'n', unknown: 1 },
      ])
    ).toEqual([
      ['[].fill.extra', 1],
      ['[].unknown', 1],
    ])
  })

  it('never names a map’s keys, and reads its values', () => {
    expect(
      countsOf(Schema.Struct({ byStore: Schema.Record({ key: Schema.String, value: Store }) }), {
        byStore: { 'Store 1042': { id: 's-1', fax: 'x' }, 'jane@example.com': { id: 's-2' } },
      })
    ).toEqual([['byStore{}.fax', 1]])
  })

  it('reads through transformations, refinements, renamed keys and suspensions on the encoded side', () => {
    interface Node {
      readonly label: string
      readonly children: readonly Node[]
    }
    const NodeSchema: Schema.Schema<Node> = Schema.Struct({
      label: Schema.String.pipe(Schema.minLength(1)),
      children: Schema.Array(Schema.suspend(() => NodeSchema)),
    })
    const Renamed = Schema.Struct({
      startDate: Schema.propertySignature(Schema.NumberFromString).pipe(
        Schema.fromKey('start_date')
      ),
      tree: NodeSchema,
    })
    expect(
      countsOf(Renamed, {
        start_date: '1',
        startDate: '2',
        tree: { label: 'a', children: [{ label: 'b', children: [], colour: 'red' }] },
      })
    ).toEqual([
      ['startDate', 1],
      ['tree.children[].colour', 1],
    ])
  })

  it('counts under other a field whose name an answer may not show', () => {
    expect(countsOf(Store, { id: 's-1', rx1042: 'x', 'https://example.com': 'y' })).toEqual([
      ['other', 2],
    ])
  })

  it('reads nothing under a declared value, and counts nothing for a value the schema does not describe as an object', () => {
    expect([
      countsOf(Schema.Struct({ raw: Schema.Unknown }), { raw: { anything: 1 } }),
      countsOf(Schema.String, { not: 'a string' }),
      countsOf(Fill, 'not an object'),
    ]).toEqual([[], [], []])
  })

  it('names the fields a wire schema shaped like a pharmacy history does not read', () => {
    /** A look-alike of a portal's history payload: optional and nullable fields, a nested store, a list of fills, a union of entry kinds and a map of stores by number. */
    const WireStore = Schema.Struct({
      id: Schema.optionalWith(Schema.Union(Schema.String, Schema.Number), { nullable: true }),
      storeName: Schema.optionalWith(Schema.String, { nullable: true }),
    })
    const WireDispense = Schema.Struct({
      dispenseId: Schema.optionalWith(Schema.String, { nullable: true }),
      dispenseDate: Schema.optionalWith(Schema.String, { nullable: true }),
      quantityDispensed: Schema.optionalWith(Schema.Number, { nullable: true }),
      store: Schema.optionalWith(WireStore, { nullable: true }),
    })
    const WireNote = Schema.Struct({ kind: Schema.Literal('note'), text: Schema.String })
    const WireHistory = Schema.Struct({
      dispenses: Schema.optionalWith(Schema.Array(Schema.Union(WireDispense, WireNote)), {
        nullable: true,
      }),
      storesByNumber: Schema.optional(Schema.Record({ key: Schema.String, value: WireStore })),
    })
    expect(
      countsOf(WireHistory, {
        dispenses: [
          {
            dispenseId: 'd-1',
            dispenseDate: null,
            daysSupply: 30,
            store: { id: 1042, storeName: 'Main St', phone: '555' },
          },
          { dispenseId: 'd-2', daysSupply: 90, din: '02242903' },
          { kind: 'note', text: 'n', author: 'pharmacist' },
        ],
        storesByNumber: { '1042': { id: 1042, fax: 'x' } },
        totalCount: 3,
      })
    ).toEqual([
      ['dispenses[].daysSupply', 2],
      ['dispenses[].store.phone', 1],
      ['dispenses[].din', 1],
      ['dispenses[].author', 1],
      ['storesByNumber{}.fax', 1],
      ['totalCount', 1],
    ])
  })
  it('ends on a union that holds itself through a suspension', () => {
    const Loop: Schema.Schema<string> = Schema.Union(
      Schema.String,
      Schema.suspend((): Schema.Schema<string> => Loop)
    )
    const Holder = Schema.Struct({ value: Loop })
    expect(countsOf(Holder, { value: { nested: 'a' }, extra: 1 })).toEqual([['extra', 1]])
  })

  describe('a declared value', () => {
    /** A declaration around `inners`, as an optional-or-null wrapper is built; it decodes any value as it is. */
    const declaredAround = (
      ...inners: readonly Schema.Schema.AnyNoContext[]
    ): Schema.Schema<unknown> =>
      Schema.declare(inners, {
        decode: () => (input) => Effect.succeed(input),
        encode: () => (input) => Effect.succeed(input),
      })

    it('is read through to the one schema it wraps', () => {
      const Holder = Schema.Struct({ store: declaredAround(Store) })
      expect(countsOf(Holder, { store: { id: 's-1', fax: 'x' } })).toEqual([['store.fax', 1]])
    })

    it('is read whole when it wraps no schema, or several', () => {
      expect([
        countsOf(Schema.Struct({ store: declaredAround() }), { store: { fax: 'x' } }),
        countsOf(Schema.Struct({ store: declaredAround(Store, Store) }), { store: { fax: 'x' } }),
      ]).toEqual([[], []])
    })

    it('ends on a declaration that wraps itself through a suspension', () => {
      const Loop: Schema.Schema<unknown> = declaredAround(
        Schema.suspend((): Schema.Schema<unknown> => Loop)
      )
      expect(
        countsOf(Schema.Struct({ value: Loop }), { value: { nested: 'a' }, extra: 1 })
      ).toEqual([['extra', 1]])
    })

    it('is read through at every depth of a recursive schema', () => {
      interface Nested {
        readonly child: unknown
      }
      const Nested: Schema.Schema<Nested> = Schema.Struct({
        child: declaredAround(Schema.suspend((): Schema.Schema<Nested> => Nested)),
      })
      expect(countsOf(Nested, { child: { child: { extra: 1 } } })).toEqual([
        ['child.child.extra', 1],
      ])
    })
  })

  it('starts each path with the steps it is given', () => {
    expect(countsOf(Store, { id: 's-1', fax: 'x' }, ['Store'])).toEqual([['Store.fax', 1]])
  })
})
