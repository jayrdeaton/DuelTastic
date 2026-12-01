import { computeGridSize, stepCell } from '@tastic/grid'

import { SNAKE_CELL_PX, SNAKE_PARTY_FOOD_COUNT } from '@/games/snake/constants/snake'
import type { Direction, GridCell, SnakeArenaVariant, SnakeCount, SnakeEntity, SnakeGameState, SnakeId, SnakePowerupType, SnakeRoundSettings } from '@/games/snake/types'
import { buildArenaObstacles, buildArenaPortals, buildArenaTunnels } from '@/games/snake/utils/arenas'
import { snakeIdsFor, spawnPointFor, startingBody } from '@/games/snake/utils/grid'
import { applySnakePowerupActivation, applySnakeTurnIntent, buildSnakeOccupiedSet, createInitialSnakeState, tickSnake } from '@/games/snake/utils/snakeEngine'
import { ZONE_RECTS, zoneFor } from '@/shared/match/playerZones'

// Three and four snakes: a snake that dies is out and the rest play on, the last one alive winning.

const NO_EFFECTS: SnakeEntity['effects'] = { speed: null, control: null, shield: null }
const SHIELD: SnakeEntity['effects'] = { ...NO_EFFECTS, shield: { expiresAtTick: 1000 } }
const BACK: Record<Direction, Direction> = { up: 'down', down: 'up', left: 'right', right: 'left' }

// A straight 3-cell snake with its head at (x, y).
function snake(id: SnakeId, x: number, y: number, direction: Direction, overrides: Partial<SnakeEntity> = {}): SnakeEntity {
  const head = { x, y }
  const neck = stepCell(head, BACK[direction])
  return { id, body: [stepCell(neck, BACK[direction]), neck, head], direction, pendingDirection: null, queuedDirection: null, alive: true, score: 0, color: '#000', crashCell: null, heldPowerup: null, effects: NO_EFFECTS, peakLength: 3, ...overrides }
}

function party(snakes: SnakeEntity[], overrides: Partial<SnakeGameState> = {}): SnakeGameState {
  return {
    phase: 'playing',
    grid: { cols: 30, rows: 30 },
    snakes,
    food: [
      { x: 0, y: 0 },
      { x: 29, y: 29 }
    ],
    wrapEdges: false,
    outcome: null,
    out: {},
    tick: 0,
    obstacles: [],
    portals: [],
    tunnels: [],
    enabledPowerups: [],
    pickups: [],
    unsafeCells: [],
    ...overrides
  }
}

const settings = (overrides: Partial<SnakeRoundSettings> = {}): SnakeRoundSettings => ({ wrapEdges: false, speedTier: 'normal', arenaVariant: 'open', enabledPowerups: [], ...overrides })
const tick = (state: SnakeGameState) => tickSnake(state, () => 0.5)
const key = ({ x, y }: GridCell) => `${x},${y}`
const of = (state: SnakeGameState, id: SnakeId) => state.snakes.find((s) => s.id === id)!
const headOf = (s: SnakeEntity) => s.body[s.body.length - 1]

const ARENAS: SnakeArenaVariant[] = ['open', 'pillars', 'gauntlet', 'portals', 'underpass']
// An iPhone SE's and an iPhone 15's safe areas, the smallest window three people fit round, iPads both ways up
// (mini, 11 and 13 inch) and computers.
const WINDOWS = [
  [375, 647],
  [393, 759],
  [700, 900],
  [744, 1133],
  [1133, 744],
  [820, 1180],
  [1180, 820],
  [1024, 1366],
  [1366, 1024],
  [1280, 800],
  [1920, 1080]
]
const BOARDS = WINDOWS.flatMap(([width, height]) => Object.values(SNAKE_CELL_PX).map((cellPx) => computeGridSize(width, height, cellPx)))

describe('where they start', () => {
  it.each([3, 4] as const)('has each of %i in the middle of their own zone, heading round in a pinwheel', (count) => {
    for (const grid of BOARDS) {
      for (const id of snakeIdsFor(count)) {
        const { head, direction } = spawnPointFor(id, grid, count)
        const zone = ZONE_RECTS[zoneFor(id, count, 'faceToFace', true)]
        expect(Math.abs((head.x + 0.5) / grid.cols - (zone.left + zone.right) / 2)).toBeLessThan(0.04)
        expect(Math.abs((head.y + 0.5) / grid.rows - (zone.top + zone.bottom) / 2)).toBeLessThan(0.04)
        expect(direction).toBe(({ 1: 'up', 2: 'down', 3: 'left', 4: 'right' } as const)[id])
      }
    }
  })

  it.each([3, 4] as const)('lays %i bodies on the board, clear of each other and of every arena', (count) => {
    for (const grid of [...BOARDS, { cols: 20, rows: 20 }]) {
      const cells = snakeIdsFor(count).flatMap((id) => startingBody(spawnPointFor(id, grid, count)))
      expect(new Set(cells.map(key)).size).toBe(count * 3)
      for (const { x, y } of cells) expect(x >= 0 && x < grid.cols && y >= 0 && y < grid.rows).toBe(true)
      for (const arena of ARENAS) {
        const there = new Set([...buildArenaObstacles(arena, grid, count), ...buildArenaPortals(arena, grid, count).flatMap(({ a, b }) => [a, b]), ...buildArenaTunnels(arena, grid, count).flatMap((tunnel) => tunnel.cells)].map(key))
        expect(cells.filter((cell) => there.has(key(cell)))).toEqual([])
      }
    }
  })

  it.each([3, 4] as const)('gives %i room to set off on every arena a party fits', (count) => {
    for (const grid of BOARDS)
      for (const arenaVariant of ARENAS) {
        let state = createInitialSnakeState(grid, count, settings({ arenaVariant }))
        // A phone's biggest cells leave as little as a round for two has there.
        for (let i = 0; i < (grid.rows < 30 ? 4 : 5); i++) state = tick(state)
        expect(state.snakes.every((s) => s.alive)).toBe(true)
      }
  })

  it("builds every arena on every board a party fits, its pillars' four corners alike, or none with no room", () => {
    for (const grid of BOARDS)
      for (const count of [3, 4] as const) {
        const pillars = buildArenaObstacles('pillars', grid, count).length
        if (grid.cols >= 20) expect(pillars).toBe(45)
        else expect([9, 45]).toContain(pillars)
        expect(buildArenaObstacles('gauntlet', grid, count).length).toBeGreaterThan(0)
        expect(buildArenaPortals('portals', grid, count).length).toBeGreaterThanOrEqual(grid.cols >= 16 ? 2 : 1)
        expect(buildArenaTunnels('underpass', grid, count)).toHaveLength(1)
      }
  })

  it('leaves the layouts and starts of one and two snakes alone', () => {
    const grid = { cols: 40, rows: 60 }
    expect(spawnPointFor(1, grid, 1)).toEqual({ head: { x: 20, y: 30 }, direction: 'up' })
    expect(spawnPointFor(1, grid, 2)).toEqual({ head: { x: 20, y: 45 }, direction: 'up' })
    expect(spawnPointFor(2, grid, 2)).toEqual({ head: { x: 20, y: 15 }, direction: 'down' })
    expect(buildArenaObstacles('pillars', grid, 2)).toHaveLength(45)
    expect(new Set(buildArenaObstacles('pillars', grid, 2).map(key)).has('8,18')).toBe(true)
  })
})

describe('the food', () => {
  it.each([
    [1, 1],
    [2, 1],
    [3, SNAKE_PARTY_FOOD_COUNT],
    [4, SNAKE_PARTY_FOOD_COUNT]
  ] as [SnakeCount, number][])('is for %i snakes %i pieces, clear of them and of each other', (count, pieces) => {
    for (let seed = 0; seed < 20; seed++) {
      const { food, snakes } = createInitialSnakeState({ cols: 12, rows: 12 }, count, settings(), undefined, () => seed / 20)
      expect(food).toHaveLength(pieces)
      expect(new Set(food.map(key)).size).toBe(pieces)
      const taken = buildSnakeOccupiedSet(snakes)
      for (const piece of food) expect(taken.has(key(piece))).toBe(false)
    }
  })

  it('is asked of the same random numbers as ever for one and two', () => {
    for (const count of [1, 2] as const) {
      const random = jest.fn(() => 0.3)
      createInitialSnakeState({ cols: 12, rows: 12 }, count, settings(), undefined, random)
      expect(random).toHaveBeenCalledTimes(1)
    }
  })

  it('is replaced a piece at a time, the other staying where it is, in its place in the list', () => {
    const before = party([snake(1, 5, 25, 'up'), snake(2, 25, 5, 'down'), snake(3, 25, 25, 'left')], {
      food: [
        { x: 10, y: 10 },
        { x: 5, y: 24 }
      ]
    })
    const after = tick(before)
    expect(of(after, 1).score).toBe(1)
    expect(of(after, 1).body).toHaveLength(4)
    expect(after.food[0]).toEqual({ x: 10, y: 10 })
    expect(after.food[1]).not.toEqual({ x: 5, y: 24 })
    expect(after.food).toHaveLength(2)
    // Nothing eaten, nothing changed, the array itself included.
    expect(tick(after).food).toBe(after.food)
  })

  it('is both replaced when both are eaten on one tick', () => {
    const after = tick(
      party([snake(1, 5, 25, 'up'), snake(2, 25, 5, 'down'), snake(3, 25, 25, 'left')], {
        food: [
          { x: 25, y: 6 },
          { x: 5, y: 24 }
        ]
      })
    )
    expect([1, 2, 3].map((id) => of(after, id as SnakeId).score)).toEqual([1, 1, 0])
    expect(new Set(after.food.map(key)).size).toBe(2)
    expect(after.food.map(key)).not.toContain('25,6')
    expect(after.food.map(key)).not.toContain('5,24')
  })
})

describe('going out', () => {
  // Four snakes far enough apart to ride a while, seats 1 to 4 sent into the top edge one after another.
  const four = () => party([snake(1, 5, 3, 'up'), snake(2, 12, 7, 'up'), snake(3, 19, 11, 'up'), snake(4, 26, 20, 'up')])

  it('leaves the rest playing on until one is left, who wins, everyone else placed as they went', () => {
    let state = four()
    const start = state.out
    const ended: Record<number, SnakeGameState> = {}
    while (state.phase === 'playing') {
      const before = state
      state = tick(state)
      ended[state.tick] = state
      // The same object until somebody goes out.
      if (state.snakes.every((s, i) => s.alive === before.snakes[i].alive)) expect(state.out).toBe(before.out)
    }
    expect(start).toEqual({})
    expect(ended[4]).toMatchObject({ phase: 'playing', outcome: null, out: { 1: 4 } })
    expect(of(ended[4], 1)).toMatchObject({ alive: false, crashCell: { x: 5, y: -1 } })
    expect(ended[8]).toMatchObject({ phase: 'playing', outcome: null, out: { 1: 4, 2: 3 } })
    // The third out leaves one, so it's over.
    expect(state.tick).toBe(12)
    expect(state.outcome).toEqual({ type: 'win', winner: 4, places: { 1: 4, 2: 3, 3: 2, 4: 1 } })
    expect(of(state, 4).alive).toBe(true)
    expect(tick(state)).toBe(state)
  })

  it('shares a place between two that go out together', () => {
    const state = tick(party([snake(1, 5, 0, 'up'), snake(2, 12, 0, 'up'), snake(3, 19, 11, 'up'), snake(4, 26, 20, 'up')]))
    expect(state).toMatchObject({ phase: 'playing', outcome: null, out: { 1: 3, 2: 3 } })
    // And three at once leave the fourth the winner.
    const over = tick(party([snake(1, 5, 0, 'up'), snake(2, 12, 0, 'up'), snake(3, 19, 0, 'up'), snake(4, 26, 20, 'up')]))
    expect(over.outcome).toEqual({ type: 'win', winner: 4, places: { 1: 2, 2: 2, 3: 2, 4: 1 } })
  })

  it('goes to the higher score when the last of them die on one tick', () => {
    const last = (score1: number, score2: number) => tick(party([snake(1, 5, 0, 'up', { score: score1 }), snake(2, 12, 0, 'up', { score: score2 }), snake(3, 19, 11, 'up', { alive: false })], { out: { 3: 3 } }))
    expect(last(4, 2)).toMatchObject({ phase: 'roundOver', outcome: { type: 'win', winner: 1, places: { 1: 1, 2: 2, 3: 3 } } })
    expect(last(2, 4).outcome).toEqual({ type: 'win', winner: 2, places: { 1: 2, 2: 1, 3: 3 } })
    expect(last(3, 3).outcome).toEqual({ type: 'draw', places: { 1: 1, 2: 1, 3: 3 } })
  })

  it('places every one of the last by score, ties together', () => {
    const all = (scores: number[]) => tick(party(scores.map((score, i) => snake((i + 1) as SnakeId, 4 + i * 6, 0, 'up', { score })))).outcome
    expect(all([1, 5, 5, 0])).toEqual({ type: 'draw', places: { 1: 3, 2: 1, 3: 1, 4: 4 } })
    expect(all([7, 5, 5, 0])).toEqual({ type: 'win', winner: 1, places: { 1: 1, 2: 2, 3: 2, 4: 4 } })
    expect(all([2, 2, 2])).toEqual({ type: 'draw', places: { 1: 1, 2: 1, 3: 1 } })
  })

  it('counts a piece eaten earlier on the tick they died, but none they died reaching', () => {
    // Snake 1 eats on its first step of two and dies on its second.
    const boosted = { ...NO_EFFECTS, speed: { type: 'sidewind', multiplier: 2, expiresAtTick: 1000 } } as const
    const state = tick(
      party([snake(1, 5, 1, 'up', { effects: boosted }), snake(2, 12, 0, 'up'), snake(3, 19, 11, 'up', { alive: false })], {
        out: { 3: 3 },
        food: [
          { x: 5, y: 0 },
          { x: 12, y: 9 }
        ]
      })
    )
    expect(state.outcome).toEqual({ type: 'win', winner: 1, places: { 1: 1, 2: 2, 3: 3 } })
    expect(of(state, 1).score).toBe(1)
  })

  it("frees a dead snake's cells at once: the next tick a snake rides through them", () => {
    // Snake 1 dies at the top edge as snake 2 comes along its row; snake 3 is well away.
    let state = party([snake(1, 10, 0, 'up'), snake(2, 8, 1, 'right'), snake(3, 20, 20, 'up')])
    state = tick(state)
    expect(of(state, 1).alive).toBe(false)
    expect(headOf(of(state, 2))).toEqual({ x: 9, y: 1 })
    const dead = of(state, 1)
    state = tick(state)
    expect(of(state, 2).alive).toBe(true)
    expect(headOf(of(state, 2))).toEqual({ x: 10, y: 1 })
    // It's still there to fade, exactly as it was.
    expect(of(state, 1)).toBe(dead)
    expect(dead.body.map(key)).toContain('10,1')
    expect(buildSnakeOccupiedSet(state.snakes).has('10,2')).toBe(false)
  })

  it('is still in the way on the step it dies on, and gone by a boosted snake’s next', () => {
    const boosted = { ...NO_EFFECTS, speed: { type: 'sidewind', multiplier: 2, expiresAtTick: 1000 } } as const
    // Into its body on the very step it dies: both go.
    const together = tick(party([snake(1, 10, 0, 'up'), snake(2, 9, 1, 'right'), snake(3, 20, 20, 'up'), snake(4, 20, 10, 'up')]))
    expect(together.out).toEqual({ 1: 3, 2: 3 })
    // A step later on the same tick it isn't there.
    const after = tick(party([snake(1, 10, 0, 'up'), snake(2, 8, 1, 'right', { effects: boosted }), snake(3, 20, 20, 'up')]))
    expect(after.out).toEqual({ 1: 3 })
    expect(headOf(of(after, 2))).toEqual({ x: 10, y: 1 })
  })

  it("lets food and a box turn up where a dead snake's body was", () => {
    // Every other cell of a small board is under a cutout, so a dead snake's are the only ones left.
    const grid = { cols: 8, rows: 8 }
    const deadBody = [
      { x: 0, y: 0 },
      { x: 1, y: 0 }
    ]
    const unsafeCells = Array.from({ length: 64 }, (_, i) => ({ x: i % 8, y: Math.floor(i / 8) })).filter((cell) => !deadBody.some((c) => key(c) === key(cell)))
    const state = party([snake(1, 3, 6, 'up'), snake(2, 6, 4, 'up'), snake(3, 1, 0, 'right', { body: deadBody, alive: false })], {
      grid,
      unsafeCells,
      out: { 3: 3 },
      food: [
        { x: 3, y: 5 },
        { x: 7, y: 7 }
      ],
      enabledPowerups: ['scales']
    })
    const after = tick(state)
    expect(of(after, 1).score).toBe(1)
    expect(deadBody.map(key)).toContain(key(after.food[0]))
    expect(deadBody.map(key)).toContain(key(after.pickups[0].cell))
  })

  it('stops hearing from its seat', () => {
    const state = party([snake(1, 5, 5, 'up', { alive: false, heldPowerup: 'frenzy' }), snake(2, 12, 7, 'up'), snake(3, 19, 11, 'up')], { out: { 1: 3 } })
    expect(applySnakeTurnIntent(state, 1, 'left')).toBe(state)
    expect(applySnakePowerupActivation(state, 1)).toBe(state)
  })
})

describe('meeting head on', () => {
  // Three snakes one step from (10, 10), and a fourth out of the way.
  const meeting = (shielded: SnakeId[]) => {
    const effects = (id: SnakeId) => ({ effects: shielded.includes(id) ? SHIELD : NO_EFFECTS })
    return tick(party([snake(1, 10, 11, 'up', effects(1)), snake(2, 10, 9, 'down', effects(2)), snake(3, 11, 10, 'left', effects(3)), snake(4, 25, 25, 'left')]))
  }

  it('is a crash for all three of three that meet', () => {
    const state = meeting([])
    expect(state.outcome).toEqual({ type: 'win', winner: 4, places: { 1: 2, 2: 2, 3: 2, 4: 1 } })
    for (const id of [1, 2, 3] as const) expect(of(state, id)).toMatchObject({ alive: false, crashCell: { x: 10, y: 10 } })
  })

  it.each([1, 2, 3] as const)('is won by snake %i, the only one shielded', (id) => {
    const state = meeting([id])
    expect(state.phase).toBe('playing')
    expect(state.out).toEqual(Object.fromEntries([1, 2, 3].filter((each) => each !== id).map((each) => [each, 3])))
    expect(headOf(of(state, id))).toEqual({ x: 10, y: 10 })
  })

  it.each([[[1, 2]], [[1, 3]], [[2, 3]], [[1, 2, 3]]] as [SnakeId[]][])('is a crash for everyone when several are shielded (%p)', (shielded) => {
    expect(meeting(shielded).outcome).toEqual({ type: 'win', winner: 4, places: { 1: 2, 2: 2, 3: 2, 4: 1 } })
  })

  it('can be two pairs on one tick, the last two to score deciding it', () => {
    const state = tick(party([snake(1, 5, 11, 'up', { score: 2 }), snake(2, 5, 9, 'down', { score: 1 }), snake(3, 21, 10, 'left', { score: 4 }), snake(4, 19, 10, 'right')]))
    expect(state.outcome).toEqual({ type: 'win', winner: 3, places: { 1: 2, 2: 3, 3: 1, 4: 4 } })
  })
})

describe('a powerup aimed at another snake', () => {
  const holding = (type: SnakePowerupType, overrides: Partial<Record<SnakeId, Partial<SnakeEntity>>> = {}) => party([snake(1, 5, 20, 'up', { heldPowerup: type, ...overrides[1] }), snake(2, 25, 5, 'down', overrides[2]), snake(3, 14, 20, 'left', overrides[3]), snake(4, 5, 6, 'right', overrides[4])])
  const hit = (state: SnakeGameState) => {
    const after = applySnakePowerupActivation(state, 1)
    expect(of(after, 1).heldPowerup).toBeNull()
    return state.snakes.filter((before, i) => before.id !== 1 && before !== after.snakes[i]).map((s) => s.id)
  }

  it.each(['coldblood', 'constrict', 'mesmerize', 'frenzy'] as const)('%s hits the nearest', (type) => {
    expect(hit(holding(type))).toEqual([3])
  })

  it('hits the nearest still alive', () => {
    expect(hit(holding('frenzy', { 3: { alive: false } }))).toEqual([4])
    expect(hit(holding('frenzy', { 3: { alive: false }, 4: { alive: false } }))).toEqual([2])
  })

  it('hits the next seat round of two as near', () => {
    // Snakes 3 and 4 are both nine cells off.
    const state = holding('mesmerize', {
      4: {
        body: [
          { x: 3, y: 11 },
          { x: 4, y: 11 },
          { x: 5, y: 11 }
        ]
      }
    })
    expect(hit(state)).toEqual([3])
  })

  it("cuts the nearest's body, leaving the longest it's been alone", () => {
    const after = applySnakePowerupActivation(holding('constrict', { 3: { body: [10, 11, 12, 13].map((x) => ({ x, y: 20 })), peakLength: 9 } }), 1)
    expect(of(after, 3).body).toHaveLength(2)
    expect(of(after, 3).peakLength).toBe(9)
  })

  it('is still its own when it is', () => {
    expect(hit(holding('sidewind'))).toEqual([])
    expect(of(applySnakePowerupActivation(holding('scales'), 1), 1).effects.shield).not.toBeNull()
  })
})

it('rides through a body while Scales lasts, cutting only a living snake', () => {
  // Snake 1, shielded, rides across snake 2's dead body, and then snake 4's where it lies over another of
  // snake 2's cells.
  const down = (id: SnakeId, x: number, overrides: Partial<SnakeEntity> = {}) => snake(id, x, 14, 'down', { body: [8, 9, 10, 11, 12, 13, 14].map((y) => ({ x, y })), ...overrides })
  const across = [9, 10, 11, 12].map((x) => ({ x, y: 10 }))
  let state = party([snake(1, 8, 10, 'right', { effects: SHIELD }), snake(2, 12, 10, 'right', { body: across, alive: false }), snake(3, 25, 25, 'left'), down(4, 12)], { out: { 2: 4 } })
  const dead = of(state, 2)
  for (let i = 0; i < 2; i++) state = tick(state)
  expect(of(state, 1)).toMatchObject({ alive: true, effects: SHIELD })
  for (let i = 0; i < 2; i++) state = tick({ ...state, snakes: state.snakes.map((s) => (s.id === 4 ? down(4, 12) : s)) })
  expect(headOf(of(state, 1))).toEqual({ x: 12, y: 10 })
  expect(of(state, 2)).toBe(dead)
  // Snake 4 loses what was at or behind (12, 10), and rides on.
  expect(of(state, 4).alive).toBe(true)
  expect(of(state, 4).body.map(key)).toEqual(['12,11', '12,12', '12,13', '12,14', '12,15'])
})
