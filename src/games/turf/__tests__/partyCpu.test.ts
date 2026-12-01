// The CPU among three and four riders: any seat but a person's, reasoning about every other rider still in.
import { type Direction, type GridCell, isInBounds } from '@tastic/grid'

import { NO_TURNS } from '@/shared/match/turnQueue'
import type { Player } from '@/shared/match/types'
import { type Effects, NO_EFFECTS } from '@/shared/powerups'

import { TURF_POWERUPS } from '../constants'
import { applyTurfCpu, chooseTurfCpuMove, playTurfCpus, shouldTurfCpuActivate, type TurfCpuDifficulty, type TurfCpuPlan, type TurfCpuPlans } from '../cpu'
import { applyTurfActivation, applyTurfTurn, countGround, createTurfState, finishTurfForCpus, finishTurfOnTime, seatsIn, startTurf, tickTurf, turfPlaces } from '../engine'
import { DEFAULT_TURF_RULES, type TurfArena, type TurfPlayer, type TurfRules, type TurfState } from '../types'

const THREE: readonly Player[] = [1, 2, 3]
const FOUR: readonly Player[] = [1, 2, 3, 4]
const LEVELS: readonly TurfCpuDifficulty[] = ['easy', 'normal', 'hard']
const ARENAS: readonly TurfArena[] = ['open', 'pillars', 'gauntlet', 'portals']
const OUT = DEFAULT_TURF_RULES
const HOME: TurfRules = { ...DEFAULT_TURF_RULES, crash: 'home' }

// A small seeded random, so every run of these tests plays the same games.
function seeded(seed: number): () => number {
  let a = seed
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const rect = (x0: number, y0: number, x1: number, y1: number): GridCell[] => {
  const out: GridCell[] = []
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) out.push({ x, y })
  return out
}

const column = (x: number, fromY: number, toY: number): GridCell[] => Array.from({ length: Math.abs(toY - fromY) + 1 }, (_, k) => ({ x, y: fromY + Math.sign(toY - fromY) * k }))
const effects = (patch: Partial<Effects>): Effects => ({ ...NO_EFFECTS(), ...patch })
const LONG = 1000

type Rider = Partial<TurfPlayer> & { head: GridCell; direction: Direction; ground: GridCell[] }

// A playing party round on a 40 x 40 board with each rider, and its ground, where it's put.
function board(riders: Record<1 | 2 | 3, Rider> & Partial<Record<4, Rider>>): TurfState {
  const seats = FOUR.filter((seat) => riders[seat])
  const grid = { cols: 40, rows: 40 }
  const s = startTurf(createTurfState({ grid, layout: 'faceToFace', seats, homeRadius: 0, starts: riders }))
  const owner = new Uint8Array(grid.cols * grid.rows)
  const players = { ...s.players }
  for (const seat of seats) {
    const { ground, ...player } = riders[seat]!
    for (const c of ground) owner[c.y * grid.cols + c.x] = seat
    players[seat] = { ...s.players[seat]!, ...player }
  }
  return { ...s, owner, ground: countGround(owner, seats), players }
}

const withPlayer = (state: TurfState, seat: Player, change: Partial<TurfPlayer>): TurfState => ({ ...state, players: { ...state.players, [seat]: { ...state.players[seat]!, ...change } } })
const putOut = (state: TurfState, seat: Player): TurfState => ({ ...withPlayer(state, seat, { alive: false }), out: { ...state.out, [seat]: state.seats.length } })

// Far off in the corners, at home, where they're a threat to nobody in the middle.
const FAR: Record<2 | 3 | 4, Rider> = {
  2: { head: { x: 37, y: 2 }, direction: 'left', ground: rect(35, 0, 39, 4) },
  3: { head: { x: 37, y: 37 }, direction: 'left', ground: rect(35, 35, 39, 39) },
  4: { head: { x: 2, y: 2 }, direction: 'right', ground: rect(0, 0, 4, 4) }
}

describe("what it reads of the others'", () => {
  // Out on a loop up column 5 with a long ride home, planning on going further up.
  const ME: Rider = { head: { x: 5, y: 25 }, direction: 'up', trail: column(5, 29, 25), leftFrom: { x: 5, y: 30 }, ground: rect(4, 30, 6, 32) }
  const keepGoingUp: TurfCpuPlan = { out: 'up', depth: 10, side: 'right', width: 5, aggressive: false, started: true }
  // Two steps from its trail, off its ground so nothing but how near it is matters.
  const NEAR = { head: { x: 3, y: 27 }, direction: 'right' as const }
  const choose = (s: TurfState, level: TurfCpuDifficulty = 'normal', plan: TurfCpuPlan | null = keepGoingUp) => chooseTurfCpuMove(s, 1, level, plan, OUT, seeded(1)).direction

  it('keeps riding its loop while none of them is near', () => {
    expect(choose(board({ 1: ME, ...FAR }))).toBe('up')
  })

  it.each([2, 3, 4] as const)('heads home once any one of them could reach its trail first (seat %i)', (seat) => {
    const s = board({ 1: ME, ...FAR, [seat]: { ...FAR[seat], ...NEAR } })
    expect(['left', 'right']).toContain(choose(s))
  })

  it('counts each at its own speed', () => {
    const tenSteps = { head: { x: 15, y: 27 }, direction: 'left' as const }
    const s = board({ 1: ME, ...FAR, 3: { ...FAR[3], ...tenSteps } })
    expect(choose(s)).toBe('up')
    // Gust on another of them changes nothing; on that one it's two cells a tick.
    const rush = effects({ speed: { kind: 'rush', expiresAtTick: LONG } })
    expect(choose(withPlayer(s, 2, { effects: rush }))).toBe('up')
    expect(choose(withPlayer(s, 3, { effects: rush }))).not.toBe('up')
    // Frozen, or flying home, it's no threat.
    const near = withPlayer(s, 3, NEAR)
    expect(choose(near)).not.toBe('up')
    expect(choose(withPlayer(near, 3, { effects: effects({ speed: { kind: 'freeze', expiresAtTick: LONG } }) }))).toBe('up')
    expect(choose(withPlayer(near, 3, { flight: { from: { x: 0, y: 0 }, trail: [], startTick: 0, landsAtTick: 30 } }))).toBe('up')
  })

  it('takes no notice of one that is out', () => {
    const s = board({ 1: ME, ...FAR, 3: { ...FAR[3], ...NEAR } })
    expect(choose(putOut(s, 3))).toBe('up')
  })

  it.each([2, 3, 4] as const)('waits on its ground while any one of them, coming straight at it, could cut its first cell (seat %i)', (seat) => {
    const home: Rider = { head: { x: 7, y: 20 }, direction: 'up', ground: rect(4, 20, 10, 26) }
    const out: TurfCpuPlan = { ...keepGoingUp, started: false }
    expect(choose(board({ 1: home, ...FAR }), 'hard', out)).toBe('up')
    expect(choose(board({ 1: home, ...FAR, [seat]: { ...FAR[seat], head: { x: 7, y: 17 }, direction: 'down' } }), 'hard', out)).not.toBe('up')
  })

  it("keeps clear of where any of them could be next, even on another's trail", () => {
    // Seat 3's head beside the cell straight ahead, which is on seat 2's trail: cutting seat 2 doesn't stop the
    // two of them meeting there.
    const me: Rider = { ...ME, trail: [{ x: 5, y: 25 }], leftFrom: { x: 5, y: 26 }, ground: rect(4, 26, 6, 32) }
    const trail = rect(5, 24, 9, 24)
    const s = board({ 1: me, ...FAR, 2: { ...FAR[2], head: trail[4], direction: 'right', trail, leftFrom: { x: 4, y: 24 } }, 3: { ...FAR[3], head: { x: 5, y: 23 }, direction: 'down' } })
    const attack: TurfCpuPlan = { ...keepGoingUp, aggressive: true }
    expect(choose(s, 'hard', attack)).not.toBe('up')
    // With seat 3 gone, it's a trail to cut.
    expect(choose(putOut(s, 3), 'hard', attack)).toBe('up')
  })

  describe('a trail to cut', () => {
    // At home on the left, with a trail five cells above it and another ten below, each a long way from its
    // rider's home.
    const me: Rider = { head: { x: 8, y: 20 }, direction: 'right', ground: rect(5, 18, 11, 22) }
    const above = rect(8, 15, 14, 15)
    const below = rect(8, 30, 14, 30)
    const riderOn = (seat: 2 | 3 | 4, trail: GridCell[]): Rider => ({ ...FAR[seat], head: trail[0], direction: 'left', trail: [...trail].reverse(), leftFrom: { x: 15, y: trail[0].y } })

    it('goes for the nearest of them, whoever has it', () => {
      expect(choose(board({ 1: me, ...FAR, 2: riderOn(2, above), 3: riderOn(3, below) }), 'hard', null)).toBe('up')
      expect(choose(board({ 1: me, ...FAR, 2: riderOn(2, below), 3: riderOn(3, above) }), 'hard', null)).toBe('up')
      const flipped = { ...me, direction: 'left' as const }
      expect(choose(board({ 1: flipped, ...FAR, 3: riderOn(3, below) }), 'hard', null)).toBe('down')
    })

    it("passes over one it can't cut in time for one it can", () => {
      const fenced = { ...riderOn(2, above), effects: effects({ shield: { expiresAtTick: LONG } }) }
      expect(choose(board({ 1: me, ...FAR, 2: fenced, 3: riderOn(3, below) }), 'hard', null)).toBe('down')
    })

    it('goes for the one that is frozen or slowed, on a loop that isn’t after trails', () => {
      const loop: TurfCpuPlan = { out: 'right', depth: 6, side: 'up', width: 4, aggressive: false, started: false }
      const s = board({ 1: me, ...FAR, 2: riderOn(2, above), 3: riderOn(3, below) })
      expect(choose(s, 'normal', loop)).toBe('right')
      expect(choose(withPlayer(s, 3, { effects: effects({ speed: { kind: 'slow', expiresAtTick: LONG } }) }), 'normal', loop)).toBe('down')
    })
  })
})

describe('a powerup aimed at the nearest', () => {
  // Out on a loop up column 5.
  const ME: Rider = { head: { x: 5, y: 20 }, direction: 'up', trail: column(5, 24, 20), leftFrom: { x: 5, y: 25 }, ground: rect(4, 25, 6, 27) }
  const uses = (s: TurfState, seat: Player = 1, level: TurfCpuDifficulty = 'hard') => shouldTurfCpuActivate(s, seat, level, OUT, () => 0.99)
  const holding = (held: TurfPlayer['held']): Rider => ({ ...ME, held })
  const homeAt = (head: GridCell): Rider => ({ head, direction: 'up', ground: [head] })

  it('lands it on the one whose trail it can then cut', () => {
    const trail = rect(9, 20, 14, 20)
    const s = board({ 1: holding('frost'), ...FAR, 3: { ...FAR[3], head: trail[0], direction: 'left', trail: [...trail].reverse(), leftFrom: { x: 15, y: 20 } } })
    expect(uses(s)).toBe(true)
    const after = applyTurfCpu(s, 1, 'hard', null, OUT, () => 0.99).state
    expect(after.players[1].held).toBeNull()
    expect(after.seats.filter((seat) => after.players[seat]!.effects.speed !== null)).toEqual([3])
  })

  it('weighs the nearest, not another further off', () => {
    // Safe on its own ground, with seat 2 out on a long trail in reach, riding for the near edge.
    const safe: Rider = { head: { x: 14, y: 5 }, direction: 'right', ground: rect(12, 3, 16, 7) }
    const trail = column(20, 12, 3)
    const out: Rider = { ...FAR[2], head: trail[9], direction: 'up', trail, leftFrom: { x: 20, y: 13 } }
    for (const held of ['tangle', 'frost', 'mud', 'gust'] as const) {
      expect(uses(board({ 1: { ...safe, held }, ...FAR, 2: out }))).toBe(true)
      // Seat 3 is nearer, and at home.
      expect(uses(board({ 1: { ...safe, held }, ...FAR, 2: out, 3: homeAt({ x: 14, y: 10 }) }))).toBe(false)
    }
  })

  it('gets itself out of trouble with Frost only where it would stop the rider that is the trouble', () => {
    // Seat 2, two steps from the trail's far end; seat 3 at home nearer its head.
    const trouble: Rider = { ...FAR[2], head: { x: 2, y: 24 }, direction: 'right' }
    const alone = board({ 1: holding('frost'), ...FAR, 2: trouble })
    expect(uses(alone, 1, 'easy')).toBe(true)
    // Frozen already, seat 3 is nearer and no trouble at all.
    const nearer: Rider = { ...FAR[3], head: { x: 5, y: 17 }, direction: 'up', effects: effects({ speed: { kind: 'freeze', expiresAtTick: LONG } }) }
    expect(uses(board({ 1: holding('frost'), ...FAR, 2: trouble, 3: nearer }), 1, 'easy')).toBe(false)
    // A Fence is against anyone.
    expect(uses(board({ 1: holding('fence'), ...FAR, 2: trouble, 3: nearer }), 1, 'easy')).toBe(true)
  })
})

describe('playTurfCpus', () => {
  const CPUS: readonly Player[] = [2, 3, 4]
  const fresh = (seats: readonly Player[] = FOUR) => startTurf(createTurfState({ grid: { cols: 64, rows: 84 }, layout: 'faceToFace', seats }))

  it("plays the CPUs' seats, each with a plan of its own, and nobody else's", () => {
    let s = fresh()
    let plans: TurfCpuPlans = {}
    const random = seeded(4)
    for (let i = 0; i < 12; i++) {
      const before = s
      const decided = playTurfCpus(s, [2, 4], 'hard', plans, HOME, random)
      for (const seat of [1, 3] as const) expect(decided.state.players[seat]).toBe(before.players[seat])
      s = tickTurf(decided.state, HOME, random)
      plans = decided.plans
    }
    expect(Object.keys(plans)).toEqual(['2', '4'])
    expect(plans[2]).not.toBeNull()
    expect(plans[4]).not.toBeNull()
    expect(plans[2]).not.toBe(plans[4])
  })

  it('leaves a CPU that is out where it is, its plan too', () => {
    const s = putOut(fresh(), 3)
    const { state, plans } = playTurfCpus(s, [2, 3, 4], 'hard', {}, OUT, seeded(1))
    expect(state.players[3]).toBe(s.players[3])
    expect(plans[3]).toBeNull()
  })

  it('makes the moves each CPU would reading the board for itself, powerups and all', () => {
    const rules: TurfRules = { ...HOME, powerups: TURF_POWERUPS }
    const random = seeded(9)
    let s = fresh()
    let plans: TurfCpuPlans = {}
    let used = 0
    for (let i = 0; i < 150; i++) {
      // Something to use, Sod as often as not, which changes the ground and a trail between one CPU's turn and the next's.
      for (const seat of CPUS) if (i % 10 === seat) s = withPlayer(s, seat, { held: random() < 0.5 ? 'sod' : TURF_POWERUPS[Math.floor(random() * TURF_POWERUPS.length)] })
      const alone = seeded(i)
      let each = s
      for (const seat of CPUS) {
        if (!each.players[seat]!.held || !shouldTurfCpuActivate(each, seat, 'hard', rules, alone)) continue
        each = applyTurfActivation(each, seat)
        used++
      }
      for (const seat of CPUS) {
        const { direction } = chooseTurfCpuMove(each, seat, 'hard', plans[seat] ?? null, rules, alone)
        each = applyTurfTurn(withPlayer(each, seat, NO_TURNS), seat, direction)
      }
      const decided = playTurfCpus(s, CPUS, 'hard', plans, rules, seeded(i))
      expect(decided.state).toEqual(each)
      plans = decided.plans
      s = tickTurf(decided.state, rules, random)
    }
    expect(used).toBeGreaterThan(15)
  })

  it('has every powerup used before anyone picks a heading, whichever seat it lands on', () => {
    // Seat 3, one cell short of its own trail's corner, is Gusted by seat 4: two cells a tick from this one.
    const trail = [...column(20, 29, 26), { x: 21, y: 26 }, { x: 22, y: 26 }, { x: 22, y: 27 }, { x: 22, y: 28 }]
    const three: Rider = { head: { x: 22, y: 28 }, direction: 'down', trail, leftFrom: { x: 20, y: 30 }, ground: rect(18, 30, 21, 34) }
    const s = board({ 1: { ...FAR[2], ground: [{ x: 37, y: 2 }] }, 2: { ...FAR[3], ground: [{ x: 37, y: 37 }] }, 3: three, 4: { head: { x: 14, y: 28 }, direction: 'up', ground: rect(12, 26, 16, 30), held: 'gust' } })
    // It uses anything it holds sooner or later (useAnyway), so a random of 0 has it use it now.
    const decided = playTurfCpus(s, [3, 4], 'hard', { 3: { out: 'up', depth: 4, side: 'right', width: 3, aggressive: false, started: true } }, OUT, () => 0)
    const gusted = applyTurfActivation(s, 4)
    expect(gusted.players[3]!.effects.speed?.kind).toBe('rush')
    const { direction } = chooseTurfCpuMove(gusted, 3, 'hard', { out: 'up', depth: 4, side: 'right', width: 3, aggressive: false, started: true }, OUT, () => 0)
    expect(decided.state.players[3]!.pendingDirection ?? 'down').toBe(direction)
  })
})

// Every seat a CPU. Returns the crashes into its own trail, the edge or a wall that nothing forced (a Tangle or a
// Gust), and those before `early` ticks.
function playAll({ seats, level, rules, seed, ticks, grid = { cols: 64, rows: 84 } }: { seats: readonly Player[]; level: TurfCpuDifficulty; rules: TurfRules; seed: number; ticks: number; grid?: { cols: number; rows: number } }) {
  const random = seeded(seed)
  let s = startTurf(createTurfState({ grid, layout: 'faceToFace', seats, arena: rules.arena }))
  const start = s.ground[1]
  let plans: TurfCpuPlans = {}
  let unforced = 0
  let queuedBehind = 0
  let grew = 0
  for (let i = 0; i < ticks && s.phase === 'playing'; i++) {
    const decided = playTurfCpus(s, seats, level, plans, rules, random)
    plans = decided.plans
    if (seatsIn(decided.state).some((seat) => decided.state.players[seat]!.queuedDirection !== null)) queuedBehind++
    const before = decided.state
    s = tickTurf(before, rules, random)
    for (const seat of s.events.crashed) {
      const p = before.players[seat]!
      const at = s.players[seat]!.crashCell!
      const own = p.trail.some((c) => c.x === at.x && c.y === at.y) && !(at.x === p.head.x && at.y === p.head.y)
      const wall = !isInBounds(at, grid) || s.blocked[at.y * grid.cols + at.x] === 1
      if ((own || wall) && p.effects.reverse === null && p.effects.speed?.kind !== 'rush') unforced++
    }
    grew = Math.max(grew, ...seats.map((seat) => s.ground[seat]!))
  }
  if (s.phase === 'playing') s = finishTurfOnTime(s)
  return { state: s, unforced, queuedBehind, start, grew }
}

describe('whole rounds of CPUs', () => {
  for (const seats of [THREE, FOUR]) {
    for (const level of LEVELS) {
      it.each(ARENAS)(`ends with everyone placed, ${seats.length} of them on ${level}, every powerup on (%s)`, (arena) => {
        for (const crash of ['out', 'home'] as const) {
          const { state, queuedBehind, start, grew } = playAll({ seats, level, rules: { arena, crash, ownTrailDeadly: true, powerups: TURF_POWERUPS }, seed: 3, ticks: 250 })
          expect(state.phase).toBe('roundOver')
          expect(Object.keys(state.outcome!.places!).map(Number)).toEqual([...seats])
          expect(Math.min(...Object.values(state.outcome!.places!))).toBe(1)
          expect(state.ground).toEqual(countGround(state.owner, seats))
          expect(queuedBehind).toBe(0)
          expect(grew).toBeGreaterThan(start * 1.2)
        }
      })
    }
  }

  it.each([THREE, FOUR])('makes no unforced crash in its first seconds on hard, on an open board (%p, %p, %p...)', (...seats) => {
    for (const powerups of [[], TURF_POWERUPS]) {
      for (let seed = 1; seed <= 4; seed++) expect(playAll({ seats, level: 'hard', rules: { ...OUT, powerups }, seed, ticks: 110 }).unforced).toBe(0)
    }
  })

  it('never rides into a wall, its own trail or the edge, powerups off, at any level', () => {
    for (const level of LEVELS) {
      for (const arena of ['pillars', 'gauntlet'] as const) expect(playAll({ seats: FOUR, level, rules: { ...HOME, arena }, seed: 5, ticks: 200 }).unforced).toBe(0)
    }
  })
})

describe('the last person going out', () => {
  const ground = (s: TurfState, cells: Partial<Record<Player, GridCell[]>>): TurfState => {
    const owner = new Uint8Array(s.owner.length)
    for (const seat of s.seats) for (const c of cells[seat] ?? []) owner[c.y * s.grid.cols + c.x] = seat
    return { ...s, owner, ground: countGround(owner, s.seats) }
  }
  const CPUS: readonly Player[] = [2, 3, 4]
  // Seat 1 rides off the left edge next tick.
  const s = ground(board({ 1: { head: { x: 0, y: 20 }, direction: 'left', ground: [] }, ...FAR }), { 1: [{ x: 0, y: 20 }], 2: rect(35, 0, 39, 4), 3: rect(30, 35, 39, 39), 4: rect(0, 0, 4, 4) })

  it('ends the round, the CPUs left placed by their ground and level ones sharing it', () => {
    const after = tickTurf(s, OUT)
    expect(after.phase).toBe('playing')
    const over = finishTurfForCpus(after, CPUS, s.out)
    expect(over.phase).toBe('roundOver')
    expect(over.outcome).toEqual({ type: 'win', winner: 3, reason: 'cpus', places: { 1: 4, 2: 2, 3: 1, 4: 2 } })
    expect(turfPlaces(over)).toEqual(over.outcome!.places)
    // What happened on the tick still sounds, and the person's crash is the round's last.
    expect(over.events.crashed).toEqual([1])
    expect(over.out).toBe(s.out)
    const level = finishTurfForCpus(ground(after, { 2: rect(35, 0, 39, 4), 3: rect(35, 35, 39, 39) }), CPUS, s.out)
    expect(level.outcome).toEqual({ type: 'draw', reason: 'cpus', places: { 1: 4, 2: 1, 3: 1, 4: 3 } })
  })

  it('keeps the places of the CPUs already out', () => {
    const earlier = { ...putOut(s, 4), out: { 4: 4 as const } }
    const over = finishTurfForCpus(tickTurf(earlier, OUT), CPUS, earlier.out)
    expect(over.outcome).toEqual({ type: 'win', winner: 3, reason: 'cpus', places: { 1: 3, 2: 2, 3: 1, 4: 4 } })
    expect(over.out).toEqual({ 4: 4 })
  })

  it('leaves the round on while a person is riding, and one that is over alone', () => {
    const after = tickTurf(s, OUT)
    expect(finishTurfForCpus(after, [2, 4], s.out)).toBe(after)
    expect(finishTurfForCpus(s, CPUS, s.out)).toBe(s)
    const ended = finishTurfOnTime(after)
    expect(finishTurfForCpus(ended, CPUS, s.out)).toBe(ended)
  })

  it('never happens in a round for two', () => {
    const two = startTurf(createTurfState({ grid: { cols: 40, rows: 40 }, layout: 'faceToFace' }))
    const gone = putOut(two, 1)
    expect(finishTurfForCpus(gone, [2], two.out)).toBe(gone)
  })
})
