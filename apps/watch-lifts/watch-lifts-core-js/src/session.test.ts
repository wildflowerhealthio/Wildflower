import { numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import { FastCheck as fc } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import * as Session from './session.ts'

const ID = '0123456789abcdef'

const pounds = (value: number): Session.LoadWithUnit => ({ value, unit: '[lb_av]' })
const kilograms = (value: number): Session.LoadWithUnit => ({ value, unit: 'kg' })

const fiveByFive = (
  exerciseId: string,
  load: Session.LoadWithUnit
): Session.ExerciseOfPlannedWorkout => ({ exerciseId, name: exerciseId, load, sets: 5, reps: 5 })

const lifterWith = (
  name: string,
  plannedExercises: ReadonlyArray<Session.ExerciseOfPlannedWorkout>
): Session.LifterAndPlannedExercises => ({ lifter: { name }, plannedExercises })

const makeFor = (
  lifters: ReadonlyArray<Session.LifterAndPlannedExercises>,
  barWeight: Session.LoadWithUnit = pounds(45)
): Session.Type | Session.NotOneSession => Session.make({ id: ID, barWeight, lifters })

describe('make', () => {
  it("should list the first lifter's exercises in order, then any only the second has", () => {
    // Act
    const session = makeFor([
      lifterWith('Ruth', [fiveByFive('squat', pounds(60)), fiveByFive('row', pounds(50))]),
      lifterWith('Chloe', [
        fiveByFive('curl', pounds(20)),
        { ...fiveByFive('squat', pounds(62.5)), sets: 3 },
      ]),
    ])

    // Assert
    expect(session).toEqual({
      id: ID,
      unit: '[lb_av]',
      barWeight: 45,
      lifters: [{ name: 'Ruth' }, { name: 'Chloe' }],
      exercises: [
        {
          exerciseId: 'squat',
          name: 'squat',
          planned: [
            { load: 60, sets: 5, reps: 5 },
            { load: 62.5, sets: 3, reps: 5 },
          ],
        },
        { exerciseId: 'row', name: 'row', planned: [{ load: 50, sets: 5, reps: 5 }, null] },
        { exerciseId: 'curl', name: 'curl', planned: [null, { load: 20, sets: 5, reps: 5 }] },
      ],
    })
  })

  it('should make a session of one lifter in kilograms', () => {
    expect(
      makeFor([lifterWith('Ruth', [fiveByFive('squat', kilograms(42.5))])], kilograms(20))
    ).toEqual({
      id: ID,
      unit: 'kg',
      barWeight: 20,
      lifters: [{ name: 'Ruth' }],
      exercises: [
        { exerciseId: 'squat', name: 'squat', planned: [{ load: 42.5, sets: 5, reps: 5 }] },
      ],
    })
  })

  it.each([0, 3])('should refuse %i lifters', (lifterCount) => {
    const lifters = Array.from({ length: lifterCount }, (_, index) =>
      lifterWith(`Lifter ${index}`, [fiveByFive('squat', pounds(60))])
    )
    expect(makeFor(lifters)).toEqual({ kind: 'NoLifterOrTooMany', lifterCount })
  })

  it('should refuse lifters with no exercise between them', () => {
    expect(makeFor([lifterWith('Ruth', []), lifterWith('Chloe', [])])).toEqual({
      kind: 'NoExerciseOrTooMany',
      exerciseIds: [],
    })
  })

  it('should refuse more exercises than the watch holds, naming them all', () => {
    // Arrange: four each, one shared, so seven between them.
    const ruths = ['a', 'b', 'c', 'd'].map((id) => fiveByFive(id, pounds(60)))
    const chloes = ['d', 'e', 'f', 'g'].map((id) => fiveByFive(id, pounds(60)))

    // Act
    const refusal = makeFor([lifterWith('Ruth', ruths), lifterWith('Chloe', chloes)])

    // Assert
    expect(refusal).toEqual({
      kind: 'NoExerciseOrTooMany',
      exerciseIds: ['a', 'b', 'c', 'd', 'e', 'f', 'g'],
    })
  })

  it("should refuse loads in another unit than the bar's, naming every one", () => {
    expect(
      makeFor([
        lifterWith('Ruth', [fiveByFive('squat', kilograms(40)), fiveByFive('row', pounds(50))]),
        lifterWith('Chloe', [fiveByFive('squat', kilograms(45))]),
      ])
    ).toEqual({
      kind: 'MixedUnits',
      barUnit: '[lb_av]',
      loads: [
        { lifterName: 'Ruth', exerciseId: 'squat', load: kilograms(40) },
        { lifterName: 'Chloe', exerciseId: 'squat', load: kilograms(45) },
      ],
    })
  })

  it('should refuse loads that are not in halves, naming every one, and round nothing', () => {
    expect(
      makeFor(
        [
          lifterWith('Ruth', [
            fiveByFive('squat', kilograms(61.25)),
            fiveByFive('row', kilograms(42.5)),
          ]),
        ],
        kilograms(20)
      )
    ).toEqual({
      kind: 'LoadNotInHalves',
      loads: [{ lifterName: 'Ruth', exerciseId: 'squat', load: kilograms(61.25) }],
    })
  })

  it.each([
    ['a load over the heaviest', { load: pounds(Session.MAX_LOAD + 0.5) }],
    ['a negative load', { load: pounds(-5) }],
    ['no sets', { sets: 0 }],
    ['too many sets', { sets: Session.MAX_SETS + 1 }],
    ['half a set', { sets: 2.5 }],
    ['no reps', { reps: 0 }],
    ['too many reps', { reps: Session.MAX_REPS + 1 }],
  ])('should refuse %s, naming the lifter and the exercise', (_, change) => {
    expect(
      makeFor([
        lifterWith('Ruth', [fiveByFive('squat', pounds(60))]),
        lifterWith('Chloe', [
          fiveByFive('squat', pounds(65)),
          { ...fiveByFive('row', pounds(55)), ...change },
        ]),
      ])
    ).toEqual({ kind: 'PastACap', lifterName: 'Chloe', exerciseId: 'row' })
  })

  it.each([
    ['not in halves', pounds(44.25)],
    ['over the heaviest load', pounds(1000)],
    ['negative', pounds(-1)],
  ])('should refuse a bar whose weight is %s', (_, barWeight) => {
    expect(makeFor([lifterWith('Ruth', [fiveByFive('squat', pounds(60))])], barWeight)).toEqual({
      kind: 'BarWeightNotSendable',
      barWeight,
    })
  })
})

describe('makeOfRecords', () => {
  const ofRecord = (
    exerciseOfPlannedWorkout: Session.ExerciseOfPlannedWorkout,
    exerciseRequestId: string
  ): Session.ExerciseOfPlannedWorkoutOfRecord => ({
    ...exerciseOfPlannedWorkout,
    exerciseRequestId,
  })

  it("should keep each lifter's Patient and each planned exercise's request, in the session make makes", () => {
    // Arrange
    const ruth = [ofRecord(fiveByFive('squat', kilograms(60)), 'request-1')]
    const chloe = [
      ofRecord(fiveByFive('row', kilograms(40)), 'request-2'),
      ofRecord(fiveByFive('squat', kilograms(62.5)), 'request-3'),
    ]

    // Act
    const session = Session.makeOfRecords({
      id: ID,
      barWeight: kilograms(20),
      lifters: [
        { lifter: { name: 'Ruth', patientId: 'patient-1' }, plannedExercises: ruth },
        { lifter: { name: 'Chloe', patientId: 'patient-2' }, plannedExercises: chloe },
      ],
    })

    // Assert
    expect(session).toStrictEqual({
      id: ID,
      unit: 'kg',
      barWeight: 20,
      lifters: [
        { name: 'Ruth', patientId: 'patient-1' },
        { name: 'Chloe', patientId: 'patient-2' },
      ],
      exercises: [
        {
          exerciseId: 'squat',
          name: 'squat',
          planned: [
            { load: 60, sets: 5, reps: 5, exerciseRequestId: 'request-1' },
            { load: 62.5, sets: 5, reps: 5, exerciseRequestId: 'request-3' },
          ],
        },
        {
          exerciseId: 'row',
          name: 'row',
          planned: [null, { load: 40, sets: 5, reps: 5, exerciseRequestId: 'request-2' }],
        },
      ],
    })
  })

  it('should refuse what make refuses', () => {
    expect(
      Session.makeOfRecords({
        id: ID,
        barWeight: pounds(45),
        lifters: [
          {
            lifter: { name: 'Ruth', patientId: 'patient-1' },
            plannedExercises: [ofRecord(fiveByFive('squat', kilograms(61.25)), 'request-1')],
          },
        ],
      })
    ).toEqual({
      kind: 'MixedUnits',
      barUnit: '[lb_av]',
      loads: [{ lifterName: 'Ruth', exerciseId: 'squat', load: kilograms(61.25) }],
    })
  })
})

describe('decode', () => {
  const SESSION: Session.OfRecords = {
    id: ID,
    unit: 'kg',
    barWeight: 20,
    lifters: [
      { name: 'Ruth', patientId: 'patient-1' },
      { name: 'Zoë', patientId: 'patient-2' },
    ],
    exercises: [
      {
        exerciseId: 'squat',
        name: 'Squat',
        planned: [
          { load: 42.5, sets: 5, reps: 5, exerciseRequestId: 'request-1' },
          { load: 150, sets: 3, reps: 8, exerciseRequestId: 'request-2' },
        ],
      },
      {
        exerciseId: 'deadlift',
        name: 'Deadlift',
        planned: [null, { load: 60, sets: 1, reps: 5, exerciseRequestId: 'request-3' }],
      },
    ],
  }

  /** `value` as JSON gives it back. */
  const throughJson = (value: unknown): unknown => JSON.parse(JSON.stringify(value))

  it('should read back a session made from records, ids and all', () => {
    expect(Session.decode(throughJson(SESSION))).toStrictEqual(SESSION)
  })

  it('should read back a session that names no record', () => {
    const typed: Session.Type = {
      ...SESSION,
      lifters: [{ name: 'Ruth' }, { name: 'Zoë' }],
      exercises: [
        { exerciseId: 'squat', name: 'Squat', planned: [{ load: 60, sets: 5, reps: 5 }, null] },
      ],
    }

    expect(Session.decode(throughJson(typed))).toStrictEqual(typed)
  })

  it('should drop fields a session does not carry', () => {
    expect(Session.decode(throughJson({ ...SESSION, dayLabel: 'A' }))).toStrictEqual(SESSION)
  })

  const [squat] = SESSION.exercises
  const plannedAtSquat = (planned: unknown): object => ({
    ...SESSION,
    exercises: [{ ...squat, planned: [planned, null] }],
  })

  it.each([
    ['text', 'session'],
    ['an id that is not sixteen hex digits', { ...SESSION, id: 'today' }],
    ['a unit the watch does not know', { ...SESSION, unit: 'st' }],
    ['a bar not in halves', { ...SESSION, barWeight: 44.25 }],
    ['no lifters', { ...SESSION, lifters: [] }],
    ['three lifters', { ...SESSION, lifters: [...SESSION.lifters, { name: 'Ada' }] }],
    [
      'a lifter without a name',
      { ...SESSION, lifters: [{ patientId: 'patient-1' }, { name: 'Zoë' }] },
    ],
    [
      'a Patient id that is empty',
      { ...SESSION, lifters: [{ name: 'Ruth', patientId: '' }, { name: 'Zoë' }] },
    ],
    ['no exercises', { ...SESSION, exercises: [] }],
    [
      'more exercises than the watch holds',
      { ...SESSION, exercises: Array.from({ length: Session.MAX_EXERCISES + 1 }, () => squat) },
    ],
    [
      'an exercise planned for one lifter of two',
      { ...SESSION, exercises: [{ ...squat, planned: [null] }] },
    ],
    [
      'an exercise nobody has sets at',
      { ...SESSION, exercises: [{ ...squat, planned: [null, null] }] },
    ],
    ['a load not in halves', plannedAtSquat({ load: 61.25, sets: 5, reps: 5 })],
    ['a load over the heaviest', plannedAtSquat({ load: 1000, sets: 5, reps: 5 })],
    ['no sets', plannedAtSquat({ load: 60, sets: 0, reps: 5 })],
    ['more sets than the watch holds', plannedAtSquat({ load: 60, sets: 9, reps: 5 })],
    ['reps that are not a whole number', plannedAtSquat({ load: 60, sets: 5, reps: 2.5 })],
    [
      'a request id that is not text',
      plannedAtSquat({ load: 60, sets: 5, reps: 5, exerciseRequestId: 7 }),
    ],
  ])('should refuse %s', (_, notASession) => {
    expect(() => Session.decode(throughJson(notASession))).toThrow()
  })

  it('should never throw anything but an Error, whatever JSON it is given', () => {
    fc.assert(
      fc.property(fc.jsonValue(), (value) => {
        try {
          Session.decode(value)
        } catch (error) {
          expect(error).toBeInstanceOf(Error)
        }
      }),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })
})

describe('idOfBytes', () => {
  it('should write each byte as two lowercase hex digits', () => {
    expect(Session.idOfBytes([0x00, 0x0f, 0x10, 0xab, 0xff, 0x7e, 0x01, 0x80])).toBe(
      '000f10abff7e0180'
    )
  })

  it('should always mint what isId accepts', () => {
    fc.assert(
      fc.property(fc.uint8Array({ minLength: 8, maxLength: 8 }), (bytes) => {
        expect(Session.isId(Session.idOfBytes(bytes))).toBe(true)
      }),
      { numRuns: numRunsFor({ base: 50 }) }
    )
  })
})

describe('isId', () => {
  it.each([
    ['too short', '0123456789abcde'],
    ['too long', '0123456789abcdef0'],
    ['in capitals', '0123456789ABCDEF'],
    ['not hex', '0123456789abcdeg'],
    ['not text', 123456789],
    ['missing', null],
  ])('should refuse an id that is %s', (_, value) => {
    expect(Session.isId(value)).toBe(false)
  })
})

describe('isSameLifterNameOnWatch', () => {
  it.each([
    ['the same name', 'Ruth', 'Ruth', true],
    ['two names', 'Ruth', 'Chloe', false],
    [
      'names alike for the eleven bytes the watch shows',
      'Christopher Lee',
      'Christopher Ito',
      true,
    ],
    ['names that differ at the eleventh byte', 'Maximiliana', 'Maximiliano', false],
    ['names alike up to a character the watch cuts whole', 'Maximilianéa', 'Maximilianöb', true],
  ])('should compare %s as the watch shows them', (_, left, right, alike) => {
    expect(Session.isSameLifterNameOnWatch(left, right)).toBe(alike)
  })

  it('should agree with the bytes the watch is sent', () => {
    fc.assert(
      fc.property(fc.string({ unit: 'binary' }), fc.string({ unit: 'binary' }), (left, right) => {
        const nameBytesOf = (name: string): ReadonlyArray<number> =>
          Session.toWatchMessage({
            id: ID,
            unit: 'kg',
            barWeight: 20,
            lifters: [{ name }],
            exercises: [{ exerciseId: 'x', name: 'x', planned: [{ load: 1, sets: 1, reps: 1 }] }],
          }).Session.slice(14, 26)

        expect(Session.isSameLifterNameOnWatch(left, right)).toBe(
          nameBytesOf(left).join(' ') === nameBytesOf(right).join(' ')
        )
      }),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })
})

describe('toWatchMessage', () => {
  const session: Session.Type = {
    id: ID,
    unit: 'kg',
    barWeight: 20,
    lifters: [{ name: 'Ruth' }, { name: 'Zoë' }],
    exercises: [
      {
        exerciseId: 'squat',
        name: 'Squat',
        planned: [
          { load: 42.5, sets: 5, reps: 5 },
          { load: 150, sets: 3, reps: 8 },
        ],
      },
      { exerciseId: 'deadlift', name: 'Deadlift', planned: [null, { load: 60, sets: 1, reps: 5 }] },
    ],
  }

  /** `text`'s UTF-8, NUL-padded to `size` bytes. */
  const field = (text: string, size: number): ReadonlyArray<number> => {
    const bytes = [...new TextEncoder().encode(text)]
    return [...bytes, ...Array.from({ length: size - bytes.length }, () => 0)]
  }

  it('should lay the session out as session-wire.h says, zeros past what it holds', () => {
    // Act
    const bytes = Session.toWatchMessage(session).Session

    // Assert: 42.5 kg is 85 halves; 150 kg is 300, 0x012c, so 44 then 1.
    expect(bytes).toEqual(
      [
        [1],
        [0x01, 0x23, 0x45, 0x67, 0x89, 0xab, 0xcd, 0xef],
        [1],
        [40, 0],
        [2, 2],
        field('Ruth', 12),
        field('Zoë', 12),
        field('Squat', 20),
        [85, 0, 5, 5],
        [44, 1, 3, 8],
        field('Deadlift', 20),
        [0, 0, 0, 0],
        [120, 0, 1, 5],
        Array.from({ length: 4 * 28 }, () => 0),
      ].flat()
    )
  })

  it('should cut a name at a character, never inside one, and never let a later one in', () => {
    // Arrange: ten bytes of ASCII, then "é" (two bytes) would end at twelve.
    const lifters = [{ name: 'Maximilianéa' }]

    // Act
    const bytes = Session.toWatchMessage({ ...session, lifters }).Session

    // Assert
    expect(bytes.slice(14, 26)).toEqual(field('Maximilian', 12))
  })

  it('should write an astral character as its four bytes and half a pair as U+FFFD', () => {
    // Arrange
    const lifters = [{ name: 'A\u{1F3CB}' }, { name: 'B\uD83C' }]

    // Act
    const bytes = Session.toWatchMessage({ ...session, lifters }).Session

    // Assert
    expect(bytes.slice(14, 38)).toEqual([...field('A\u{1F3CB}', 12), ...field('B�', 12)])
  })

  it('should leave a NUL out of a name', () => {
    const lifters = [{ name: 'Ru\u0000th' }]
    expect(Session.toWatchMessage({ ...session, lifters }).Session.slice(14, 26)).toEqual(
      field('Ruth', 12)
    )
  })

  it('should write WIRE_BYTES bytes, each a byte, with every name NUL-ended, whatever the names', () => {
    fc.assert(
      fc.property(
        fc.string({ unit: 'binary' }),
        fc.string({ unit: 'binary' }),
        (lifter, exercise) => {
          // Act
          const bytes = Session.toWatchMessage({
            ...session,
            lifters: [{ name: lifter }],
            exercises: [
              { exerciseId: 'x', name: exercise, planned: [{ load: 1, sets: 1, reps: 1 }] },
            ],
          }).Session

          // Assert
          expect(bytes).toHaveLength(Session.WIRE_BYTES)
          expect(bytes.every((byte) => Number.isInteger(byte) && byte >= 0 && byte <= 255)).toBe(
            true
          )
          expect([
            bytes[14 + Session.LIFTER_NAME_BYTES],
            bytes[38 + Session.EXERCISE_NAME_BYTES],
          ]).toEqual([0, 0])
          const lifterName = bytes.slice(14, bytes.indexOf(0, 14))
          expect(() =>
            new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(lifterName))
          ).not.toThrow()
        }
      ),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })
})

describe('the sessions sent', () => {
  const SQUAT_SESSION = makeFor([lifterWith('Ruth', [fiveByFive('squat', pounds(60))])])
  if ('kind' in SQUAT_SESSION) {
    throw new Error(`Not a session: ${SQUAT_SESSION.kind}`)
  }
  const earlier: Session.Type = { ...SQUAT_SESSION, id: '00000000000000a1' }
  const later: Session.Type = { ...SQUAT_SESSION, id: '00000000000000a2' }

  it('should remember a session as the last sent', () => {
    expect(Session.rememberSent([earlier], later)).toEqual([earlier, later])
  })

  // The watch keeps the first session it received under an id.
  it('should keep a session as it was first sent when its id is sent again, and make it the last', () => {
    const earlierChanged: Session.Type = { ...earlier, barWeight: 35 }

    expect(Session.rememberSent([earlier, later], earlierChanged)).toEqual([later, earlier])
  })

  it('should keep only the latest sessions, MAX_SENT of them', () => {
    const sessions = Array.from({ length: Session.MAX_SENT + 3 }, (_, index) => ({
      ...earlier,
      id: Session.idOfBytes([index, 0, 0, 0, 0, 0, 0, 0]),
    }))

    const sent = sessions.reduce<Session.Sent>(Session.rememberSent, [])

    expect(sent).toEqual(sessions.slice(3))
  })

  it('should find a sent session by its id, wherever it is, and none for an id never sent', () => {
    expect([
      Session.sentWithId([earlier, later], earlier.id),
      Session.sentWithId([earlier, later], later.id),
      Session.sentWithId([earlier], later.id),
    ]).toEqual([earlier, later, null])
  })

  it('should have the last sent as the latest, and none before any is sent', () => {
    expect([Session.lastSent([earlier, later]), Session.lastSent([])]).toEqual([later, null])
  })
})

describe('bytesOfId', () => {
  it('should write an id as the bytes idOfBytes read it from', () => {
    fc.assert(
      fc.property(
        fc.uint8Array({ minLength: Session.ID_BYTES, maxLength: Session.ID_BYTES }),
        (bytes) => {
          expect(Session.bytesOfId(Session.idOfBytes(bytes))).toEqual([...bytes])
        }
      ),
      { numRuns: numRunsFor({ base: 50 }) }
    )
  })
})
