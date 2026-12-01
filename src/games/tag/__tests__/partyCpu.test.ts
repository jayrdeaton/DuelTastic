import { computeGridSize, type Direction, type GridCell } from '@tastic/grid'
import { act, renderHook } from '@testing-library/react-native'

import { GRID_CELL_PX } from '@/shared/match/constants'
import type { Player } from '@/shared/match/types'
import { NO_EFFECTS } from '@/shared/powerups'

import { DEFAULT_TAG_OPTIONS, TAG_HEAT_MS, TAG_POWERUPS, TAG_SPEED_INTERVAL_MS, TAG_UNIT_PX } from '../constants'
import { applyTagCpu, chooseTagCpuMove, playTagCpus, quarryOf, shouldTagCpuActivate, type TagCpuDifficulty } from '../cpu'
import { createTagState, finishTagOnTime, finishTagWithoutPeople, measuresFor, ridersIn, startTag, tickTag } from '../engine'
import type { TagArena, TagPlayer, TagPowerup, TagRule, TagState } from '../types'
import { useTagState, type UseTagStateParams } from '../useTagState'

// CPUs in a party of three or four: any seat but player 1's. On Tag's old 22pt cells at its old 115ms
// pace, as in cpu.test.ts, where the CPU's distances are whole cells, unless a test says otherwise.

const OLD = { cellPx: TAG_UNIT_PX, intervalMs: 115 }
const M = measuresFor(OLD.cellPx, OLD.intervalMs)
const FOUR: readonly Player[] = [1, 2, 3, 4]
const THREE: readonly Player[] = [1, 2, 3]
const GRID = { cols: 60, rows: 40 }

function seeded(seed: number): () => number {
  let a = seed
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const NO_WOBBLE = () => 0.99

// Seat 2 is It, in the middle of the left half, and the others are wherever a test puts them.
function setup(heads: Partial<Record<Player, GridCell>>, { seats = FOUR, it = 2 as Player, arena = 'open' as TagArena, rule = 'hotPotato' as TagRule } = {}): TagState {
  const starts = Object.fromEntries(seats.map((seat) => [seat, { head: heads[seat] ?? { x: 57, y: 5 + seat * 8 }, direction: 'up' as Direction }]))
  return startTag(createTagState({ seats, grid: GRID, layout: 'faceToFace', p1OnRight: true, rule, arena, it, starts, ...OLD }))
}

const change = (state: TagState, seat: Player, patch: Partial<TagPlayer>): TagState => ({ ...state, players: { ...state.players, [seat]: { ...state.players[seat]!, ...patch } } })
const safe = (state: TagState, seat: Player) => change(state, seat, { effects: { ...NO_EFFECTS(), shield: { expiresAtTick: state.tick + 100 } } })
const holding = (state: TagState, seat: Player, held: TagPowerup) => change(state, seat, { held })
// A wall across the board at this column, from the top down to this row.
function walled(state: TagState, x: number, toRow: number): TagState {
  const blocked = state.blocked.slice()
  for (let y = 0; y <= toRow; y++) blocked[y * GRID.cols + x] = 1
  return { ...state, blocked }
}

describe('who a CPU that is It chases', () => {
  const s = setup({ 2: { x: 10, y: 10 }, 3: { x: 16, y: 10 }, 4: { x: 10, y: 22 }, 1: { x: 40, y: 10 } })

  it('is the runner it can reach soonest', () => {
    expect(quarryOf(s, 2)).toBe(3)
    expect(chooseTagCpuMove(s, 2, 'easy', NO_WOBBLE)).toBe('right')
    expect(quarryOf(change(s, 4, { head: { x: 10, y: 14 } }), 2)).toBe(4)
    expect(chooseTagCpuMove(change(s, 4, { head: { x: 10, y: 14 } }), 2, 'easy', NO_WOBBLE)).toBe('down')
  })

  it('counts the way round the pillars', () => {
    // Seat 3 is 6 off in a straight line and over 50 round the end of the wall.
    const behind = walled(s, 13, 35)
    expect(quarryOf(behind, 2)).toBe(4)
    expect(chooseTagCpuMove(behind, 2, 'easy', NO_WOBBLE)).toBe('down')
  })

  it('is nobody who is Safe while there is another', () => {
    expect(quarryOf(safe(s, 3), 2)).toBe(4)
    expect(quarryOf(safe(safe(s, 3), 4), 2)).toBe(1)
    expect(quarryOf(safe(safe(safe(s, 3), 4), 1), 2)).toBe(3)
  })

  it('is nobody who is out', () => {
    expect(quarryOf({ ...s, out: { 3: 4 } }, 2)).toBe(4)
  })

  it('is the nearest straight across when there is no way to any of them', () => {
    const shut = walled(s, 13, GRID.rows - 1)
    expect(quarryOf({ ...shut, out: { 4: 4 } }, 2)).toBe(3)
  })

  it('stays with the one it picked, of two as near, as it rides at them', () => {
    // It halfway between two runners standing still.
    let between = setup({ 2: { x: 20, y: 20 }, 3: { x: 10, y: 20 }, 4: { x: 30, y: 20 }, 1: { x: 59, y: 0 } })
    const first = quarryOf(between, 2)
    for (let i = 0; i < 6; i++) {
      between = applyTagCpu(between, 2, 'hard', NO_WOBBLE)
      const ridden = tickTag(between).players[2]
      between = { ...between, tick: between.tick + 1, players: { ...between.players, 2: ridden } }
      expect(quarryOf(between, 2)).toBe(first)
    }
  })
})

describe('a running CPU', () => {
  it('minds only It, wherever the other runners are', () => {
    // It close behind on the left.
    const alone = setup({ 2: { x: 20, y: 20 }, 3: { x: 25, y: 20 }, 1: { x: 59, y: 0 }, 4: { x: 59, y: 39 } })
    for (const level of ['easy', 'normal', 'hard'] as const) {
      const heading = chooseTagCpuMove(alone, 3, level, NO_WOBBLE)
      expect(heading).not.toBe('left')
      for (const near of [
        { x: 26, y: 20 },
        { x: 25, y: 19 },
        { x: 25, y: 21 },
        { x: 24, y: 20 }
      ]) {
        const crowded = change(change(alone, 1, { head: near }), 4, { head: near })
        // Whoever tagged whom makes no difference either.
        expect(chooseTagCpuMove({ ...crowded, taggedBy: 4 }, 3, level, NO_WOBBLE)).toBe(heading)
      }
    }
  })

  it('reads the same from a fill the tick’s other CPUs share as from its own', () => {
    const s = setup({ 2: { x: 20, y: 20 }, 1: { x: 25, y: 20 }, 3: { x: 22, y: 30 }, 4: { x: 12, y: 18 } }, { arena: 'pillars' })
    const together = playTagCpus(s, [1, 3, 4], 'hard', NO_WOBBLE)
    for (const seat of [1, 3, 4] as const) expect(together.players[seat]).toEqual(applyTagCpu(s, seat, 'hard', NO_WOBBLE).players[seat])
  })
})

describe('a CPU’s powerups in a party', () => {
  // It with seat 3 five cells off, seat 1 eight and seat 4 far away.
  const it2 = setup({ 2: { x: 20, y: 20 }, 3: { x: 25, y: 20 }, 1: { x: 20, y: 12 }, 4: { x: 55, y: 35 } })

  it.each(['freeze', 'mud', 'tangle'] as const)('uses %s as It on the nearest runner, the one it chases', (held) => {
    const s = applyTagCpu(holding(it2, 2, held), 2, 'normal', NO_WOBBLE)
    expect(s.players[2].held).toBeNull()
    const { speed, reverse } = s.players[3]!.effects
    expect(held === 'tangle' ? reverse : speed).not.toBeNull()
    for (const seat of [1, 4] as const) expect(s.players[seat]!.effects).toEqual(NO_EFFECTS())
  })

  it.each(['freeze', 'mud', 'tangle'] as const)('keeps %s while the nearest is Safe, or behind a wall from it', (held) => {
    expect(shouldTagCpuActivate(safe(holding(it2, 2, held), 3), 2, 'hard', NO_WOBBLE)).toBe(false)
    expect(shouldTagCpuActivate(walled(holding(it2, 2, held), 23, 38), 2, 'hard', NO_WOBBLE)).toBe(false)
  })

  it('uses Dash to catch the one it chases, whoever is nearer and Safe', () => {
    expect(shouldTagCpuActivate(safe(holding(it2, 2, 'dash'), 3), 2, 'hard', NO_WOBBLE)).toBe(true)
    expect(shouldTagCpuActivate(safe(safe(holding(it2, 2, 'dash'), 3), 1), 2, 'hard', NO_WOBBLE)).toBe(false)
  })

  it.each(['freeze', 'mud'] as const)('uses %s running on It, however near another runner', (held) => {
    const s = setup({ 2: { x: 20, y: 20 }, 4: { x: 22, y: 20 }, 3: { x: 22, y: 21 }, 1: { x: 23, y: 20 } })
    const used = applyTagCpu(holding(s, 4, held), 4, 'easy', NO_WOBBLE)
    expect(used.players[2].effects.speed).not.toBeNull()
    for (const seat of [1, 3] as const) expect(used.players[seat]!.effects).toEqual(NO_EFFECTS())
  })

  it('never uses one once it’s out', () => {
    const s = { ...holding(it2, 3, 'dash'), out: { 3: 4 } }
    expect(applyTagCpu(s, 3, 'easy', () => 0)).toBe(s)
  })
})

describe('gates in a party', () => {
  it('are nowhere It heads, riding past one after a runner', () => {
    // The runner right beyond the gate near the top left corner, It coming straight up at it.
    const s0 = setup({ 1: { x: 59, y: 20 }, 2: { x: 30, y: 20 }, 3: { x: 59, y: 30 }, 4: { x: 59, y: 39 } }, { arena: 'portals' })
    const gate = s0.portals[0].a
    const s = change(change(s0, 4, { head: { x: gate.x, y: gate.y - 1 }, direction: 'up' }), 2, { head: { x: gate.x, y: gate.y + 1 }, direction: 'up' })
    expect(quarryOf(s, 2)).toBe(4)
    expect(['left', 'right']).toContain(chooseTagCpuMove(s, 2, 'hard', NO_WOBBLE))
  })

  it('never carry It off while it chases', () => {
    const random = seeded(4)
    let s = startTag(createTagState({ seats: FOUR, grid: GRID, layout: 'faceToFace', p1OnRight: true, rule: 'leastIt', arena: 'portals', it: 2, ...OLD }))
    for (let i = 0; i < 500; i++) {
      const before = s
      s = tickTag(playTagCpus(s, FOUR, 'hard', random), [], random)
      const { x, y } = before.players[before.it]!.head
      const now = s.players[before.it]!.head
      expect(Math.abs(now.x - x) + Math.abs(now.y - y)).toBeLessThanOrEqual(2)
    }
    expect(s.tags).toBeGreaterThan(1)
  })
})

// On the shared medium cells a CPU decides every third tick, and rolls for a wobble each time it does.
describe('several CPUs', () => {
  const cellPx = GRID_CELL_PX.medium
  const intervalMs = TAG_SPEED_INTERVAL_MS.normal
  const medium = (seats: readonly Player[]) => startTag(createTagState({ seats, grid: { cols: 120, rows: 90 }, layout: 'faceToFace', p1OnRight: true, rule: 'leastIt', arena: 'open', it: 2, cellPx, intervalMs }))
  const decisions = (start: TagState, play: (s: TagState, random: () => number) => TagState) => {
    let s = start
    const perTick: number[] = []
    for (let i = 0; i < 9; i++) {
      let rolls = 0
      s = tickTag(
        play(s, () => {
          rolls++
          return 0.99
        })
      )
      perTick.push(rolls)
    }
    return perTick
  }

  it('decide on ticks of their own, one at a time', () => {
    expect(decisions(medium(FOUR), (s, random) => playTagCpus(s, [2, 3, 4], 'normal', random))).toEqual([1, 1, 1, 1, 1, 1, 1, 1, 1])
    expect(decisions(medium(FOUR), (s, random) => playTagCpus(s, [2, 4], 'normal', random))).toEqual([1, 1, 0, 1, 1, 0, 1, 1, 0])
  })

  it('close up once one is out', () => {
    expect(decisions({ ...medium(FOUR), out: { 3: 4 } }, (s, random) => playTagCpus(s, [2, 3, 4], 'normal', random))).toEqual([1, 1, 0, 1, 1, 0, 1, 1, 0])
  })

  it('leave the one in a round for two on every third tick', () => {
    expect(decisions(medium([1, 2]), (s, random) => playTagCpus(s, [2], 'normal', random))).toEqual([1, 0, 0, 1, 0, 0, 1, 0, 0])
  })
})

describe('whole rounds of CPUs, with every powerup', () => {
  interface Round {
    level: TagCpuDifficulty
    arena: TagArena
    rule: TagRule
    seats: readonly Player[]
  }
  // A round to its end: Least Time It's clock runs as long as a heat.
  function playRound({ level, arena, rule, seats }: Round): { s: TagState; used: number; dazes: number } {
    const random = seeded(seats.length * 100 + arena.length)
    const grid = computeGridSize(1133, 744, OLD.cellPx)
    let s = startTag(createTagState({ seats, grid, layout: 'faceToFace', p1OnRight: true, rule, arena, it: 2, ...OLD }))
    let used = 0
    let dazes = 0
    while (s.phase === 'playing') {
      const before = s
      s = playTagCpus(s, seats, level, random)
      for (const seat of ridersIn(s)) {
        if (before.players[seat]!.held !== null && s.players[seat]!.held === null) used++
        // A decision replaces what was queued before it.
        expect(s.players[seat]!.queuedDirection).toBeNull()
      }
      s = tickTag(s, TAG_POWERUPS, random)
      dazes += s.events.dazed.length
      for (const seat of seats) if (before.out[seat] !== undefined) expect(s.players[seat]).toBe(before.players[seat])
      if (rule === 'leastIt' && s.tick >= M.heatTicks) s = finishTagOnTime(s, rule)
    }
    return { s, used, dazes }
  }

  const rounds = (['open', 'pillars', 'gauntlet', 'portals'] as const).flatMap((arena) => [THREE, FOUR].flatMap((seats) => (['hotPotato', 'leastIt'] as const).map((rule) => ({ arena, rule, seats }))))
  it.each((['easy', 'normal', 'hard'] as const).flatMap((level) => rounds.map((round) => ({ level, ...round }))))('end: $level, $rule on $arena, seats $seats', (round) => {
    const { s, dazes } = playRound(round)
    // Hard makes up for Tangle every time, so nothing ever bumps it into the edge or a pillar.
    if (round.level === 'hard') expect(dazes).toBe(0)
    const places = Object.values(s.outcome!.places!)
    expect(places).toHaveLength(round.seats.length)
    expect(Math.min(...places)).toBe(1)
    if (round.rule === 'leastIt') expect(s.out).toEqual({})
    else {
      expect(s.tick).toBe((round.seats.length - 1) * M.heatTicks)
      expect(places.sort()).toEqual(round.seats)
    }
  })

  it.each(['easy', 'normal', 'hard'] as const)('keep the tags coming on %s, and use what they pick up', (level) => {
    const played = [THREE, FOUR].flatMap((seats) => (['open', 'pillars'] as const).map((arena) => playRound({ level, arena, rule: 'hotPotato', seats })))
    // Ten heats in all.
    expect(played.reduce((sum, { s }) => sum + s.tags, 0)).toBeGreaterThanOrEqual(8)
    expect(played.reduce((sum, { used }) => sum + used, 0)).toBeGreaterThan(0)
  })
})

describe('the last person going out', () => {
  const CORNERS = { 1: { x: 0, y: 39 }, 2: { x: 59, y: 0 }, 3: { x: 59, y: 39 }, 4: { x: 0, y: 0 } }
  // Nobody moves but to ride into the edge, so It is out as its heat ends.
  const heat = (seats: readonly Player[], it: Player, out = {}) => {
    let s: TagState = { ...setup(CORNERS, { seats, it }), out }
    for (const seat of seats) s = change(s, seat, { direction: seat === 1 || seat === 4 ? 'left' : 'right' })
    for (let i = 0; i < M.heatTicks; i++) s = tickTag(s)
    return s
  }

  it('ends the round, ranked as at a buzzer: the next It last and the rest sharing the place above', () => {
    const s = heat(FOUR, 1)
    expect(s.phase).toBe('playing')
    expect(s.it).toBe(4)
    const ended = finishTagWithoutPeople(s, [2, 3, 4])
    expect(ended.phase).toBe('roundOver')
    expect(ended.outcome).toEqual({ type: 'draw', places: { 1: 4, 2: 1, 3: 1, 4: 3 } })
    // Nothing left on the heat's clock.
    expect(ended.heatEndsAt).toBe(s.tick)
    expect(tickTag(ended)).toBe(ended)
  })

  it('gives it to the CPU that isn’t It, of two', () => {
    const s = heat(THREE, 1)
    expect(s.it).toBe(3)
    expect(finishTagWithoutPeople(s, [2, 3]).outcome).toEqual({ type: 'win', winner: 2, places: { 1: 3, 2: 1, 3: 2 } })
    // The same with a person and a CPU already out.
    const late = heat(FOUR, 1, { 4: 4 })
    expect(finishTagWithoutPeople(late, [2, 3, 4]).outcome).toEqual({ type: 'win', winner: 2, places: { 1: 3, 2: 1, 3: 2, 4: 4 } })
  })

  it('is the last: with another person still in, the round goes on', () => {
    const s = heat(FOUR, 1)
    expect(finishTagWithoutPeople(s, [2, 4])).toBe(s)
    expect(finishTagWithoutPeople(s, [])).toBe(s)
  })

  it('is only a party Hot Potato’s', () => {
    const two = setup({}, { seats: [1, 2] })
    expect(finishTagWithoutPeople(two, [2])).toBe(two)
    const least = setup({}, { rule: 'leastIt' })
    expect(finishTagWithoutPeople(least, [1, 2, 3, 4])).toBe(least)
  })
})

describe('useTagState with CPUs in a party', () => {
  const OPTIONS = { ...DEFAULT_TAG_OPTIONS, arena: 'open' as const }
  const PARAMS: UseTagStateParams = { seats: FOUR, width: 1320, height: 880, cellPx: 22, intervalMs: 50, layout: 'faceToFace', p1OnRight: true, options: OPTIONS, startingIt: 2, cpuSeats: [2, 3, 4], cpuDifficulty: 'hard', paused: false }

  beforeEach(() => {
    jest.useFakeTimers()
    const rafGlobal = globalThis as unknown as { requestAnimationFrame: (cb: (t: number) => void) => number; cancelAnimationFrame: (id: number) => void }
    rafGlobal.requestAnimationFrame = (cb) => setTimeout(() => cb(Date.now()), 16) as unknown as number
    rafGlobal.cancelAnimationFrame = () => {}
  })

  afterEach(() => {
    jest.useRealTimers()
  })

  const play = async (ms: number) => {
    await act(async () => {
      jest.advanceTimersByTime(ms)
    })
  }

  it.each([[[3]], [[2, 4]], [[2, 3, 4]]] as Player[][][])('steers seats %j and nobody else', async (cpuSeats) => {
    const { result } = await renderHook((props: UseTagStateParams) => useTagState(props), { initialProps: { ...PARAMS, cpuSeats } })
    await act(async () => {
      result.current.beginPlaying()
    })
    const headings = new Map(FOUR.map((seat) => [seat, new Set<Direction>()]))
    for (let i = 0; i < 40; i++) {
      await play(100)
      for (const seat of FOUR) headings.get(seat)!.add(result.current.state.players[seat]!.direction)
    }
    for (const seat of FOUR) {
      if (cpuSeats.includes(seat)) expect(headings.get(seat)!.size).toBeGreaterThan(1)
      else expect(headings.get(seat)!.size).toBe(1)
    }
  })

  it('ends the round as the only person goes out, with everyone’s place and nothing on the clock', async () => {
    // Person 1 starts as It, rides up into the edge and stays there.
    const { result } = await renderHook((props: UseTagStateParams) => useTagState(props), { initialProps: { ...PARAMS, startingIt: 1 as Player, cpuDifficulty: 'normal' as const } })
    await act(async () => {
      result.current.beginPlaying()
    })
    await play(TAG_HEAT_MS - 1000)
    expect(result.current.state.phase).toBe('playing')
    expect(result.current.state.it).toBe(1)
    await play(1500)
    const { phase, out, outcome, it: next } = result.current.state
    expect(phase).toBe('roundOver')
    expect(out).toEqual({ 1: 4 })
    const rest = ([2, 3, 4] as const).filter((seat) => seat !== next)
    expect(outcome).toEqual({ type: 'draw', places: { 1: 4, [next]: 3, [rest[0]]: 1, [rest[1]]: 1 } })
    expect(result.current.timeLeftMs).toBe(0)
  })

  it('goes on with another person in', async () => {
    const { result } = await renderHook((props: UseTagStateParams) => useTagState(props), { initialProps: { ...PARAMS, startingIt: 1 as Player, cpuSeats: [2, 4] as Player[] } })
    await act(async () => {
      result.current.beginPlaying()
    })
    await play(TAG_HEAT_MS + 500)
    expect(Object.keys(result.current.state.out)).toHaveLength(1)
    expect(result.current.state.phase).toBe('playing')
  })
})
