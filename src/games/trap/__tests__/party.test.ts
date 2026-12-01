import { POWERUP_ALL_TYPES, POWERUP_EFFECT_DURATION_TICKS, POWERUP_PRUNE_FRACTION } from '@/games/trap/constants/game'
import type { ArenaVariant, GameState, GridCell, Player, PlayerEffects, PlayerState } from '@/games/trap/types'
import { applyActivation, applyTurnIntent, buildOccupiedSet, createInitialGameState, seatsIn, startPlaying, tickGame } from '@/games/trap/utils/gameEngine'
import { trailKeys } from '@/games/trap/utils/overpass'
import { makeSearchBoard } from '@/shared/searchBoard'

// Trap with three and four riders: a crash puts a rider out and the rest ride on, until one is left.

const COLORS = { 1: '#2196f3', 2: '#f44336', 3: '#4caf50', 4: '#fdd835' }
// A 13-inch iPad on its side.
const IPAD = { width: 1366, height: 1024, cellPx: 8 }
const NO_EFFECTS: PlayerEffects = { speed: null, control: null, shield: null }
const SHIELDED: PlayerEffects = { ...NO_EFFECTS, shield: { expiresAtTick: 100 } }
const BOOSTED: PlayerEffects = { ...NO_EFFECTS, speed: { type: 'overdrive', multiplier: 2, expiresAtTick: 100 } }
const FROZEN: PlayerEffects = { ...NO_EFFECTS, speed: { type: 'stasis', multiplier: 0, expiresAtTick: 100 } }

function ps(overrides: Partial<PlayerState> & Pick<PlayerState, 'trail' | 'direction'>): PlayerState {
  return { pendingDirection: null, queuedDirection: null, alive: true, color: '#000', heldPowerup: null, effects: NO_EFFECTS, crashCell: null, ...overrides }
}

// Cells along a row, left to right or right to left, as a rider going that way rode them.
const row = (y: number, from: number, to: number): GridCell[] => Array.from({ length: Math.abs(to - from) + 1 }, (_, i) => ({ x: from + i * Math.sign(to - from || 1), y }))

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

// Far from everything else, going its own way.
const bystander = (y: number) => ps({ trail: [{ x: 1, y }], direction: 'right' })

const initial = (seats: readonly Player[], arena: ArenaVariant = 'open') => createInitialGameState(IPAD.width, IPAD.height, 'faceToFace', COLORS, IPAD.cellPx, true, arena, undefined, seats)

describe('where three and four riders start', () => {
  it.each([
    [[1, 2, 3, 4], { 1: 'up', 2: 'down', 3: 'left', 4: 'right' }],
    [[1, 2, 3], { 1: 'up', 2: 'down', 3: 'left' }]
  ] as [Player[], Partial<Record<Player, string>>][])('each rider in its own part of the board, heading round in a pinwheel (%j)', (seats, headings) => {
    const state = initial(seats)
    expect(state.seats).toEqual(seats)
    expect(Object.keys(state.players).map(Number)).toEqual(seats)
    expect(state.out).toEqual({})
    const { cols, rows } = state.grid
    const near = (seat: Player) => state.players[seat]!.trail[0].y >= rows / 2
    const left = (seat: Player) => state.players[seat]!.trail[0].x < cols / 2
    for (const seat of seats) {
      const rider = state.players[seat]!
      expect(rider.trail).toHaveLength(1)
      expect(rider.direction).toBe(headings[seat])
      expect(rider.color).toBe(COLORS[seat])
      expect(rider.alive).toBe(true)
      expect(near(seat)).toBe(seat === 1 || seat === 3)
    }
    expect(left(1)).toBe(true)
    expect(left(3)).toBe(false)
    if (seats.length === 4) {
      expect(left(4)).toBe(true)
      expect(left(2)).toBe(false)
    } else expect(state.players[2].trail[0].x).toBe(Math.floor(cols / 2))
  })

  it.each(['open', 'pillars', 'gauntlet', 'portals', 'underpass'] as ArenaVariant[])('with a clear ride ahead of everyone on %s', (arena) => {
    for (const seats of [
      [1, 2, 3],
      [1, 2, 3, 4]
    ] as Player[][]) {
      let state = startPlaying(initial(seats, arena))
      if (arena === 'pillars' || arena === 'gauntlet') expect(state.obstacles.length).toBeGreaterThan(0)
      if (arena === 'portals') expect(state.portals).toHaveLength(2)
      if (arena === 'underpass') expect(state.overpass).not.toBeNull()
      for (let i = 0; i < 10; i++) state = tickGame(state)
      expect(seatsIn(state)).toEqual(seats)
    }
  })
})

describe('a head-on', () => {
  // Riders 1, 2 and 3 all about to step into (10,10), rider 4 far off.
  const converging = (effects: [PlayerEffects, PlayerEffects, PlayerEffects] = [NO_EFFECTS, NO_EFFECTS, NO_EFFECTS]) => [ps({ trail: row(10, 5, 9), direction: 'right', effects: effects[0] }), ps({ trail: row(10, 15, 11), direction: 'left', effects: effects[1] }), ps({ trail: [{ x: 10, y: 9 }], direction: 'down', effects: effects[2] })]

  it('between three crashes all three, and the last rider wins', () => {
    const next = tickGame(makeState([...converging(), bystander(18)]))
    expect(next.phase).toBe('roundOver')
    expect(next.outcome).toEqual({ type: 'win', winner: 4, places: { 1: 2, 2: 2, 3: 2, 4: 1 } })
    for (const seat of [1, 2, 3] as const) {
      expect(next.players[seat]!.alive).toBe(false)
      expect(next.players[seat]!.crashCell).toEqual({ x: 10, y: 10 })
      expect(next.players[seat]!.trail.at(-1)).toEqual({ x: 10, y: 10 })
    }
    expect(next.players[4]!.alive).toBe(true)
  })

  it('between everyone left is a draw between them', () => {
    const next = tickGame(makeState(converging()))
    expect(next.outcome).toEqual({ type: 'draw', places: { 1: 1, 2: 1, 3: 1 } })
  })

  it('is won by a lone shielded rider among three, who rides on', () => {
    const next = tickGame(makeState([...converging([NO_EFFECTS, SHIELDED, NO_EFFECTS]), bystander(18)]))
    expect(next.phase).toBe('playing')
    expect(seatsIn(next)).toEqual([2, 4])
    expect(next.out).toEqual({ 1: 3, 3: 3 })
    expect(next.players[2].trail.at(-1)).toEqual({ x: 10, y: 10 })
    expect(next.players[2].effects.shield).toEqual({ expiresAtTick: 100 })
    // On through where rider 1's trail was, without its Shield saving it from anything.
    const after = tickGame({ ...next, players: { ...next.players, 2: { ...next.players[2], effects: NO_EFFECTS } } })
    expect(after.players[2].trail.at(-1)).toEqual({ x: 9, y: 10 })
    expect(seatsIn(after)).toEqual([2, 4])
  })

  it('crashes two shielded riders like any, and the third with them', () => {
    const next = tickGame(makeState([...converging([SHIELDED, SHIELDED, NO_EFFECTS]), bystander(18)]))
    expect(next.outcome).toEqual({ type: 'win', winner: 4, places: { 1: 2, 2: 2, 3: 2, 4: 1 } })
  })

  it('won on a fourth rider’s trail breaks that trail, as riding into it would', () => {
    const wall = ps({ trail: row(10, 10, 10), direction: 'up', effects: FROZEN })
    const trail = [...row(12, 12, 12), { x: 12, y: 11 }, { x: 11, y: 11 }, { x: 10, y: 11 }, { x: 10, y: 10 }, { x: 10, y: 9 }, { x: 10, y: 8 }]
    const next = tickGame(makeState([ps({ trail: row(10, 5, 9), direction: 'right', effects: SHIELDED }), ps({ trail: row(10, 14, 11), direction: 'left' }), { ...wall, trail }, bystander(18)]))
    expect(next.phase).toBe('playing')
    expect(next.out).toEqual({ 2: 4 })
    expect(next.players[1].trail.at(-1)).toEqual({ x: 10, y: 10 })
    expect(next.players[3]!.trail).toEqual([
      { x: 10, y: 9 },
      { x: 10, y: 8 }
    ])
  })
})

describe('going out', () => {
  const edge = (y: number) => ps({ trail: row(y, 15, 19), direction: 'right' })

  it('lets the rest ride on, the first out of four fourth', () => {
    const state = makeState([bystander(2), edge(5), bystander(8), bystander(11)])
    const next = tickGame(state)
    expect(next.phase).toBe('playing')
    expect(next.outcome).toBeNull()
    expect(next.tick).toBe(1)
    expect(next.out).toEqual({ 2: 4 })
    expect(seatsIn(next)).toEqual([1, 3, 4])
    expect(next.players[2].crashCell).toEqual({ x: 20, y: 5 })
    for (const seat of [1, 3, 4] as const) expect(next.players[seat]!.trail).toHaveLength(2)
  })

  it('shares a place between riders that crash on one tick while two or more ride on', () => {
    const next = tickGame(makeState([bystander(2), edge(5), edge(8), bystander(11)]))
    expect(next.out).toEqual({ 2: 3, 3: 3 })
    expect(next.phase).toBe('playing')
  })

  it('gives every place in a four-rider round, one crash at a time', () => {
    let state = makeState([ps({ trail: row(2, 1, 1), direction: 'right' }), ps({ trail: row(5, 1, 8), direction: 'right' }), ps({ trail: row(8, 1, 12), direction: 'right' }), ps({ trail: row(11, 1, 16), direction: 'right' })])
    const outs: GameState['out'][] = []
    while (state.phase === 'playing') {
      const before = state.out
      state = tickGame(state)
      if (state.out !== before) outs.push(state.out)
    }
    expect(outs).toEqual([{ 4: 4 }, { 4: 4, 3: 3 }])
    expect(state.outcome).toEqual({ type: 'win', winner: 1, places: { 1: 1, 2: 2, 3: 3, 4: 4 } })
    expect(state.players[1].alive).toBe(true)
  })

  it('keeps the same `out` until someone goes out', () => {
    const state = makeState([bystander(2), bystander(5), bystander(8)])
    expect(tickGame(state).out).toBe(state.out)
  })

  it('is a draw between the last two when they crash together, the one before them third', () => {
    const state = makeState([edge(2), ps({ trail: [{ x: 1, y: 15 }], direction: 'left', alive: false, crashCell: { x: 0, y: 15 } }), edge(8)], { out: { 2: 3 } })
    const next = tickGame(state)
    expect(next.phase).toBe('roundOver')
    expect(next.outcome).toEqual({ type: 'draw', places: { 1: 1, 2: 3, 3: 1 } })
  })

  it('ends the round for the last rider riding there and then, on the step of a boosted tick that left it alone', () => {
    // Rider 1 is a step from the edge with two to ride: on its second it would crash too.
    const next = tickGame(makeState([ps({ trail: row(2, 17, 18), direction: 'right', effects: BOOSTED }), edge(5), edge(8)]))
    expect(next.outcome).toEqual({ type: 'win', winner: 1, places: { 1: 1, 2: 2, 3: 2 } })
    expect(next.players[1].trail.at(-1)).toEqual({ x: 19, y: 2 })
  })

  it('leaves a round for two ending with its first crash, with no places', () => {
    const next = tickGame(makeState([bystander(2), edge(5)]))
    expect(next.phase).toBe('roundOver')
    expect(next.outcome).toEqual({ type: 'win', winner: 1 })
    expect(next.out).toEqual({})
  })
})

describe('a rider that is out', () => {
  // Rider 2 went out with a wall of trail down column 10; riders 1, 3 and 4 ride on.
  const wall = Array.from({ length: 15 }, (_, y) => ({ x: 10, y: y + 2 }))
  const outRider = ps({ trail: wall, direction: 'down', alive: false, crashCell: wall[wall.length - 1] })
  const riders = (overrides: Partial<PlayerState> = {}) => [ps({ trail: row(5, 6, 9), direction: 'right', ...overrides }), outRider, bystander(18), ps({ trail: [{ x: 1, y: 1 }], direction: 'right' })]
  const state = (overrides: Partial<PlayerState> = {}, rest: Partial<GameState> = {}) => makeState(riders(overrides), { out: { 2: 4 }, ...rest })

  it('frees its cells: another rides through its trail, and it blocks no search', () => {
    const before = state()
    const occupied = buildOccupiedSet(before.players, before.obstacles)
    for (const cell of wall) expect(occupied.has(`${cell.x},${cell.y}`)).toBe(false)
    const board = makeSearchBoard(before.grid, occupied)
    const open = makeSearchBoard(before.grid, buildOccupiedSet({ ...before.players, 2: ps({ trail: [{ x: 9, y: 5 }], direction: 'up' }) }))
    expect(board.cells).toEqual(open.cells)

    let next = before
    for (let i = 0; i < 3; i++) next = tickGame(next)
    expect(seatsIn(next)).toEqual([1, 3, 4])
    expect(next.players[1].trail.at(-1)).toEqual({ x: 12, y: 5 })
  })

  it('frees them from the next step of the tick it crashed on, for a boosted rider', () => {
    // Rider 2 crashes into rider 3's trail on the first step; rider 1's second is onto rider 2's.
    const crossing = makeState([ps({ trail: row(5, 6, 8), direction: 'right', effects: BOOSTED }), ps({ trail: Array.from({ length: 6 }, (_, i) => ({ x: 10, y: 2 + i })), direction: 'down' }), ps({ trail: row(8, 15, 4), direction: 'up' }), ps({ trail: [{ x: 1, y: 1 }], direction: 'right' })])
    const next = tickGame(crossing)
    expect(next.out).toEqual({ 2: 4 })
    expect(next.players[1].trail.at(-1)).toEqual({ x: 10, y: 5 })
    expect(next.players[1].alive).toBe(true)
  })

  it('leaves an arena wall it had shielded through where it is', () => {
    const through = makeState([ps({ trail: row(5, 6, 9), direction: 'right' }), outRider, bystander(18)], { out: { 2: 3 }, obstacles: [{ x: 10, y: 5 }] })
    expect(tickGame(through).players[1].alive).toBe(false)
  })

  it('crashes a rider that rode into its trail on the same step it crashed', () => {
    const next = tickGame(makeState([ps({ trail: row(5, 6, 9), direction: 'right' }), ps({ trail: wall.slice(0, 10), direction: 'down' }), ps({ trail: row(12, 15, 4), direction: 'up' }), bystander(18)]))
    expect(next.out).toEqual({ 1: 3, 2: 3 })
  })

  it('never changes again that round, and takes no turns, boxes or effects', () => {
    // A box one cell from its head, and rider 1's Overclock with it the nearest.
    const before = state({ heldPowerup: 'overclock' }, { pickups: [{ id: 'box', type: 'shield', cell: { x: 11, y: 16 } }] })
    expect(applyTurnIntent(before, 2, 'left')).toBe(before)
    expect(applyActivation({ ...before, players: { ...before.players, 2: { ...outRider, heldPowerup: 'overdrive' } } }, 2).players[2].effects).toEqual(NO_EFFECTS)
    let next = applyActivation(before, 1)
    for (let i = 0; i < 4; i++) next = tickGame(next, undefined, 0.5, POWERUP_ALL_TYPES, () => 0.5)
    expect(next.players[2]).toBe(outRider)
    expect(next.pickups.map((pickup) => pickup.id)).toEqual(['box'])
  })

  it('goes out with nothing queued, held or in force', () => {
    // Two turns queued: up off the board, and left after it.
    const rider = ps({ trail: row(0, 15, 19), direction: 'right', pendingDirection: 'up', queuedDirection: 'left', heldPowerup: 'stasis', effects: { ...SHIELDED, control: { type: 'hack', expiresAtTick: 50 } } })
    const next = tickGame(makeState([bystander(2), rider, bystander(9)]))
    expect(next.players[2]).toEqual(ps({ trail: rider.trail, direction: 'right', alive: false, crashCell: { x: 19, y: -1 } }))
    expect(next.out).toEqual({ 2: 3 })
  })

  it('counts for nothing in where a box lands: its trail and head are free for one', () => {
    // Riders frozen in the corners; the same box with the out rider's wall there as without it, for
    // every cell the random number can pick.
    const corner = (x: number, y: number) => ps({ trail: [{ x, y }], direction: 'right', effects: FROZEN })
    const boxes = (second: PlayerState) => Array.from({ length: 200 }, (_, i) => tickGame(makeState([corner(0, 0), second, corner(19, 19)], { out: { 2: 3 } }), undefined, 1, POWERUP_ALL_TYPES, () => i / 200).pickups[0].cell)
    const withWall = boxes(outRider)
    expect(withWall).toEqual(boxes({ ...outRider, trail: [{ x: 0, y: 19 }] }))
    const onWall = new Set(wall.map(({ x, y }) => `${x},${y}`))
    expect(withWall.some(({ x, y }) => onWall.has(`${x},${y}`))).toBe(true)
  })

  it('leaves its cells free for a box on the very tick it crashes', () => {
    const crashing = makeState([ps({ trail: [{ x: 0, y: 0 }], direction: 'right', effects: FROZEN }), ps({ trail: [...row(10, 2, 19)], direction: 'right' }), ps({ trail: [{ x: 0, y: 19 }], direction: 'right', effects: FROZEN })])
    const boxes = Array.from({ length: 200 }, (_, i) => tickGame(crashing, undefined, 1, POWERUP_ALL_TYPES, () => i / 200).pickups[0].cell)
    expect(boxes.some(({ y }) => y === 10)).toBe(true)
  })

  it('does so for what it rode earlier in that tick too', () => {
    // Boosted: onto (10,10), then into rider 3's trail down column 11, which keeps boxes off columns 10 to 12.
    const column = Array.from({ length: 16 }, (_, y) => ({ x: 11, y }))
    const crashing = makeState([ps({ trail: [{ x: 0, y: 0 }], direction: 'right', effects: FROZEN }), ps({ trail: row(10, 2, 9), direction: 'right', effects: BOOSTED }), ps({ trail: column, direction: 'down', effects: FROZEN })])
    const boxes = Array.from({ length: 400 }, (_, i) => tickGame(crashing, undefined, 1, POWERUP_ALL_TYPES, () => i / 400).pickups[0].cell)
    expect(tickGame(crashing).out).toEqual({ 2: 3 })
    expect(boxes).toContainEqual({ x: 9, y: 10 })
  })
})

describe('a powerup aimed at the other rider', () => {
  // Rider 3 is the nearest to rider 1 but for rider 2, who's out.
  const aimed = (held: PlayerState['heldPowerup']) => makeState([ps({ trail: row(10, 1, 8), direction: 'right', heldPowerup: held }), ps({ trail: row(11, 1, 8), direction: 'right', alive: false, crashCell: { x: 9, y: 11 } }), ps({ trail: row(14, 1, 12), direction: 'right' }), ps({ trail: row(3, 1, 18), direction: 'right' })], { out: { 2: 4 }, tick: 7 })

  it.each(['stasis', 'overclock', 'hack'] as const)('%s hits the nearest rider still in', (type) => {
    const before = aimed(type)
    const next = applyActivation(before, 1)
    const hit = type === 'hack' ? next.players[3]!.effects.control : next.players[3]!.effects.speed
    expect(hit).toMatchObject({ type, expiresAtTick: 7 + POWERUP_EFFECT_DURATION_TICKS[type] })
    expect(next.players[1].heldPowerup).toBeNull()
    expect(next.players[1].effects).toEqual(NO_EFFECTS)
    expect(next.players[2]).toBe(before.players[2])
    expect(next.players[4]).toBe(before.players[4])
  })

  it('Prune cuts the nearest rider’s trail and nobody else’s', () => {
    const before = aimed('prune')
    const next = applyActivation(before, 1)
    const { length } = before.players[3]!.trail
    expect(next.players[3]!.trail).toEqual(before.players[3]!.trail.slice(Math.floor(length * POWERUP_PRUNE_FRACTION)))
    expect(next.players[1].trail).toBe(before.players[1].trail)
    expect(next.players[2]).toBe(before.players[2])
    expect(next.players[4]).toBe(before.players[4])
  })

  it('goes to the next seat round from two as near', () => {
    const tied = (held: Player) => {
      const at = (x: number, y: number, seat: Player) => ps({ trail: [{ x, y }], direction: 'right', heldPowerup: seat === held ? 'stasis' : null })
      return makeState([at(10, 14, 1), at(10, 6, 2), at(14, 10, 3), at(6, 10, 4)])
    }
    expect(applyActivation(tied(1), 1).players[3]!.effects.speed?.type).toBe('stasis')
    expect(applyActivation(tied(3), 3).players[1].effects.speed?.type).toBe('stasis')
    expect(applyActivation(tied(2), 2).players[3]!.effects.speed?.type).toBe('stasis')
    expect(applyActivation(tied(4), 4).players[1].effects.speed?.type).toBe('stasis')
  })

  it.each(['overdrive', 'shield'] as const)('%s stays the holder’s own', (type) => {
    const before = aimed(type)
    const next = applyActivation(before, 1)
    expect(next.players[1].effects).not.toEqual(NO_EFFECTS)
    for (const seat of [2, 3, 4] as const) expect(next.players[seat]).toBe(before.players[seat])
  })
})

describe('the rest of a tick, rider by rider', () => {
  it('a Shield breaks whichever trail it meets', () => {
    const column = Array.from({ length: 8 }, (_, i) => ({ x: 10, y: 2 + i }))
    const next = tickGame(makeState([ps({ trail: row(5, 6, 9), direction: 'right', effects: SHIELDED }), bystander(12), bystander(15), ps({ trail: column, direction: 'down', effects: FROZEN })]))
    expect(seatsIn(next)).toEqual([1, 2, 3, 4])
    expect(next.players[4]!.trail).toEqual(column.slice(4))
  })

  it('a box goes to the first rider checked of two that reach it at once', () => {
    const next = tickGame(makeState([bystander(1), bystander(19), ps({ trail: [{ x: 8, y: 10 }], direction: 'right' }), ps({ trail: [{ x: 12, y: 10 }], direction: 'left' })], { pickups: [{ id: 'box', type: 'hack', cell: { x: 10, y: 10 } }] }), undefined, 1, POWERUP_ALL_TYPES, () => 0)
    expect(next.players[3]!.heldPowerup).toBe('hack')
    expect(next.players[4]!.heldPowerup).toBeNull()
  })

  it('riders meet head-on on the Overpass’s bridge while another passes under them, and turns wait there', () => {
    const overpass = { left: 8, top: 8, right: 12, bottom: 12, over: 'h' as const }
    const state = makeState(
      [
        ps({ trail: row(10, 5, 9), direction: 'right' }),
        ps({
          trail: [
            { x: 10, y: 8 },
            { x: 10, y: 9 }
          ],
          direction: 'down'
        }),
        ps({ trail: row(10, 15, 11), direction: 'left' }),
        bystander(18)
      ],
      { overpass }
    )
    const turned = applyTurnIntent(state, 2, 'left')
    const next = tickGame(turned)
    expect(next.out).toEqual({ 1: 3, 3: 3 })
    expect(next.players[2].alive).toBe(true)
    expect(next.players[2].trail.at(-1)).toEqual({ x: 10, y: 10 })
    expect(next.players[2].pendingDirection).toBe('left')
  })

  it('takes a turn from every rider', () => {
    let state = startPlaying(initial([1, 2, 3, 4]))
    const turns = { 1: 'left', 2: 'right', 3: 'up', 4: 'down' } as const
    for (const seat of state.seats) state = applyTurnIntent(state, seat, turns[seat])
    state = tickGame(state)
    for (const seat of state.seats) expect(state.players[seat]!.direction).toBe(turns[seat])
  })

  it('trims every trail still in, and leaves an out one as it crashed', () => {
    const riders = [2, 5, 8].map((y) => ps({ trail: row(y, 1, 8), direction: 'right' }))
    const gone = ps({ trail: row(14, 10, 19), direction: 'right', alive: false, crashCell: { x: 20, y: 14 } })
    const next = tickGame(makeState([riders[0], riders[1], riders[2], gone], { out: { 4: 4 }, tick: 1 }), undefined, 0.5)
    for (const seat of [1, 2, 3] as const) expect(next.players[seat]!.trail).toHaveLength(8)
    expect(next.players[4]).toBe(gone)
  })
})

// Whole rounds, steered at random: whatever happens, only riders still in are in the way, and the places
// come out right.
describe('whole party rounds', () => {
  function rng(seed: number) {
    return () => {
      seed = (seed + 0x6d2b79f5) | 0
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296
    }
  }
  const directions = ['up', 'down', 'left', 'right'] as const

  it.each(
    (['open', 'pillars', 'gauntlet', 'portals', 'underpass'] as ArenaVariant[]).flatMap((arena) => [
      [arena, 3],
      [arena, 4]
    ]) as [ArenaVariant, 3 | 4][]
  )('on %s with %i', (arena, count) => {
    const seats = ([1, 2, 3, 4] as const).slice(0, count)
    for (let seed = 1; seed <= 6; seed++) {
      const random = rng(seed * 100 + count)
      let state = startPlaying(createInitialGameState(600, 480, 'faceToFace', COLORS, 8, true, arena, undefined, seats))
      const wrapEdges = seed % 2 === 0
      for (let i = 0; i < 3000 && state.phase === 'playing'; i++) {
        for (const seat of state.seats) {
          if (random() < 0.15) state = applyTurnIntent(state, seat, directions[Math.floor(random() * 4)])
          if (random() < 0.2) state = applyActivation(state, seat)
        }
        const before = state
        state = tickGame(state, undefined, 0.75, POWERUP_ALL_TYPES, random, undefined, wrapEdges)
        for (const seat of state.seats) {
          // Out for good, with the crash the board draws and nothing else going on.
          if (before.out[seat] !== undefined) expect(state.players[seat]).toBe(before.players[seat])
          expect(state.players[seat]!.alive).toBe(state.players[seat]!.crashCell === null)
        }
        if (state.phase !== 'playing') break
        expect(Object.keys(state.out).map(Number)).toEqual(state.seats.filter((seat) => !state.players[seat]!.alive))
        expect(seatsIn(state).length).toBeGreaterThanOrEqual(2)
        const keys = new Set([...seatsIn(state).flatMap((seat) => trailKeys(state.players[seat]!.trail, state.overpass)), ...state.obstacles.map(({ x, y }) => `${x},${y}`)])
        expect(buildOccupiedSet(state.players, state.obstacles, state.overpass)).toEqual(keys)
      }
      expect(state.phase).toBe('roundOver')
      const { outcome, out } = state
      const places = outcome!.places!
      expect(Object.keys(places).map(Number)).toEqual([...seats])
      // Each place is one more than how many finished ahead of it, or the same as how many did for the ones
      // sharing the place the last of them would have had.
      for (const seat of seats) {
        const ahead = seats.filter((other) => places[other]! < places[seat]!).length
        const level = seats.filter((other) => places[other] === places[seat]).length
        expect(out[seat] === undefined ? [ahead + 1] : [ahead + level]).toContain(places[seat])
        if (out[seat] !== undefined) expect(places[seat]).toBe(out[seat])
      }
      const first = seats.filter((seat) => places[seat] === 1)
      if (outcome!.type === 'win') expect(first).toEqual([outcome!.winner])
      else expect(first.length).toBeGreaterThan(1)
    }
  })
})
