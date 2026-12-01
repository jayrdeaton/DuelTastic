import { computeGridSize, type Direction, type GridCell } from '@tastic/grid'

import { distanceField } from '@/shared/distanceField'
import { GRID_CELL_PX } from '@/shared/match/constants'
import type { GridSizeTier, Player } from '@/shared/match/types'

import { TAG_MIN_PILLARS, TAG_POWERUPS, TAG_UNIT_PX } from '../constants'
import { applyTagActivation, applyTagTurn, cellIndex, createTagState, finishTagOnTime, freezeLeft, measuresFor, ridersIn, startingItFor, startTag, tickTag } from '../engine'
import type { TagArena, TagPlayer, TagPowerup, TagRule, TagState } from '../types'

// Tag with three and four riders: everything a round for two doesn't have. On Tag's old 22pt cells at
// its old 115ms pace, as in engine.test.ts, where the rules read in whole cells and ticks.

const OLD = { cellPx: TAG_UNIT_PX, intervalMs: 115 }
const M = measuresFor(OLD.cellPx, OLD.intervalMs)
const FOUR: readonly Player[] = [1, 2, 3, 4]
const THREE: readonly Player[] = [1, 2, 3]
const GRID = { cols: 60, rows: 40 }

interface Start {
  head: GridCell
  direction: Direction
}

// Each rider in its own corner of the board, riding into the edge, so nobody moves unless a test turns
// them: seats 1 and 4 down the left side, 2 and 3 down the right.
const CORNERS: Record<Player, Start> = {
  1: { head: { x: 0, y: 39 }, direction: 'left' },
  2: { head: { x: 59, y: 0 }, direction: 'right' },
  3: { head: { x: 59, y: 39 }, direction: 'right' },
  4: { head: { x: 0, y: 0 }, direction: 'left' }
}

interface Setup {
  seats?: readonly Player[]
  starts?: Partial<Record<Player, Start>>
  it?: Player
  rule?: TagRule
  arena?: TagArena
  cellPx?: number
}

function setup({ seats = FOUR, starts = {}, it = 2, rule = 'hotPotato', arena = 'open', cellPx = OLD.cellPx }: Setup = {}): TagState {
  return startTag(createTagState({ seats, grid: GRID, layout: 'faceToFace', rule, arena, it, starts: { ...CORNERS, ...starts }, cellPx, intervalMs: OLD.intervalMs }))
}

function run(state: TagState, ticks: number): TagState {
  let s = state
  for (let i = 0; i < ticks; i++) s = tickTag(s)
  return s
}

const change = (state: TagState, seat: Player, patch: Partial<TagPlayer>): TagState => ({ ...state, players: { ...state.players, [seat]: { ...state.players[seat]!, ...patch } } })
const use = (state: TagState, seat: Player, held: TagPowerup) => applyTagActivation(change(state, seat, { held }), seat)
const heads = (state: TagState) => state.seats.map((seat) => state.players[seat]!.head)

describe('who starts as It', () => {
  it('goes round all the seats, seat 2 first', () => {
    expect([0, 1, 2, 3, 4, 5].map((played) => startingItFor(FOUR, played))).toEqual([2, 3, 4, 1, 2, 3])
    expect([0, 1, 2, 3].map((played) => startingItFor(THREE, played))).toEqual([2, 3, 1, 2])
    expect([0, 1, 2, 3].map((played) => startingItFor([1, 2], played))).toEqual([2, 1, 2, 1])
  })
})

describe('a heat', () => {
  it('ends with It out and off the board, and the next goes on from where everyone is', () => {
    const before = run(setup(), M.heatTicks - 1)
    expect(before.out).toEqual({})
    expect(before.it).toBe(2)
    const s = run(before, 1)
    expect(s.phase).toBe('playing')
    expect(s.out).toEqual({ 2: 4 })
    expect(ridersIn(s)).toEqual([1, 3, 4])
    expect(heads(s)).toEqual(heads(before))
    expect(s.heatEndsAt).toBe(2 * M.heatTicks)
    expect(s.outcome).toBeNull()
  })

  it('lasts its time whatever part of a tick the screen plays at once', () => {
    let s = setup()
    for (let i = 0; i < M.heatTicks * 4 - 1; i++) s = tickTag(s, [], Math.random, 0.25)
    expect(s.out).toEqual({})
    s = tickTag(s, [], Math.random, 0.25)
    expect(s.out).toEqual({ 2: 4 })
    // Two heats in one go.
    expect(tickTag(setup(), [], Math.random, 2 * M.heatTicks).out).toEqual({ 2: 4, 3: 3 })
  })

  it('keeps the same object for who is out until someone else is', () => {
    const first = setup()
    const s = run(first, M.heatTicks - 1)
    expect(s.out).toBe(first.out)
    const next = run(s, 1)
    expect(run(next, M.heatTicks - 1).out).toBe(next.out)
    // A new round's nobody is every round's.
    expect(setup().out).toBe(first.out)
  })

  it('starts the next with its It frozen as any new It is, and unable to tag', () => {
    // Seat 1, the runner nearest seat 2, with seat 3 right beside it.
    let s = run(setup({ starts: { 1: { head: { x: 59, y: 38 }, direction: 'right' } } }), M.heatTicks)
    expect(s.it).toBe(1)
    s = run(s, M.freezeTicks)
    expect(s.tags).toBe(0)
    expect(s.it).toBe(1)
    s = run(s, 1)
    // Free to tag now, and touching seat 3.
    expect(s.it).toBe(3)
    expect(s.tags).toBe(1)
  })

  it('counts that freeze down from full', () => {
    const s = run(setup(), M.heatTicks)
    expect(freezeLeft(s)).toBe(1)
    expect(freezeLeft(run(s, M.freezeTicks))).toBe(0)
  })

  it('is only a party Hot Potato’s', () => {
    expect(setup({ rule: 'leastIt' }).heatEndsAt).toBeNull()
    expect(setup({ seats: [1, 2] }).heatEndsAt).toBeNull()
    expect(run(setup({ rule: 'leastIt' }), M.heatTicks * 2).out).toEqual({})
    expect(run(setup({ seats: [1, 2] }), M.heatTicks * 2).out).toEqual({})
  })
})

describe('the next It', () => {
  // Seat 2, It, starts beside seat 1 in its corner and tags it at once, then rides off along the bottom
  // edge; seat 4 stands nearer seat 1 than seat 2 ends up.
  const tagged = () => {
    const s = run(setup({ starts: { 2: { head: { x: 1, y: 39 }, direction: 'right' }, 3: { head: { x: 59, y: 0 }, direction: 'right' }, 4: { head: { x: 0, y: 30 }, direction: 'left' } } }), 1)
    expect(s.it).toBe(1)
    expect(s.taggedBy).toBe(2)
    return s
  }

  it('is whoever tagged the rider who went out', () => {
    const s = run(tagged(), M.heatTicks - 1)
    expect(s.out).toEqual({ 1: 4 })
    expect(s.it).toBe(2)
    expect(s.taggedBy).toBeNull()
  })

  it('is the runner nearest the rider who went out, when they were It all heat', () => {
    const s = run(setup(), M.heatTicks)
    // Seat 3, 39 up the same side, rather than 4, 59 across.
    expect(s.it).toBe(3)
  })

  it('is the nearest runner when whoever tagged them is already out', () => {
    const s0 = tagged()
    const s = run({ ...s0, out: { 2: 4 } }, M.heatTicks - 1)
    expect(s.out).toEqual({ 1: 3, 2: 4 })
    expect(s.it).toBe(4)
  })

  it('forgets a tag from the heat before', () => {
    // Seat 1 went out having been tagged by 2, who is It the whole next heat: the nearest runner to 2 is
    // next, not anyone from the first heat.
    const s = run(tagged(), M.heatTicks - 1 + M.heatTicks)
    expect(s.out).toEqual({ 1: 4, 2: 3 })
    expect(s.it).toBe(3)
  })
})

describe('a round of heats', () => {
  it('is three for four riders, with everyone’s place', () => {
    let s = setup()
    const outs: object[] = []
    while (s.phase === 'playing') {
      const before = s
      s = tickTag(s)
      if (s.out !== before.out) outs.push({ tick: s.tick, out: s.out })
    }
    // Seat 2 first, then 3, nearest it, then 1, nearest that: seat 4 is never It.
    expect(outs).toEqual([
      { tick: M.heatTicks, out: { 2: 4 } },
      { tick: 2 * M.heatTicks, out: { 2: 4, 3: 3 } },
      { tick: 3 * M.heatTicks, out: { 2: 4, 3: 3, 1: 2 } }
    ])
    expect(s.phase).toBe('roundOver')
    expect(s.outcome).toEqual({ type: 'win', winner: 4, places: { 1: 2, 2: 4, 3: 3, 4: 1 } })
    expect(tickTag(s)).toBe(s)
  })

  it('is two for three riders', () => {
    const s = run(setup({ seats: THREE }), 2 * M.heatTicks)
    expect(s.phase).toBe('roundOver')
    expect(s.outcome).toEqual({ type: 'win', winner: 1, places: { 1: 1, 2: 3, 3: 2 } })
  })

  it('stops where the last heat ends, in the middle of a frame', () => {
    const s = tickTag(setup(), [], Math.random, 3 * M.heatTicks + 5)
    expect(s.phase).toBe('roundOver')
    expect(s.tick).toBe(3 * M.heatTicks)
  })
})

describe('Least Time It with four', () => {
  const s = setup({ rule: 'leastIt' })

  it('gives everyone their place, less time as It first', () => {
    expect(finishTagOnTime({ ...s, itTicks: { 1: 40, 2: 10, 3: 30, 4: 20 } }, 'leastIt').outcome).toEqual({ type: 'win', winner: 2, places: { 1: 4, 2: 1, 3: 3, 4: 2 } })
  })

  it('shares a place between equal times, and is a draw between those who share first', () => {
    expect(finishTagOnTime({ ...s, itTicks: { 1: 40, 2: 30, 3: 30, 4: 10 } }, 'leastIt').outcome).toEqual({ type: 'win', winner: 4, places: { 1: 4, 2: 2, 3: 2, 4: 1 } })
    expect(finishTagOnTime({ ...s, itTicks: { 1: 0, 2: 60, 3: 0, 4: 20 } }, 'leastIt').outcome).toEqual({ type: 'draw', places: { 1: 1, 2: 4, 3: 1, 4: 3 } })
  })

  it('counts the time of whoever is It', () => {
    const played = run(setup({ rule: 'leastIt', starts: { 2: { head: { x: 1, y: 39 }, direction: 'right' } } }), 20)
    expect(played.it).toBe(1)
    expect(played.itTicks).toEqual({ 1: 20, 2: 0, 3: 0, 4: 0 })
  })
})

describe('tagging among three or more', () => {
  // On 8pt cells, where the reach is three and a half cells: seat 2, It, with seats 1 and 3 both in it.
  const between = (one: number, three: number) => setup({ cellPx: GRID_CELL_PX.medium, starts: { 1: { head: { x: 20 + one, y: 20 }, direction: 'right' }, 2: { head: { x: 20, y: 20 }, direction: 'up' }, 3: { head: { x: 20 - three, y: 20 }, direction: 'left' } } })
  const safe = { speed: null, reverse: null, shield: { expiresAtTick: 100 } }

  it('is the nearest of two within reach', () => {
    expect(run(between(3, 2), 1).it).toBe(3)
    expect(run(between(2, 3), 1).it).toBe(1)
  })

  it('is the next seat round of two as near', () => {
    expect(run(between(2, 2), 1).it).toBe(3)
    const s = between(2, 2)
    // The same with seat 4 It: round from 4 comes 1.
    expect(run({ ...change(s, 4, s.players[2]), it: 4, players: { ...s.players, 4: s.players[2], 2: s.players[4]! } }, 1).it).toBe(1)
  })

  it('skips a Safe runner, for another in reach or nobody', () => {
    expect(run(change(between(3, 2), 3, { effects: safe }), 1).it).toBe(1)
    const s = run(change(change(between(3, 2), 3, { effects: safe }), 1, { effects: safe }), 1)
    expect(s.it).toBe(2)
    expect(s.tags).toBe(0)
  })

  it('remembers who did it, and freezes only whoever was tagged', () => {
    const s = run(between(3, 2), 1)
    expect(s.taggedBy).toBe(2)
    expect(s.frozenThrough).toBe(1 + M.freezeTicks)
    const on = run(s, 2)
    expect(on.players[3]!.head).toEqual(s.players[3]!.head)
    expect(on.players[1].head).not.toEqual(s.players[1].head)
    expect(on.players[2].head).not.toEqual(s.players[2].head)
    expect(on.it).toBe(3)
  })
})

describe('powerups aimed at the other rider', () => {
  // Seat 1 beside seat 4, its nearest, with It (seat 2) on the far side of the board.
  const s = () => setup({ starts: { 1: { head: { x: 5, y: 3 }, direction: 'right' } } })

  it.each(['freeze', 'mud', 'tangle'] as const)("a runner's %s lands on It, however near another runner", (held) => {
    const used = use(s(), 1, held)
    expect(used.players[1].held).toBeNull()
    const { speed, reverse } = used.players[2].effects
    expect(held === 'tangle' ? reverse : speed).not.toBeNull()
    expect(used.players[4]!.effects).toEqual({ speed: null, reverse: null, shield: null })
    expect(used.players[3]!.effects).toEqual({ speed: null, reverse: null, shield: null })
  })

  it("It's lands on the nearest runner", () => {
    const used = use(setup(), 2, 'freeze')
    expect(used.players[3]!.effects.speed?.kind).toBe('freeze')
    expect(used.players[1].effects.speed).toBeNull()
    expect(used.players[4]!.effects.speed).toBeNull()
  })

  it('Dash and Safe are the holder’s own', () => {
    expect(use(s(), 1, 'dash').players[1].effects.speed?.kind).toBe('boost')
    expect(use(s(), 1, 'safe').players[1].effects.shield).not.toBeNull()
    expect(use(s(), 1, 'safe').players[2].effects).toEqual(s().players[2].effects)
  })
})

describe('a rider who is out', () => {
  // Seat 2 is out after the first heat, though it held a Dash, was Safe and had a turn waiting (into the
  // edge, so it never took it), and seat 3 is It.
  const gone = () => {
    const s = run(change(setup(), 2, { held: 'dash', effects: { speed: null, reverse: null, shield: { expiresAtTick: 9999 } }, pendingDirection: 'up' }), M.heatTicks)
    expect(s.out).toEqual({ 2: 4 })
    return s
  }

  it('has nothing held, queued or in effect, and stays as it was', () => {
    const s = gone()
    expect(s.players[2]).toMatchObject({ held: null, effects: { speed: null, reverse: null, shield: null }, pendingDirection: null, queuedDirection: null })
    const later = run(s, 60)
    expect(later.players[2]).toBe(s.players[2])
  })

  it('steers nothing and uses nothing', () => {
    const s = gone()
    expect(applyTagTurn(s, 2, 'down')).toBe(s)
    expect(applyTagActivation(s, 2)).toBe(s)
  })

  it('can’t be tagged, hit or picked up for', () => {
    // It right on top of it, past its freeze, with a box there too.
    const there = { ...gone().players[2].head }
    let s = run(gone(), M.freezeTicks)
    s = { ...change(s, 3, { head: there, direction: 'right', held: 'freeze' }), pickups: [{ id: 'box', type: 'dash', cell: there }] }
    const used = applyTagActivation(s, 3)
    expect(used.players[2].effects.speed).toBeNull()
    expect(used.players[4]!.effects.speed?.kind).toBe('freeze')
    const on = run({ ...s, pickups: [] }, 3)
    expect(on.it).toBe(3)
    expect(on.tags).toBe(0)
    // With seat 3 elsewhere, the box under seat 2 is nobody's.
    expect(tickTag(change(s, 3, { head: { x: 30, y: 20 } }), [], () => 0).events.collected).toEqual([])
  })

  it('isn’t among the riders a box turns up fairly between', () => {
    const s = run(gone(), 1)
    // Seats 1 and 4 share the left side, 3 has the right to itself: with 2 gone, a box near the top right
    // corner would be 3's alone.
    for (const r of [0, 0.5, 0.99]) {
      const { pickups } = tickTag(s, TAG_POWERUPS, () => r)
      const { x, y } = pickups[0].cell
      const steps = ridersIn(s)
        .map((seat) => Math.abs(s.players[seat]!.head.x - x) + Math.abs(s.players[seat]!.head.y - y))
        .sort((a, b) => a - b)
      expect(steps[1] - steps[0]).toBeLessThanOrEqual(2)
    }
  })
})

// The boards a party fills: an iPhone SE's and an iPhone 15's safe areas, and an iPad mini's and a 13-inch
// iPad's windows, both ways up, at every grid size.
const WINDOWS = [
  [375, 647],
  [393, 759],
  [1133, 744],
  [744, 1133],
  [1376, 1032],
  [1032, 1376]
]
const TIERS: GridSizeTier[] = ['small', 'medium', 'large']
const BOARDS = WINDOWS.flatMap(([width, height]) => TIERS.map((tier) => ({ tier, cellPx: GRID_CELL_PX[tier], ...computeGridSize(width, height, GRID_CELL_PX[tier]) })))

describe.each([
  ['three', THREE],
  ['four', FOUR]
])('the arenas with %s riders', (_count, seats) => {
  it.each(BOARDS)('lay pillars clear of every start on a $cols x $rows board ($tier), mirrored, with a way between everyone', ({ cellPx, cols, rows }) => {
    const grid = { cols, rows }
    const s = createTagState({ seats, grid, layout: 'faceToFace', p1OnRight: true, arena: 'pillars', cellPx })
    expect(s.pillars.length).toBeGreaterThanOrEqual(TAG_MIN_PILLARS)
    // A unit off every start.
    const clear = Math.max(1, Math.round(TAG_UNIT_PX / cellPx))
    for (const { x, y } of heads(s)) for (const p of s.pillars) expect(x < p.x - clear || x >= p.x + p.width + clear || y < p.y - clear || y >= p.y + p.height + clear).toBe(true)
    expect(s.blocked.every((blocked, i) => blocked === s.blocked[s.blocked.length - 1 - i])).toBe(true)
    const from = distanceField(grid, [cellIndex(s.players[1].head, grid)], s.blocked)
    for (const seat of seats.slice(1)) expect(from[cellIndex(s.players[seat]!.head, grid)]).toBeGreaterThan(0)
  })

  it.each((['gauntlet', 'portals'] as const).flatMap((arena) => BOARDS.map((board) => ({ arena, ...board }))))('build the $arena on a $cols x $rows board ($tier) with a way between everyone', ({ arena, cellPx, cols, rows }) => {
    const grid = { cols, rows }
    const s = createTagState({ seats, grid, layout: 'faceToFace', p1OnRight: true, arena, cellPx })
    expect(s.pillars.length + s.portals.length).toBeGreaterThan(0)
    const from = distanceField(grid, [cellIndex(s.players[1].head, grid)], s.blocked)
    for (const seat of seats.slice(1)) expect(from[cellIndex(s.players[seat]!.head, grid)]).toBeGreaterThan(0)
    for (const cell of [...s.pillars, ...s.portals.flatMap((p) => [p.a, p.b])]) for (const head of heads(s)) expect(Math.max(Math.abs(cell.x - head.x), Math.abs(cell.y - head.y))).toBeGreaterThanOrEqual(4)
  })

  it('start apart, nobody in reach of It', () => {
    const s = createTagState({ seats, grid: computeGridSize(1133, 744, GRID_CELL_PX.large), layout: 'faceToFace', arena: 'open', cellPx: GRID_CELL_PX.large })
    expect(Object.keys(s.players)).toEqual(seats.map(String))
    expect(run(startTag(s), 1).tags).toBe(0)
  })
})

// A small seeded random, so every run of these plays the same rounds.
function seeded(seed: number): () => number {
  let a = seed
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const DIRECTIONS: Direction[] = ['up', 'down', 'left', 'right']

describe('whole rounds of riders steering at random, with every powerup', () => {
  it.each((['open', 'pillars', 'gauntlet', 'portals'] as const).flatMap((arena) => [THREE, FOUR].flatMap((seats) => (['hotPotato', 'leastIt'] as const).map((rule) => ({ arena, rule, seats })))))('$rule on $arena, seats $seats', ({ arena, rule, seats }) => {
    const random = seeded(seats.length * 100 + arena.length)
    const cellPx = GRID_CELL_PX.medium
    const grid = computeGridSize(744, 500, cellPx)
    let s = startTag(createTagState({ seats, grid, layout: 'faceToFace', p1OnRight: true, rule, arena, cellPx, intervalMs: OLD.intervalMs }))
    const ended = () => s.phase === 'roundOver' || (rule === 'leastIt' && s.tick >= M.heatTicks)
    let used = 0
    while (!ended()) {
      for (const seat of seats) {
        if (random() < 0.15) s = applyTagTurn(s, seat, DIRECTIONS[Math.floor(random() * 4)])
        if (random() < 0.02 && s.out[seat] === undefined) {
          s = use(s, seat, TAG_POWERUPS[Math.floor(random() * TAG_POWERUPS.length)])
          if (s.players[seat]!.held === null) used++
        }
      }
      const before = s
      s = tickTag(s, TAG_POWERUPS, random, 0.5)
      const riding = ridersIn(before)
      for (const seat of [...s.events.collected, ...s.events.dazed, ...(s.events.tagged ? [s.events.tagged] : [])]) expect(riding).toContain(seat)
      // It's always someone still in, until the round is over.
      if (s.phase === 'playing') expect(ridersIn(s)).toContain(s.it)
      for (const seat of seats) {
        const { x, y } = s.players[seat]!.head
        expect(s.blocked[y * grid.cols + x]).toBe(0)
        if (!riding.includes(seat)) expect(s.players[seat]).toBe(before.players[seat])
      }
    }
    expect(used).toBeGreaterThan(0)
    if (rule === 'leastIt') {
      expect(s.out).toEqual({})
      expect(Object.values(s.itTicks).reduce((a, b) => a + b, 0)).toBe(s.tick)
      return
    }
    expect(s.tick).toBe((seats.length - 1) * M.heatTicks)
    expect(Object.values(s.outcome!.places!).sort()).toEqual(seats)
  })
})
