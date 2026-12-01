import { act, renderHook } from '@testing-library/react-native'

import { POWERUP_ALL_TYPES } from '@/games/trap/constants/game'
import { useGameState } from '@/games/trap/hooks/useGameState'
import type { ArenaVariant, CpuDifficulty, GameState, GridCell, Player, PlayerEffects, PlayerState, RoundSettings } from '@/games/trap/types'
import { applyCpuActivation, applyCpuTurn, playCpus, shouldCpuActivate } from '@/games/trap/utils/cpuAi'
import { buildPortalLookup, createInitialGameState, endWithoutPeople, seatsIn, startPlaying, tickGame } from '@/games/trap/utils/gameEngine'

// The CPU in a party: any of its seats but player 1's, any number of them.

let mockBoards = 0
jest.mock('@/shared/searchBoard', () => {
  const actual = jest.requireActual('@/shared/searchBoard')
  return {
    ...actual,
    makeSearchBoard: (...args: unknown[]) => {
      mockBoards++
      return actual.makeSearchBoard(...args)
    }
  }
})

const COLORS = { 1: '#2196f3', 2: '#f44336', 3: '#4caf50', 4: '#fdd835' }
const NO_EFFECTS: PlayerEffects = { speed: null, control: null, shield: null }
const SHIELDED: PlayerEffects = { ...NO_EFFECTS, shield: { expiresAtTick: 100 } }
const BOOSTED: PlayerEffects = { ...NO_EFFECTS, speed: { type: 'overdrive', multiplier: 2, expiresAtTick: 100 } }
const FROZEN: PlayerEffects = { ...NO_EFFECTS, speed: { type: 'stasis', multiplier: 0, expiresAtTick: 100 } }
const LEVELS: CpuDifficulty[] = ['easy', 'normal', 'hard']
const ARENAS: ArenaVariant[] = ['open', 'pillars', 'gauntlet', 'portals', 'underpass']

function ps(overrides: Partial<PlayerState> & Pick<PlayerState, 'trail' | 'direction'>): PlayerState {
  return { pendingDirection: null, queuedDirection: null, alive: true, color: '#000', heldPowerup: null, effects: NO_EFFECTS, crashCell: null, ...overrides }
}

function makeState(players: PlayerState[], overrides: Partial<GameState> = {}): GameState {
  const seats = ([1, 2, 3, 4] as const).slice(0, players.length)
  return {
    phase: 'playing',
    grid: { cols: 20, rows: 20 },
    seats,
    players: Object.fromEntries(seats.map((seat, i) => [seat, players[i]])) as GameState['players'],
    out: {},
    outcome: null,
    tick: 0,
    pickups: [],
    obstacles: [],
    portals: [],
    overpass: null,
    unsafeCells: [],
    ...overrides
  }
}

function rng(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

// A round with the CPU in every seat, player 1's included, played until it ends or for `ticks`.
function playRound(state: GameState, level: CpuDifficulty, { seed, powerups, ticks = Infinity, wrapEdges = false }: { seed: number; powerups: boolean; ticks?: number; wrapEdges?: boolean }, onTick?: (before: GameState, after: GameState) => void): GameState {
  const random = rng(seed)
  const portals = buildPortalLookup(state.portals)
  let round = startPlaying(state)
  while (round.phase === 'playing' && round.tick < ticks) {
    const before = round
    const { state: decided, occupied } = playCpus(round, round.seats, level, { powerups, portals, wrapEdges, random })
    round = tickGame(decided, occupied, 1, powerups ? POWERUP_ALL_TYPES : [], random, portals, wrapEdges)
    onTick?.(before, round)
  }
  return round
}

const board = (count: 3 | 4, arena: ArenaVariant, width = 600, height = 480) => createInitialGameState(width, height, 'faceToFace', COLORS, 8, true, arena, undefined, ([1, 2, 3, 4] as const).slice(0, count))

describe('whole rounds with the CPU in every seat', () => {
  describe.each(LEVELS)('at %s', (level) => {
    it.each(ARENAS.flatMap((arena) => [[arena, 3] as const, [arena, 4] as const]))('on %s with %i, every powerup on', (arena, count) => {
      const start = board(count, arena)
      if (arena === 'pillars' || arena === 'gauntlet') expect(start.obstacles.length).toBeGreaterThan(0)
      if (arena === 'portals') expect(start.portals.length).toBeGreaterThan(0)
      if (arena === 'underpass') expect(start.overpass).not.toBeNull()
      const used = new Set<Player>()
      const end = playRound(start, level, { seed: count * 10 + ARENAS.indexOf(arena), powerups: true, wrapEdges: arena === 'open' && count === 4 }, (before, after) => {
        for (const seat of after.seats) {
          // Out for good: no CPU plays a seat that's out.
          if (before.out[seat] !== undefined) expect(after.players[seat]).toBe(before.players[seat])
          if (before.players[seat]!.heldPowerup && after.players[seat]!.alive && !after.players[seat]!.heldPowerup) used.add(seat)
        }
      })
      expect(end.phase).toBe('roundOver')
      const { places } = end.outcome!
      expect(Object.keys(places!).map(Number)).toEqual([...start.seats])
      expect(Object.values(places!)).toContain(1)
      if (level === 'hard') expect(used.size).toBeGreaterThan(0)
    })
  })

  // The first ten seconds at the normal speed. A crash is forced only once the board has filled up.
  it.each([
    [3, 1366, 984],
    [4, 1366, 984],
    [4, 1000, 700]
  ] as const)('Mainframe doesn’t crash in an open board’s first ten seconds, %i of them on %i x %i', (count, width, height) => {
    const end = playRound(board(count, 'open', width, height), 'hard', { seed: 5, powerups: false, ticks: 150 })
    expect(seatsIn(end)).toEqual(end.seats)
  })

  it('nor in its first four with every powerup on', () => {
    for (let seed = 1; seed <= 4; seed++) {
      const end = playRound(board(4, 'open', 1000, 700), 'hard', { seed, powerups: true, ticks: 60 })
      expect(seatsIn(end)).toEqual(end.seats)
    }
  })
})

describe('the other riders’ heads', () => {
  // The CPU (seat 2 of two, 3 of four) at (10,10) heading right, with as much room every way, and another
  // rider at (12,10) coming straight at it: both could be in (11,10) this tick.
  const cpu = (overrides: Partial<PlayerState> = {}) =>
    ps({
      trail: [
        { x: 9, y: 10 },
        { x: 10, y: 10 }
      ],
      direction: 'right',
      ...overrides
    })
  const oncoming = (overrides: Partial<PlayerState> = {}) => ps({ trail: [{ x: 12, y: 10 }], direction: 'left', ...overrides })
  const far = (x: number, y: number) => ps({ trail: [{ x, y }], direction: 'up' })
  const party = (me: Partial<PlayerState> = {}, them: Partial<PlayerState> = {}, rest: Partial<GameState> = {}) => makeState([oncoming(them), far(1, 18), cpu(me), far(18, 18)], rest)
  // Straight on is nothing queued.
  const turnOf = (state: GameState, seat: Player = 3) => applyCpuTurn(state, seat, 'hard').players[seat]!.pendingDirection

  it('are kept clear of where there’s a way as good', () => {
    expect(['up', 'down']).toContain(turnOf(party()))
  })

  it.each(LEVELS)('at %s too', (level) => {
    for (let i = 0; i < 20; i++) expect(applyCpuTurn(party(), 3, level, { random: () => i / 20 }).players[3]!.pendingDirection).not.toBeNull()
  })

  it('are no part of a round for two', () => {
    expect(turnOf(makeState([oncoming(), cpu()]), 2)).toBeNull()
  })

  it('are ridden at where the other ways are walls, or pockets', () => {
    const wall = (...cells: [number, number][]): GridCell[] => cells.map(([x, y]) => ({ x, y }))
    expect(turnOf(party({}, {}, { obstacles: wall([10, 9], [10, 11]) }))).toBeNull()
    expect(turnOf(party({}, {}, { obstacles: wall([9, 9], [11, 9], [10, 8], [10, 11]) }))).toBeNull()
  })

  it('are left alone by the one turn left', () => {
    expect(turnOf(party({}, {}, { obstacles: [{ x: 10, y: 9 }] }))).toBe('down')
  })

  it('count from wherever a rider could turn to, and only a rider still in', () => {
    const beside = { trail: [{ x: 11, y: 9 }], direction: 'up' as const }
    expect(turnOf(party({}, { ...beside, direction: 'right' }))).not.toBeNull()
    // Heading up it can't turn back down into the cell.
    expect(turnOf(party({}, beside))).toBeNull()
    expect(turnOf(party({}, { alive: false, crashCell: { x: 11, y: 10 } }, { out: { 1: 4 } }))).toBeNull()
  })

  it('don’t move while frozen', () => {
    expect(turnOf(party({}, { effects: FROZEN }))).toBeNull()
  })

  it('reach two cells boosted, but not before a rider that’s there first', () => {
    const boosted = { trail: [{ x: 13, y: 10 }], effects: BOOSTED }
    expect(turnOf(party({}, boosted))).toBeNull()
    expect(turnOf(party({ effects: BOOSTED }, boosted))).not.toBeNull()
    expect(turnOf(party({ effects: BOOSTED }, { trail: [{ x: 13, y: 10 }] }))).not.toBeNull()
  })

  it('are ridden at with a Shield, unless theirs has one too', () => {
    expect(turnOf(party({ effects: SHIELDED }))).toBeNull()
    expect(turnOf(party({ effects: SHIELDED }, { effects: SHIELDED }))).not.toBeNull()
  })

  it('pass over and under on the Overpass', () => {
    const under = {
      trail: [
        { x: 11, y: 8 },
        { x: 11, y: 9 }
      ],
      direction: 'down' as const
    }
    expect(turnOf(party({}, under))).not.toBeNull()
    const overpass = { left: 11, top: 8, right: 15, bottom: 12, over: 'h' as const }
    expect(turnOf(party({}, under, { overpass }))).toBeNull()
    // Two on its bridge meet as anywhere.
    expect(turnOf(party({}, {}, { overpass }))).not.toBeNull()
  })
})

describe('a CPU’s powerups', () => {
  // Seat 4 is the nearest to seat 3, and seat 1 is in a pocket in the corner.
  const pocket = [
    { x: 3, y: 0 },
    { x: 3, y: 1 },
    { x: 3, y: 2 },
    { x: 0, y: 3 },
    { x: 1, y: 3 },
    { x: 2, y: 3 },
    { x: 3, y: 3 }
  ]
  const holding = (held: PlayerState['heldPowerup'], boxedIn: 1 | 4): GameState => {
    const inPocket = ps({ trail: [{ x: 1, y: 1 }], direction: 'right' })
    const inTheOpen = (x: number, y: number) => ps({ trail: [{ x, y }], direction: 'up' })
    return boxedIn === 4 ? makeState([inTheOpen(18, 18), inTheOpen(18, 10), ps({ trail: [{ x: 6, y: 1 }], direction: 'down', heldPowerup: held }), inPocket], { obstacles: pocket }) : makeState([inPocket, inTheOpen(18, 18), ps({ trail: [{ x: 14, y: 10 }], direction: 'down', heldPowerup: held }), inTheOpen(17, 10)], { obstacles: pocket })
  }
  const never = { random: () => 0.99 }

  it.each(['hack', 'overclock', 'stasis'] as const)('%s waits for the nearest rider to be boxed in, and hits it', (held) => {
    expect(shouldCpuActivate(holding(held, 1), 3, 'hard', never)).toBe(false)
    const before = holding(held, 4)
    const after = applyCpuActivation(before, 3, 'hard', never)
    expect(after.players[3]!.heldPowerup).toBeNull()
    expect(after.players[4]!.effects).not.toEqual(NO_EFFECTS)
    for (const seat of [1, 2] as const) expect(after.players[seat]).toBe(before.players[seat])
  })

  it('Prune cuts the nearest rider’s trail', () => {
    const before = holding('prune', 4)
    const trail = [
      { x: 0, y: 0 },
      { x: 0, y: 1 },
      { x: 1, y: 1 }
    ]
    const riding = { ...before, players: { ...before.players, 4: ps({ ...before.players[4]!, trail }) } }
    const after = applyCpuActivation(riding, 3, 'hard', never)
    expect(after.players[4]!.trail).toEqual(trail.slice(1))
  })

  it('pass over a nearer rider that’s out', () => {
    const state = holding('stasis', 1)
    const out = { ...state, players: { ...state.players, 4: ps({ ...state.players[4]!, alive: false, crashCell: { x: 17, y: 9 } }), 2: ps({ ...state.players[2], alive: false, crashCell: { x: 18, y: 17 } }) }, out: { 2: 3, 4: 3 } }
    expect(applyCpuActivation(out, 3, 'hard', never).players[1].effects.speed?.type).toBe('stasis')
  })

  it('are its own to use, whichever seat it has', () => {
    for (const seat of [1, 2, 3, 4] as const) {
      const state = makeState([1, 2, 3, 4].map((each) => ps({ trail: [{ x: each * 4, y: 10 }], direction: 'up', heldPowerup: each === seat ? 'overdrive' : null })))
      const { state: played } = playCpus(state, [1, 2, 3, 4], 'hard', { powerups: true })
      expect(played.players[seat]!.effects.speed?.type).toBe('overdrive')
      for (const other of [1, 2, 3, 4] as const) if (other !== seat) expect(played.players[other]!.effects).toEqual(NO_EFFECTS)
    }
  })
})

describe('a tick with several CPUs', () => {
  const riding = () => startPlaying(board(4, 'open'))

  it('plays the seats it’s told, and leaves everyone else alone', () => {
    const state = riding()
    const queued = { ...state, players: { ...state.players, 1: { ...state.players[1], pendingDirection: 'left' as const } } }
    // Seats 2 and 4 with a wall right ahead.
    const walls = [2, 4].map((seat) => {
      const { trail, direction } = state.players[seat as Player]!
      return direction === 'down' ? { x: trail[0].x, y: trail[0].y + 1 } : { x: trail[0].x + 1, y: trail[0].y }
    })
    const { state: played } = playCpus({ ...queued, obstacles: walls }, [2, 4], 'hard', { powerups: true })
    expect(played.players[1]).toBe(queued.players[1])
    expect(played.players[3]).toBe(queued.players[3])
    expect(played.players[2].pendingDirection).not.toBeNull()
    expect(played.players[4]!.pendingDirection).not.toBeNull()
  })

  it('reads the board once between them, and again only when a Prune cuts a trail', () => {
    const state = riding()
    mockBoards = 0
    const { occupied } = playCpus(state, [2, 3, 4], 'hard', { powerups: true })
    expect(mockBoards).toBe(1)
    expect(occupied.size).toBe(4)

    const trail = Array.from({ length: 10 }, (_, i) => ({ x: 20 + i, y: 30 }))
    const held = { ...state, players: { ...state.players, 1: { ...state.players[1], trail, direction: 'right' as const }, 2: { ...state.players[2], heldPowerup: 'overdrive' as const }, 3: { ...state.players[3]!, heldPowerup: 'overdrive' as const } } }
    mockBoards = 0
    expect(playCpus(held, [2, 3, 4], 'hard', { powerups: true }).occupied.size).toBe(13)
    expect(mockBoards).toBe(1)

    const pruning = { ...held, players: { ...held.players, 3: { ...held.players[3]!, trail: [{ x: 31, y: 31 }], heldPowerup: 'prune' as const } } }
    mockBoards = 0
    const pruned = playCpus(pruning, [2, 3, 4], 'hard', { powerups: true, random: () => 0 })
    expect(pruned.state.players[1].trail).toHaveLength(5)
    expect(pruned.occupied.size).toBe(8)
    expect(mockBoards).toBe(2)
  })

  it('searches nothing once they’re all out', () => {
    const state = riding()
    const gone = { ...state, players: { ...state.players, 2: { ...state.players[2], alive: false } }, out: { 2: 4 } }
    mockBoards = 0
    const played = playCpus(gone, [2], 'hard', { powerups: true })
    expect(played.state).toBe(gone)
    expect(played.occupied.size).toBe(3)
    expect(mockBoards).toBe(0)
  })
})

describe('the last person going out', () => {
  // Each a step from the edge, or far from it.
  const crashing = (y: number) => ps({ trail: [{ x: 19, y }], direction: 'right' })
  const riding = (y: number) => ps({ trail: [{ x: 1, y }], direction: 'right' })
  const gone = (y: number) => ps({ trail: [{ x: 19, y }], direction: 'right', alive: false, crashCell: { x: 20, y } })
  const tick = (state: GameState, people: readonly Player[]) => endWithoutPeople(state, tickGame(state), people)

  it('ends the round, the CPUs left first together', () => {
    const before = makeState([crashing(2), riding(5), riding(8), riding(11)])
    const after = tick(before, [1])
    expect(after.phase).toBe('roundOver')
    expect(after.outcome).toEqual({ type: 'draw', places: { 1: 4, 2: 1, 3: 1, 4: 1 } })
    expect(seatsIn(after)).toEqual([2, 3, 4])
    // Not one of those that went out while others rode on: its crash plays out before the result card.
    expect(after.out).toBe(before.out)
    expect(after.players[1].crashCell).toEqual({ x: 20, y: 2 })
  })

  it('keeps the places of everyone out before', () => {
    const after = tick(makeState([gone(2), riding(5), crashing(8), riding(11)], { out: { 1: 4 } }), [1, 3])
    expect(after.outcome).toEqual({ type: 'draw', places: { 1: 4, 2: 1, 3: 3, 4: 1 } })
    expect(after.out).toEqual({ 1: 4 })
  })

  it('shares a place between a person and a CPU that go out together', () => {
    const after = tick(makeState([crashing(2), crashing(5), riding(8), riding(11)]), [1])
    expect(after.outcome).toEqual({ type: 'draw', places: { 1: 3, 2: 3, 3: 1, 4: 1 } })
  })

  it('leaves one CPU to win it, and the last of everyone crashing together to a draw', () => {
    expect(tick(makeState([crashing(2), gone(5), riding(8)], { out: { 2: 3 } }), [1]).outcome).toEqual({ type: 'win', winner: 3, places: { 1: 2, 2: 3, 3: 1 } })
    expect(tick(makeState([crashing(2), gone(5), crashing(8)], { out: { 2: 3 } }), [1]).outcome).toEqual({ type: 'draw', places: { 1: 1, 2: 3, 3: 1 } })
  })

  it('is nothing to a round with a person still in, or to a round for two', () => {
    const before = makeState([crashing(2), riding(5), riding(8), riding(11)])
    const ticked = tickGame(before)
    expect(endWithoutPeople(before, ticked, [1, 3])).toBe(ticked)
    expect(ticked.out).toEqual({ 1: 4 })
    const two = tickGame(makeState([riding(2), riding(5)]))
    expect(endWithoutPeople(two, two, [])).toBe(two)
    const over = tickGame(makeState([crashing(2), riding(5)]))
    expect(endWithoutPeople(over, over, [1])).toBe(over)
    expect(over.outcome).toEqual({ type: 'win', winner: 2 })
  })
})

describe('the round hook', () => {
  const SETTINGS: RoundSettings = { speedTier: 'fast', speedRampEnabled: false, gameMode: 'party', cpuDifficulty: 'hard', gridSizeTier: 'medium', trailSpeedTier: 'off', controlScheme: { 1: 'wasd', 2: 'arrows' }, enabledPowerups: [], arenaVariant: 'open', extendIntoSafeArea: false, partyFullScreen: true, wrapEdges: false }
  const FOUR: readonly Player[] = [1, 2, 3, 4]
  const THREE: readonly Player[] = [1, 2, 3]

  beforeEach(() => {
    jest.useFakeTimers()
    jest.spyOn(globalThis, 'requestAnimationFrame').mockImplementation((callback) => {
      setTimeout(() => callback(Date.now()), 16)
      return 1
    })
    jest.spyOn(globalThis, 'cancelAnimationFrame').mockImplementation(() => undefined)
  })
  afterEach(() => {
    jest.restoreAllMocks()
    jest.useRealTimers()
  })

  async function start(seats: readonly Player[], cpuSeats: readonly Player[], width: number, height: number) {
    const { result } = await renderHook(() => useGameState(width, height, SETTINGS, COLORS, 'faceToFace', true, undefined, false, seats, cpuSeats))
    await act(async () => result.current.beginPlaying())
    const until = async (done: (state: GameState) => boolean) => {
      for (let i = 0; i < 400 && !done(result.current.state); i++) {
        await act(async () => {
          jest.advanceTimersByTime(50)
        })
      }
      return result.current.state
    }
    return { result, until }
  }
  const straight = ({ trail }: PlayerState) => new Set(trail.map(({ x }) => x)).size === 1 || new Set(trail.map(({ y }) => y)).size === 1

  it('plays the CPU’s seats by themselves and nobody else’s, and ends with the last person', async () => {
    // Nobody steers: seats 1 and 3 ride straight on at their edges, seat 1's the nearer, and the CPUs turn
    // off theirs.
    const { until } = await start(FOUR, [2, 4], 1000, 600)
    const one = await until(({ out }) => out[1] !== undefined)
    expect(one.phase).toBe('playing')
    expect(one.out).toEqual({ 1: 4 })
    const end = await until(({ phase }) => phase === 'roundOver')
    expect(end.phase).toBe('roundOver')
    expect(end.outcome).toEqual({ type: 'draw', places: { 1: 4, 2: 1, 3: 3, 4: 1 } })
    expect(end.out).toEqual({ 1: 4 })
    expect(straight(end.players[1])).toBe(true)
    expect(straight(end.players[3]!)).toBe(true)
    expect(straight(end.players[2])).toBe(false)
  })

  it('ends for one person among three CPUs as they go out', async () => {
    const { until } = await start(FOUR, [2, 3, 4], 1000, 600)
    const end = await until(({ phase }) => phase === 'roundOver')
    expect(end.outcome).toEqual({ type: 'draw', places: { 1: 4, 2: 1, 3: 1, 4: 1 } })
    expect(end.players[1].alive).toBe(false)
    expect(end.out).toEqual({})
  })

  it('gives the round to the one CPU left', async () => {
    const { until } = await start(THREE, [2], 800, 800)
    const end = await until(({ phase }) => phase === 'roundOver')
    expect(end.outcome).toMatchObject({ type: 'win', winner: 2, places: { 2: 1 } })
    expect(seatsIn(end)).toEqual([2])
  })

  it('turns a person among CPUs their way', async () => {
    const { result, until } = await start(THREE, [2, 3], 1000, 600)
    await act(async () => result.current.turn(1, 'left'))
    const turned = await until(({ tick }) => tick >= 3)
    expect(turned.players[1].direction).toBe('left')
    expect(seatsIn(turned)).toEqual(THREE)
  })
})
