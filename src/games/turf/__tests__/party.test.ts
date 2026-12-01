// Three and four riders: what changes when a crash puts one out and the rest ride on.
import type { Direction, GridCell } from '@tastic/grid'

import type { Player } from '@/shared/match/types'
import { NO_EFFECTS, PICKUP_FAIR_SLACK } from '@/shared/powerups'

import { applyTurfActivation, applyTurfTurn, countGround, createTurfState, finishTurfOnTime, seatsIn, startTurf, tickTurf, TURF_HOME_RADIUS, turfPlaces } from '../engine'
import { DEFAULT_TURF_RULES, type TurfPlayer, type TurfPowerup, type TurfRules, type TurfState } from '../types'

const FOUR: readonly Player[] = [1, 2, 3, 4]
const THREE: readonly Player[] = [1, 2, 3]
const HOME: TurfRules = { ...DEFAULT_TURF_RULES, crash: 'home' }
const GRID = { cols: 40, rows: 40 }

interface Start {
  head: GridCell
  direction: Direction
}
type Starts = Partial<Record<Player, Start>>

// Well apart and riding up the board, where nobody meets anybody for a dozen ticks or more.
const CLEAR: Record<Player, Start> = {
  1: { head: { x: 5, y: 35 }, direction: 'up' },
  2: { head: { x: 15, y: 35 }, direction: 'up' },
  3: { head: { x: 25, y: 35 }, direction: 'up' },
  4: { head: { x: 35, y: 35 }, direction: 'up' }
}

// A playing party round, each rider on its own starting cell (a square of them with a radius).
function setup(starts: Starts = {}, { seats = FOUR, radius = 0 }: { seats?: readonly Player[]; radius?: number } = {}): TurfState {
  return startTurf(createTurfState({ grid: GRID, layout: 'faceToFace', seats, homeRadius: radius, starts: { ...CLEAR, ...starts } }))
}

const rect = (x0: number, y0: number, x1: number, y1: number): GridCell[] => {
  const out: GridCell[] = []
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) out.push({ x, y })
  return out
}

// Replaces the given seats' ground with exactly these cells, leaving everyone else's.
function withGround(state: TurfState, ground: Partial<Record<Player, GridCell[]>>): TurfState {
  const owner = state.owner.map((seat) => (ground[seat as Player] ? 0 : seat))
  for (const seat of state.seats) for (const c of ground[seat] ?? []) owner[c.y * GRID.cols + c.x] = seat
  return { ...state, owner, ground: countGround(owner, state.seats) }
}

const withPlayer = (state: TurfState, seat: Player, change: Partial<TurfPlayer>): TurfState => ({ ...state, players: { ...state.players, [seat]: { ...state.players[seat]!, ...change } } })
const use = (state: TurfState, seat: Player, held: TurfPowerup) => applyTurfActivation(withPlayer(state, seat, { held }), seat)

function run(state: TurfState, ticks: number, turns: Record<number, Partial<Record<Player, Direction>>> = {}, rules: TurfRules = DEFAULT_TURF_RULES): TurfState {
  let s = state
  for (let i = 0; i < ticks; i++) {
    for (const seat of s.seats) {
      const d = turns[i]?.[seat]
      if (d) s = applyTurfTurn(s, seat, d)
    }
    s = tickTurf(s, rules)
  }
  return s
}

const ownerAt = (s: TurfState, x: number, y: number) => s.owner[y * GRID.cols + x]
// Off the left edge on the first tick.
const OFF_LEFT: Start = { head: { x: 0, y: 20 }, direction: 'left' }

describe('the start', () => {
  it.each([THREE, FOUR])('gives every rider its own square of ground, heading round (%p, %p, %p...)', (...seats) => {
    const s = createTurfState({ grid: { cols: 96, rows: 128 }, layout: 'faceToFace', seats })
    const side = TURF_HOME_RADIUS * 2 + 1
    expect(Object.keys(s.players).map(Number)).toEqual([...seats])
    for (const seat of seats) {
      expect(s.ground[seat]).toBe(side * side)
      const { head } = s.players[seat]!
      expect(s.owner[head.y * 96 + head.x]).toBe(seat)
    }
    const heading = { 1: 'up', 2: 'down', 3: 'left', 4: 'right' }
    for (const seat of seats) expect(s.players[seat]!.direction).toBe(heading[seat])
    expect(s.out).toEqual({})
  })

  it('has nothing for a seat that is not in the round', () => {
    const s = createTurfState({ grid: GRID, layout: 'faceToFace', seats: THREE })
    expect(s.players[4]).toBeUndefined()
    expect(s.ground[4]).toBeUndefined()
  })
})

describe('trails', () => {
  // Seats 1, 2 and 3 all out on a trail up the board; seat 4 rides across one of them.
  const CROSSING: Starts = { 4: { head: { x: 28, y: 33 }, direction: 'left' } }

  it("never reads seat 3's as seats 1's and 2's", () => {
    // Seat 4 meets column 25 on tick 3.
    const s = run(setup(CROSSING), 3)
    expect(s.players[4]!.head).toEqual({ x: 25, y: 33 })
    expect(s.events.crashed).toEqual([3])
    expect(seatsIn(s)).toEqual([1, 2, 4])
  })

  it("never reads seats 1's and 2's on one cell as seat 3's", () => {
    // Seat 2, fenced, rides over seat 1's trail, so both are on (5, 33); seat 3 rides into that cell.
    let s = setup({ 2: { head: { x: 8, y: 33 }, direction: 'left' }, 3: { head: { x: 5, y: 37 }, direction: 'up' } })
    s = withPlayer(s, 1, { effects: { ...NO_EFFECTS(), shield: { expiresAtTick: 1000 } } })
    // Seat 1's head starts on (5, 35) and lays (5, 34), (5, 33); seat 2 reaches (5, 33) on tick 3.
    s = run(s, 3)
    expect(seatsIn(s)).toEqual([1, 2, 3, 4])
    s = run(withPlayer(s, 1, { effects: NO_EFFECTS() }), 1)
    // On tick 4 seat 3 rode onto (5, 33): it cut both, and wasn't on its own trail.
    expect(s.players[3]!.head).toEqual({ x: 5, y: 33 })
    expect([...s.events.crashed].sort()).toEqual([1, 2])
    expect(s.players[3]!.alive).toBe(true)
  })

  it("crashes seats 3 and 4 on their own, and each other's", () => {
    const own = run(setup(), 6, { 3: { 4: 'left' }, 4: { 4: 'down' }, 5: { 4: 'right' } })
    expect(own.events.crashed).toEqual([4])
    expect(run(setup({ 4: { head: { x: 30, y: 33 }, direction: 'left' } }), 5).events.crashed).toEqual([3])
    expect(run(setup({ 4: { head: { x: 22, y: 30 }, direction: 'right' } }), 5).events.crashed).toEqual([4])
  })
})

describe('a crash (out)', () => {
  it('puts that rider out, with its trail gone and its ground nobody’s, and the rest ride on', () => {
    // Seat 4 cuts seat 3's trail at (25, 33) on tick 3.
    let s = withGround(setup({ 4: { head: { x: 28, y: 33 }, direction: 'left' } }), { 3: rect(24, 35, 26, 37) })
    s = run(s, 3)
    expect(s.phase).toBe('playing')
    expect(s.outcome).toBeNull()
    expect(s.players[3]!.alive).toBe(false)
    expect(s.out).toEqual({ 3: 4 })
    expect(s.ground[3]).toBe(0)
    for (const { x, y } of rect(24, 35, 26, 37)) expect(ownerAt(s, x, y)).toBe(0)

    // Its trail ran up column 25 from its ground: seat 1 rides along all of it, and nobody crashes.
    s = withPlayer(s, 4, { head: { x: 35, y: 30 }, direction: 'up', trail: [] })
    s = withPlayer(s, 1, { head: { x: 25, y: 37 }, direction: 'up', trail: [] })
    for (let i = 0; i < 7; i++) {
      s = run(s, 1)
      expect(s.events.crashed).toEqual([])
    }
    expect(s.players[1].head).toEqual({ x: 25, y: 30 })
    expect(seatsIn(s)).toEqual([1, 2, 4])
  })

  it('crashes it where it hit, and keeps it as it went out from then on', () => {
    const s = run(setup({ 2: OFF_LEFT }), 1)
    expect(s.players[2].crashCell).toEqual({ x: -1, y: 20 })
    const after = run(s, 3)
    expect(after.players[2]).toBe(s.players[2])
    expect(after.out).toBe(s.out)
  })

  it('leaves the same empty places until someone goes out', () => {
    const s = setup()
    expect(run(s, 3).out).toBe(s.out)
  })

  it('gives riders going out together the same place', () => {
    const s = run(setup({ 2: OFF_LEFT, 3: { head: { x: 39, y: 20 }, direction: 'right' } }), 1)
    expect(s.out).toEqual({ 2: 3, 3: 3 })
    expect(s.phase).toBe('playing')
  })

  it('gives the round to the last one left, at once', () => {
    let s = run(setup({ 2: OFF_LEFT }, { seats: THREE }), 1)
    expect(s.out).toEqual({ 2: 3 })
    s = withPlayer(s, 3, { head: { x: 39, y: 20 }, direction: 'right' })
    const last = s.players[1].head
    s = run(s, 1)
    expect(s.phase).toBe('roundOver')
    expect(s.players[1].head).toEqual(last)
    expect(s.outcome).toEqual({ type: 'win', winner: 1, reason: 'crash', places: { 1: 1, 2: 3, 3: 2 } })
    expect(s.players[1].alive).toBe(true)
  })

  it('is a draw between everyone left when they all go out on one tick', () => {
    // Seat 4 goes first, then seats 1 to 3 all ride off the board together.
    let s = run(setup({ 4: { head: { x: 39, y: 20 }, direction: 'right' } }), 1)
    expect(s.out).toEqual({ 4: 4 })
    for (const seat of THREE) s = withPlayer(s, seat, { head: { x: seat, y: 0 }, direction: 'up', trail: [] })
    s = run(s, 1)
    expect(s.outcome).toEqual({ type: 'draw', reason: 'crash', places: { 1: 1, 2: 1, 3: 1, 4: 4 } })
    expect(seatsIn(s)).toEqual([])
  })

  it('leaves a rider that is out nothing to do', () => {
    let s = run(withPlayer(setup({ 2: OFF_LEFT }), 2, { held: 'dash' }), 1)
    expect(s.players[2].held).toBeNull()
    expect(applyTurfTurn(s, 2, 'up')).toBe(s)
    expect(applyTurfActivation(s, 2)).toBe(s)
    // Nor is a box it's standing on its own, or one it holds its to use.
    s = { ...s, pickups: [{ id: 'box', type: 'dash', cell: s.players[2].head }] }
    s = run(s, 2)
    expect(s.players[2].held).toBeNull()
    expect(s.pickups).toHaveLength(1)
    const holding = withPlayer(s, 2, { held: 'dash' })
    expect(applyTurfActivation(holding, 2)).toBe(holding)
  })

  it('leaves a box room where its trail was, from that tick on', () => {
    // A trail over the whole board: no box fits while it's there.
    const rules: TurfRules = { ...DEFAULT_TURF_RULES, powerups: ['dash'] }
    const trail = rect(0, 0, 39, 39)
    const s = withPlayer(setup({ 2: { head: { x: 1, y: 20 }, direction: 'left' } }), 2, { trail })
    const frozen = { ...NO_EFFECTS(), speed: { kind: 'freeze' as const, expiresAtTick: 1 } }
    const still = FOUR.reduce((state, seat) => withPlayer(state, seat, { effects: frozen }), s)
    expect(tickTurf(still, rules).pickups).toEqual([])
    const gone = tickTurf(s, rules)
    expect(gone.out).toEqual({ 2: 4 })
    expect(gone.pickups).toHaveLength(1)
    expect(tickTurf({ ...gone, pickups: [] }, rules).pickups).toHaveLength(1)
  })

  it('puts the next box between the riders still in', () => {
    const rules: TurfRules = { ...DEFAULT_TURF_RULES, powerups: ['dash'] }
    // Seats 1 and 2 on the left, the two that are out on the far right.
    let s = setup({ 1: { head: { x: 4, y: 30 }, direction: 'right' }, 2: { head: { x: 4, y: 10 }, direction: 'right' }, 3: { head: { x: 39, y: 10 }, direction: 'right' }, 4: { head: { x: 39, y: 30 }, direction: 'right' } })
    s = run(s, 1)
    expect(seatsIn(s)).toEqual([1, 2])
    for (const r of [0, 0.5, 0.99]) {
      const next = tickTurf(s, rules, () => r)
      const { cell } = next.pickups[0]
      const steps = (seat: Player) => Math.abs(cell.x - next.players[seat]!.head.x) + Math.abs(cell.y - next.players[seat]!.head.y)
      expect(Math.abs(steps(1) - steps(2))).toBeLessThanOrEqual(PICKUP_FAIR_SLACK)
      expect(steps(1)).toBeLessThan(steps(3))
    }
  })
})

describe('heads meeting', () => {
  it("crashes both on a third rider's ground, and not the third", () => {
    let s = setup({ 1: { head: { x: 10, y: 20 }, direction: 'right' }, 4: { head: { x: 14, y: 20 }, direction: 'left' } })
    s = withGround(s, { 2: [...rect(11, 18, 13, 22), { x: 15, y: 35 }] })
    s = run(s, 2)
    expect([...s.events.crashed].sort()).toEqual([1, 4])
    expect(s.out).toEqual({ 1: 3, 4: 3 })
    expect(seatsIn(s)).toEqual([2, 3])
  })

  it('crashes everyone but the rider whose ground it is, when three meet', () => {
    let s = setup({ 1: { head: { x: 18, y: 20 }, direction: 'right' }, 2: { head: { x: 22, y: 20 }, direction: 'left' }, 3: { head: { x: 20, y: 22 }, direction: 'up' } })
    s = withGround(s, { 3: rect(20, 20, 20, 22) })
    s = run(s, 2)
    expect([...s.events.crashed].sort()).toEqual([1, 2])
    expect(seatsIn(s)).toEqual([3, 4])
    expect(s.players[3]!.head).toEqual({ x: 20, y: 20 })
  })

  it("crashes all four on nobody's ground: a draw between them", () => {
    const s = run(setup({ 1: { head: { x: 18, y: 20 }, direction: 'right' }, 2: { head: { x: 22, y: 20 }, direction: 'left' }, 3: { head: { x: 20, y: 22 }, direction: 'up' }, 4: { head: { x: 20, y: 18 }, direction: 'down' } }), 2)
    expect(s.outcome).toEqual({ type: 'draw', reason: 'crash', places: { 1: 1, 2: 1, 3: 1, 4: 1 } })
  })

  it('counts a rider standing still at home, whoever rides into it', () => {
    // Seat 3 rides off the top of its square and stands at its middle, flying home, as seat 4 rides in.
    let s = setup({ 3: { head: { x: 25, y: 1 }, direction: 'up' }, 4: { head: { x: 33, y: 1 }, direction: 'left' } }, { radius: 1 })
    s = run(s, 2, {}, HOME)
    expect(s.events.sentHome).toEqual([3])
    expect(s.players[3]!.head).toEqual({ x: 25, y: 1 })
    s = run(s, 6, {}, HOME)
    expect(s.events.sentHome).toEqual([4])
    expect(s.players[3]!.head).toEqual({ x: 25, y: 1 })
  })

  it('lets everyone ride over a head that is out', () => {
    let s = run(setup({ 2: OFF_LEFT }), 1)
    s = withPlayer(s, 1, { head: { x: 2, y: 20 }, direction: 'left', trail: [] })
    s = run(s, 2)
    expect(s.players[1].head).toEqual(s.players[2].head)
    expect(s.events.crashed).toEqual([])
  })
})

// Player 1 from (5, 10), home x 4-6 / y 9-11: up two past its ground, right two, down three, then left back
// onto its ground at (6, 10) on tick 9. Its trail closes off (6, 8).
const LOOP = { 3: { 1: 'right' }, 5: { 1: 'down' }, 8: { 1: 'left' } } as const
const LOOPER: Starts = { 1: { head: { x: 5, y: 10 }, direction: 'up' } }

describe('suffocation', () => {
  it('puts a rider out while the round goes on, under either crash rule', () => {
    for (const rules of [DEFAULT_TURF_RULES, HOME]) {
      let s = withGround(setup(LOOPER), { 1: rect(4, 9, 6, 11), 3: [{ x: 6, y: 8 }] })
      s = run(s, 9, LOOP, rules)
      expect(s.phase).toBe('playing')
      expect(s.ground[3]).toBe(0)
      expect(s.players[3]!.alive).toBe(false)
      expect(s.out).toEqual({ 3: 4 })
      expect(seatsIn(s)).toEqual([1, 2, 4])
      // The trail it was out on is gone with it.
      s = withPlayer(s, 4, { head: { x: 26, y: 30 }, direction: 'left', trail: [] })
      s = run(s, 1, {}, rules)
      expect(s.players[4]!.head).toEqual({ x: 25, y: 30 })
      expect(s.events.crashed).toEqual([])
    }
  })

  it('ends the round when it leaves one', () => {
    let s = run(setup({ ...LOOPER, 2: OFF_LEFT }, { seats: THREE }), 1)
    s = withGround(withPlayer(s, 1, { head: { x: 5, y: 10 }, direction: 'up', trail: [] }), { 1: rect(4, 9, 6, 11), 3: [{ x: 6, y: 8 }] })
    s = run(s, 9, LOOP)
    expect(s.outcome).toEqual({ type: 'win', winner: 1, reason: 'suffocation', places: { 1: 1, 2: 3, 3: 2 } })
  })

  it("comes from Sod too, for whoever's last ground it covers", () => {
    const s = use(withGround(setup({ 1: { head: { x: 10, y: 10 }, direction: 'up' } }), { 2: [{ x: 9, y: 9 }], 4: [{ x: 11, y: 11 }] }), 1, 'sod')
    expect(s.phase).toBe('playing')
    expect(s.ground[1]).toBe(25)
    expect(s.out).toEqual({ 2: 3, 4: 3 })
    expect(seatsIn(s)).toEqual([1, 3])
    const last = use(withGround(s, { 3: [{ x: 10, y: 12 }] }), 1, 'sod')
    expect(last.phase).toBe('roundOver')
    expect(last.outcome).toEqual({ type: 'win', winner: 1, reason: 'suffocation', places: { 1: 1, 2: 3, 3: 2, 4: 3 } })
  })

  it('shares a place with a crash on the same tick', () => {
    // Seat 1 gets home on tick 9, taking seat 3's last cell, as seat 4 rides off the board.
    let s = withGround(setup({ ...LOOPER, 4: { head: { x: 35, y: 8 }, direction: 'up' } }), { 1: rect(4, 9, 6, 11), 3: [{ x: 6, y: 8 }] })
    s = run(s, 9, LOOP)
    expect(s.out).toEqual({ 3: 3, 4: 3 })
    expect(seatsIn(s)).toEqual([1, 2])
  })
})

describe('crash sends home', () => {
  it('puts nobody out', () => {
    const s = run(setup({ 2: OFF_LEFT, 3: { head: { x: 39, y: 20 }, direction: 'right' } }), 1, {}, HOME)
    expect(s.events.sentHome).toEqual([2, 3])
    expect(seatsIn(s)).toEqual([1, 2, 3, 4])
    expect(s.out).toEqual({})
    expect(s.ground[2]).toBe(1)
  })

  it('lands clear of every other rider', () => {
    // A 3 x 3 patch with seat 3's trail over its middle and sides and the other two's heads on its top
    // corners: the bottom left corner is the first cell clear.
    const frozen = { ...NO_EFFECTS(), speed: { kind: 'freeze' as const, expiresAtTick: 100 } }
    const trail = [...rect(10, 11, 12, 11), { x: 11, y: 10 }, { x: 11, y: 12 }]
    let s = withGround(setup({ 2: OFF_LEFT }), { 2: rect(10, 10, 12, 12) })
    s = withPlayer(s, 1, { head: { x: 10, y: 10 }, effects: frozen })
    s = withPlayer(s, 3, { head: trail[4], trail, leftFrom: { x: 9, y: 11 }, effects: frozen })
    s = withPlayer(s, 4, { head: { x: 12, y: 10 }, effects: frozen })
    s = run(s, 1, {}, HOME)
    expect(s.events.sentHome).toEqual([2])
    expect(s.players[2].head).toEqual({ x: 10, y: 12 })
  })
})

describe('the clock', () => {
  it('gives the round to the most ground among those still riding', () => {
    let s = run(withGround(setup({ 2: OFF_LEFT }), { 2: [{ x: 0, y: 20 }, ...rect(0, 0, 9, 9)] }), 1)
    s = withGround(s, { 1: rect(10, 0, 12, 0), 3: rect(10, 1, 15, 1), 4: rect(10, 2, 11, 2) })
    expect(turfPlaces(s)).toEqual({ 1: 2, 2: 4, 3: 1, 4: 3 })
    s = finishTurfOnTime(s)
    expect(s.phase).toBe('roundOver')
    expect(s.outcome).toEqual({ type: 'win', winner: 3, reason: 'time', places: { 1: 2, 2: 4, 3: 1, 4: 3 } })
    expect(turfPlaces(s)).toEqual({ 1: 2, 2: 4, 3: 1, 4: 3 })
  })

  it('keeps the places of the riders that are out', () => {
    // Seat 4 went out first, then seat 2; neither has any ground.
    let s = run(setup({ 4: { head: { x: 39, y: 20 }, direction: 'right' } }), 1)
    s = run(withPlayer(s, 2, OFF_LEFT), 1)
    s = withGround(s, { 1: rect(10, 0, 12, 0), 3: rect(10, 1, 15, 1) })
    expect(finishTurfOnTime(s).outcome).toEqual({ type: 'win', winner: 3, reason: 'time', places: { 1: 2, 2: 3, 3: 1, 4: 4 } })
  })

  it('is a draw between the ones level at the top', () => {
    let s = run(setup({ 2: OFF_LEFT }), 1)
    s = withGround(s, { 1: rect(10, 0, 12, 0), 3: rect(10, 1, 12, 1), 4: rect(10, 2, 11, 2) })
    expect(finishTurfOnTime(s).outcome).toEqual({ type: 'draw', reason: 'time', places: { 1: 1, 2: 4, 3: 1, 4: 3 } })
  })
})

describe('claims landing on one tick', () => {
  // Three U shapes of ground, one inside another, each closed along its own top row by a straight trail
  // that gets home on tick 5: seat 3's the biggest, then seat 2's, then seat 1's.
  const u = (left: number, right: number, top: number, bottom: number) => [...rect(left, top, left, bottom), ...rect(right, top, right, bottom), ...rect(left + 1, bottom, right - 1, bottom)]
  const CLOSED = [
    { seat: 3, left: 4, right: 24, top: 10, bottom: 30 },
    { seat: 2, left: 6, right: 20, top: 12, bottom: 26 },
    { seat: 1, left: 8, right: 16, top: 14, bottom: 22 }
  ] as const

  // Each rider one cell short of home along its U's top, so all three claim on the next tick.
  function closing(): TurfState {
    let s = setup()
    s = withGround(s, Object.fromEntries(CLOSED.map(({ seat, left, right, top, bottom }) => [seat, u(left, right, top, bottom)])))
    for (const { seat, left, right, top } of CLOSED) s = withPlayer(s, seat, { head: { x: right - 1, y: top }, direction: 'right', trail: rect(left + 1, top, right - 1, top), leftFrom: { x: left, y: top } })
    return s
  }

  it('lets the tightest loop keep its cells, then the next', () => {
    const s = run(closing(), 1)
    expect(s.phase).toBe('playing')
    // Inside the innermost U, then between it and the next, then between that and the outermost.
    expect(ownerAt(s, 12, 18)).toBe(1)
    expect(ownerAt(s, 18, 18)).toBe(2)
    expect(ownerAt(s, 22, 18)).toBe(3)
    // A claim takes the ground it encloses: the inner riders' own U's, unless a tighter loop holds them.
    expect(ownerAt(s, 8, 18)).toBe(2)
    expect(ownerAt(s, 6, 18)).toBe(3)
    for (const { seat } of CLOSED) expect(s.events.captured[seat]).toBeGreaterThan(0)
    expect(s.ground).toEqual(countGround(s.owner, FOUR))
  })

  // Two straight trails of five cells crossing at (7, 10), each about to get home: the same size claim.
  function crossing(): TurfState {
    let s = setup({ 1: { head: { x: 4, y: 10 }, direction: 'right' }, 2: { head: { x: 7, y: 7 }, direction: 'down' } })
    s = withGround(s, { 1: [...rect(4, 10, 4, 10), ...rect(10, 10, 10, 10)], 2: [...rect(7, 7, 7, 7), ...rect(7, 13, 7, 13)] })
    s = withPlayer(s, 1, { head: { x: 9, y: 10 }, trail: rect(5, 10, 9, 10), leftFrom: { x: 4, y: 10 } })
    return withPlayer(s, 2, { head: { x: 7, y: 12 }, trail: rect(7, 8, 7, 12), leftFrom: { x: 7, y: 7 } })
  }

  it('leaves the cells that claims of the same size share as they were', () => {
    const s = run(crossing(), 1)
    expect(s.events.captured).toEqual({ 1: 4, 2: 4, 3: 0, 4: 0 })
    expect([ownerAt(s, 6, 10), ownerAt(s, 7, 10), ownerAt(s, 7, 9)]).toEqual([1, 0, 2])
    const anothers = run(withGround(crossing(), { 4: [{ x: 7, y: 10 }] }), 1)
    expect(ownerAt(anothers, 7, 10)).toBe(4)
  })

  it('lets a smaller claim take what bigger ones of the same size left', () => {
    let s = withGround(crossing(), { 3: [...rect(6, 11, 6, 11), ...rect(8, 11, 8, 11)] })
    s = withPlayer(s, 3, { head: { x: 8, y: 10 }, direction: 'down', trail: rect(6, 10, 8, 10), leftFrom: { x: 6, y: 11 } })
    s = run(s, 1)
    expect([ownerAt(s, 5, 10), ownerAt(s, 6, 10), ownerAt(s, 7, 10), ownerAt(s, 8, 10), ownerAt(s, 9, 10)]).toEqual([1, 3, 3, 3, 1])
    expect(s.ground).toEqual(countGround(s.owner, FOUR))
  })
})

describe('a powerup aimed at the other rider', () => {
  // Seat 4 is nearest seat 1, then seat 3, then seat 2.
  const near: Starts = { 1: { head: { x: 10, y: 20 }, direction: 'up' }, 2: { head: { x: 35, y: 20 }, direction: 'up' }, 3: { head: { x: 20, y: 20 }, direction: 'up' }, 4: { head: { x: 10, y: 27 }, direction: 'up' } }
  const hit = (s: TurfState) => s.seats.filter((seat) => s.players[seat]!.effects.speed !== null || s.players[seat]!.effects.reverse !== null)

  it.each(['frost', 'mud', 'tangle', 'gust'] as const)('%s hits the nearest rider, and only them', (type) => {
    const s = use(setup(near), 1, type)
    expect(hit(s)).toEqual([4])
    expect(s.players[1].held).toBeNull()
  })

  it('hits the nearest still in, never one that is out', () => {
    const s = run(setup({ ...near, 1: { head: { x: 4, y: 20 }, direction: 'up' }, 4: { head: { x: 0, y: 20 }, direction: 'left' } }), 1)
    expect(s.out).toEqual({ 4: 4 })
    const frosted = use(s, 1, 'frost')
    expect(hit(frosted)).toEqual([3])
    expect(frosted.players[4]).toBe(s.players[4])
  })

  it('goes to the next seat round where two are as near', () => {
    const level: Starts = { ...near, 2: { head: { x: 20, y: 10 }, direction: 'up' }, 3: { head: { x: 20, y: 20 }, direction: 'up' }, 4: { head: { x: 20, y: 30 }, direction: 'up' } }
    expect(hit(use(setup(level), 3, 'frost'))).toEqual([4])
  })

  it.each(['dash', 'fence'] as const)('leaves %s on whoever used it', (type) => {
    const s = use(setup(near), 4, type)
    expect(s.players[4]!.effects.speed !== null || s.players[4]!.effects.shield !== null).toBe(true)
    for (const seat of THREE) expect(s.players[seat]!.effects).toEqual(NO_EFFECTS())
  })
})
