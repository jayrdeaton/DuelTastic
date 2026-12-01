import { computeGridSize, isInBounds, stepCell } from '@tastic/grid'

import { SNAKE_CELL_PX, SNAKE_POWERUP_ALL_TYPES } from '@/games/snake/constants/snake'
import type { Direction, GridCell, SnakeArenaVariant, SnakeEntity, SnakeGameState, SnakeId, SnakePowerupType, SnakeRoundSettings } from '@/games/snake/types'
import { buildArenaObstacles, buildArenaPortals, buildArenaTunnels } from '@/games/snake/utils/arenas'
import { snakeIdsFor } from '@/games/snake/utils/grid'
import { applyCpuSnakePowerupActivation, applyCpuSnakeTurn, type CpuDifficulty, headReach, playSnakeCpus, shouldCpuActivateSnakePowerup } from '@/games/snake/utils/snakeAi'
import { createInitialSnakeState, endOnceCpusAreAlone, tickSnake } from '@/games/snake/utils/snakeEngine'
import * as searchBoard from '@/shared/searchBoard'

// The CPU in a party: any of its seats, among any mix of people and other CPUs.

const NO_EFFECTS: SnakeEntity['effects'] = { speed: null, control: null, shield: null }
const SHIELDED: SnakeEntity['effects'] = { ...NO_EFFECTS, shield: { expiresAtTick: 1000 } }
const BOOSTED: SnakeEntity['effects'] = { ...NO_EFFECTS, speed: { type: 'sidewind', multiplier: 2, expiresAtTick: 1000 } }
const FROZEN: SnakeEntity['effects'] = { ...NO_EFFECTS, speed: { type: 'coldblood', multiplier: 0, expiresAtTick: 1000 } }
const BACK: Record<Direction, Direction> = { up: 'down', down: 'up', left: 'right', right: 'left' }

// A straight 3-cell snake with its head at (x, y).
function snake(id: SnakeId, x: number, y: number, direction: Direction, overrides: Partial<SnakeEntity> = {}): SnakeEntity {
  const head = { x, y }
  const neck = stepCell(head, BACK[direction])
  return { id, body: [stepCell(neck, BACK[direction]), neck, head], direction, pendingDirection: null, queuedDirection: null, alive: true, score: 0, color: '#000', crashCell: null, heldPowerup: null, effects: NO_EFFECTS, peakLength: 3, ...overrides }
}

function party(snakes: SnakeEntity[], overrides: Partial<SnakeGameState> = {}): SnakeGameState {
  return { phase: 'playing', grid: { cols: 30, rows: 30 }, snakes, food: [], wrapEdges: false, outcome: null, out: {}, tick: 0, obstacles: [], portals: [], tunnels: [], enabledPowerups: [], pickups: [], unsafeCells: [], ...overrides }
}

// Small deterministic PRNG so a failure reproduces.
function seededRandom(seed: number): () => number {
  let state = seed
  return () => {
    state = (state * 1664525 + 1013904223) % 4294967296
    return state / 4294967296
  }
}

const key = ({ x, y }: GridCell) => `${x},${y}`
const of = (state: SnakeGameState, id: SnakeId) => state.snakes.find((s) => s.id === id)!
const headingOf = (state: SnakeGameState, id: SnakeId) => of(state, id).pendingDirection ?? of(state, id).direction
const LEVELS: CpuDifficulty[] = ['easy', 'normal', 'hard']
const ARENAS: SnakeArenaVariant[] = ['open', 'pillars', 'gauntlet', 'portals', 'underpass']
const settings = (arenaVariant: SnakeArenaVariant, enabledPowerups: SnakePowerupType[], wrapEdges = false): SnakeRoundSettings => ({ wrapEdges, speedTier: 'normal', arenaVariant, enabledPowerups })

// A round with the CPU in every seat, seat 1's included, as far as `until`.
function playOut(start: SnakeGameState, level: CpuDifficulty, random: () => number, until: number): SnakeGameState {
  const seats = start.snakes.map((s) => s.id)
  let state = start
  while (state.phase === 'playing' && state.tick < until) state = tickSnake(playSnakeCpus(state, seats, level, state.enabledPowerups.length > 0, random), random)
  return state
}

describe('a whole round of CPUs', () => {
  // The smallest board a party shows on, with every arena.
  const grid = computeGridSize(700, 900, SNAKE_CELL_PX.large)

  it('is on a board with every arena', () => {
    expect(buildArenaObstacles('pillars', grid, 4).length).toBeGreaterThan(0)
    expect(buildArenaObstacles('gauntlet', grid, 4).length).toBeGreaterThan(0)
    expect(buildArenaPortals('portals', grid, 4).length).toBeGreaterThan(0)
    expect(buildArenaTunnels('underpass', grid, 4).length).toBeGreaterThan(0)
  })

  describe.each([3, 4] as const)('%i of them', (count) => {
    it.each(LEVELS)('at %s is played to its end, in every arena with every powerup on', (level) => {
      ARENAS.forEach((arena, i) => {
        const random = seededRandom(100 * count + i)
        const end = playOut(createInitialSnakeState(grid, count, settings(arena, SNAKE_POWERUP_ALL_TYPES, i % 2 === 1), undefined, random), level, random, 8000)
        expect(end.phase).toBe('roundOver')
        const places = end.outcome!.places!
        expect(Object.keys(places).map(Number)).toEqual(snakeIdsFor(count))
        expect(end.snakes.filter((s) => s.alive).every((s) => places[s.id] === 1)).toBe(true)
      })
    })

    it('at hard loses nobody in its first seconds on an open board', () => {
      for (const board of [computeGridSize(1180, 820, SNAKE_CELL_PX.medium), computeGridSize(820, 1180, SNAKE_CELL_PX.medium)])
        for (const powerups of [[], SNAKE_POWERUP_ALL_TYPES])
          for (let seed = 1; seed <= 4; seed++) {
            const random = seededRandom(seed)
            const state = playOut(createInitialSnakeState(board, count, settings('open', powerups), undefined, random), 'hard', random, 35)
            expect(state.snakes.filter((s) => !s.alive)).toEqual([])
          }
    })
  })
})

describe('where the other heads could be', () => {
  const cells = (reach: ReadonlyMap<string, number>) => Object.fromEntries(reach)
  const could = (state: SnakeGameState, id: SnakeId) => cells(headReach(state, of(state, id), new Map()).could)

  it('is nowhere in a round for two', () => {
    const { could, will } = headReach(party([snake(1, 10, 12, 'up'), snake(2, 10, 10, 'down')]), snake(2, 10, 10, 'down'), new Map(), [1])
    expect([could.size, will.size]).toEqual([0, 0])
  })

  it('is any way each could turn, but not those of a snake that is out or frozen, or off the board', () => {
    const state = party([snake(1, 0, 10, 'up'), snake(2, 20, 20, 'left'), snake(3, 5, 5, 'right', { alive: false }), snake(4, 25, 5, 'down', { effects: FROZEN })])
    expect(could(state, 2)).toEqual({ '0,9': 1, '1,10': 1 })
    expect(could(state, 1)).toEqual({ '19,20': 1, '20,19': 1, '20,21': 1 })
  })

  it('is two cells on for a boosted snake, at the second step', () => {
    const state = party([snake(1, 10, 10, 'up', { effects: BOOSTED }), snake(2, 25, 25, 'up'), snake(3, 11, 9, 'up')])
    expect(could(state, 2)).toMatchObject({ '10,9': 1, '10,8': 2, '9,10': 1, '8,10': 2, '11,10': 1, '12,10': 2, '11,8': 1 })
    // Sooner is what counts where two could.
    expect(could(party([snake(1, 10, 10, 'up', { effects: BOOSTED }), snake(2, 25, 25, 'up'), snake(3, 10, 7, 'down')]), 2)).toMatchObject({ '10,8': 1 })
  })

  it('goes round an edge that wraps and out of a portal', () => {
    const state = party([snake(1, 0, 10, 'up'), snake(2, 20, 20, 'left'), snake(3, 20, 3, 'up')], { wrapEdges: true })
    expect(could(state, 2)).toMatchObject({ '29,10': 1 })
    const portals = new Map([['1,10', { x: 15, y: 15 }]])
    expect(cells(headReach(state, of(state, 2), portals).could)).toMatchObject({ '15,15': 1 })
  })

  it('is only the one way for a CPU that has had its turn', () => {
    const state = party([snake(1, 10, 10, 'up', { pendingDirection: 'left' }), snake(2, 20, 20, 'left'), snake(3, 5, 20, 'up')])
    const { could, will } = headReach(state, of(state, 2), new Map(), [1])
    expect(cells(will)).toEqual({ '9,10': 1 })
    expect(cells(could)).toEqual({ '5,19': 1, '4,20': 1, '6,20': 1 })
  })

  it('is no danger to a snake under Scales unless the other is too', () => {
    const state = (effects: SnakeEntity['effects']) => party([snake(1, 10, 10, 'up', { effects }), snake(2, 20, 20, 'left', { effects: SHIELDED }), snake(3, 5, 20, 'up')])
    expect(could(state(NO_EFFECTS), 2)).toEqual({})
    expect(could(state(SHIELDED), 2)).toEqual({ '10,9': 1, '9,10': 1, '11,10': 1 })
  })
})

describe('keeping clear of the other heads', () => {
  // Snake 2, riding right, with a piece of food dead ahead and another snake the other side of it.
  const facing = (others: SnakeEntity[], overrides: Partial<SnakeGameState> = {}) => party([snake(1, 25, 25, 'up'), snake(2, 10, 10, 'right'), ...others], { food: [{ x: 11, y: 10 }], ...overrides })

  it.each(LEVELS)('turns away at %s where one could take the same cell', (level) => {
    const alone = facing([snake(3, 20, 3, 'up')])
    expect(
      headingOf(
        applyCpuSnakeTurn(alone, 2, level, () => 0.99),
        2
      )
    ).toBe('right')
    expect(
      headingOf(
        applyCpuSnakeTurn(facing([snake(3, 12, 10, 'left')]), 2, level, () => 0.99),
        2
      )
    ).not.toBe('right')
    // Its random moves keep clear too.
    for (let i = 0; i < 10; i++)
      expect(
        headingOf(
          applyCpuSnakeTurn(facing([snake(3, 12, 10, 'left')]), 2, level, () => i / 100),
          2
        )
      ).not.toBe('right')
  })

  it('is not for a round for two, which plays as ever', () => {
    const two = party([snake(1, 12, 10, 'left'), snake(2, 10, 10, 'right')], { food: [{ x: 11, y: 10 }] })
    expect(headingOf(applyCpuSnakeTurn(two, 2, 'hard'), 2)).toBe('right')
  })

  it('is not worth boxing itself in for', () => {
    // Either turn is into a pocket of six cells, walled off all round; the other snake's head is part of the wall.
    const rows = [8, 9, 10, 11].flatMap((x) => [
      { x, y: 7 },
      { x, y: 13 }
    ])
    const columns = [8, 9, 11, 12].flatMap((y) => [
      { x: 7, y },
      { x: 11, y }
    ])
    const state = facing([snake(3, 11, 9, 'down', { body: [{ x: 11, y: 9 }] })], { obstacles: [...rows, ...columns, { x: 7, y: 10 }].filter((cell) => key(cell) !== '11,9') })
    expect(headReach(state, of(state, 2), new Map()).could.has('11,10')).toBe(true)
    expect(headingOf(applyCpuSnakeTurn(state, 2, 'hard'), 2)).toBe('right')
  })

  it('rides into no cell a CPU that has had its turn is about to, however tight the way round it', () => {
    // Snake 2 is going straight on, into the cell snake 3 rides up to; snake 3's other ways are one cell each.
    const obstacles = [
      { x: 9, y: 11 },
      { x: 13, y: 11 },
      { x: 12, y: 10 },
      { x: 10, y: 12 },
      { x: 12, y: 12 }
    ]
    const state = party([snake(1, 25, 25, 'up'), snake(2, 10, 10, 'right'), snake(3, 11, 11, 'up'), snake(4, 4, 25, 'up')], { obstacles })
    expect(headingOf(applyCpuSnakeTurn(state, 3, 'hard'), 3)).toBe('up')
    expect(headingOf(applyCpuSnakeTurn(state, 3, 'hard', undefined, undefined, [2]), 3)).not.toBe('up')
    // Unless its own Scales would win the head-on.
    const shielded = { ...state, snakes: state.snakes.map((s) => (s.id === 3 ? { ...s, effects: SHIELDED } : s)) }
    expect(headingOf(applyCpuSnakeTurn(shielded, 3, 'hard', undefined, undefined, [2]), 3)).toBe('up')
  })

  it('never ends a hard round on two of them choosing one cell with another way to go', () => {
    const grid = { cols: 18, rows: 16 }
    for (let seed = 1; seed <= 6; seed++) {
      const random = seededRandom(seed)
      let state = createInitialSnakeState(grid, 4, settings('open', []), undefined, random)
      while (state.phase === 'playing' && state.tick < 600) {
        const before = state
        const decided = playSnakeCpus(before, [1, 2, 3, 4], 'hard', false, random)
        state = tickSnake(decided, random)
        const died = state.snakes.filter((s) => !s.alive && of(before, s.id).alive)
        for (const s of died) {
          const met = died.find((other) => other.id < s.id && key(other.crashCell!) === key(s.crashCell!))
          if (!met) continue
          // The later of the two had nowhere else: every other cell round its head is taken, off the board, or
          // another settled snake's.
          const { body, direction } = of(before, s.id)
          const taken = new Set(before.snakes.filter((each) => each.alive).flatMap((each) => each.body.map(key)))
          const settled = new Set(before.snakes.filter((each) => each.alive && each.id < s.id).map((each) => key(stepCell(each.body[each.body.length - 1], headingOf(decided, each.id)))))
          const ways = (['up', 'down', 'left', 'right'] as const).filter((each) => each !== BACK[direction]).map((each) => stepCell(body[body.length - 1], each))
          expect(ways.filter((cell) => isInBounds(cell, grid) && !taken.has(key(cell)) && !settled.has(key(cell)))).toEqual([])
        }
      }
    }
  })
})

describe('any seat', () => {
  it('plays the same whichever it is', () => {
    // Four snakes in the same four places, the CPU's in the first of them, whoever is whose.
    const choice = (id: SnakeId) => {
      const others = ([1, 2, 3, 4] as const).filter((each) => each !== id)
      const snakes = [snake(id, 10, 10, 'right'), snake(others[0], 20, 8, 'left'), snake(others[1], 6, 22, 'up'), snake(others[2], 24, 24, 'left')].sort((a, b) => a.id - b.id)
      return headingOf(applyCpuSnakeTurn(party(snakes, { food: [{ x: 10, y: 4 }] }), id, 'hard'), id)
    }
    expect(([1, 2, 3, 4] as const).map(choice)).toEqual(['up', 'up', 'up', 'up'])
  })

  it('goes for the nearest piece of food', () => {
    const food = [
      { x: 10, y: 28 },
      { x: 10, y: 4 }
    ]
    const state = party([snake(1, 25, 25, 'up'), snake(2, 25, 5, 'up'), snake(3, 10, 10, 'right')], { food })
    expect(headingOf(applyCpuSnakeTurn(state, 3, 'hard'), 3)).toBe('up')
    expect(headingOf(applyCpuSnakeTurn({ ...state, food: food.slice(0, 1) }, 3, 'hard'), 3)).toBe('down')
  })

  it('is decided for the living CPUs alone, people’s snakes and the dead left as they are', () => {
    const state = party([snake(1, 5, 25, 'up'), snake(2, 25, 5, 'down'), snake(3, 25, 25, 'left', { alive: false }), snake(4, 5, 5, 'right')], { food: [{ x: 15, y: 15 }] })
    const after = playSnakeCpus(state, [3, 4], 'hard', true)
    for (const id of [1, 2, 3] as const) expect(of(after, id)).toBe(of(state, id))
    expect(playSnakeCpus(state, [], 'hard', true)).toBe(state)
    expect(playSnakeCpus({ ...state, phase: 'roundOver' }, [3, 4], 'hard', true)).toEqual({ ...state, phase: 'roundOver' })
  })

  it('has its turn in seat order, each with its own random numbers', () => {
    const calls: SnakeId[] = []
    const state = party([snake(1, 5, 25, 'up'), snake(2, 25, 5, 'down'), snake(3, 25, 25, 'left'), snake(4, 5, 5, 'right')], { food: [{ x: 15, y: 15 }] })
    const after = playSnakeCpus(state, [4, 2], 'easy', false, () => {
      calls.push(calls.length === 0 ? 2 : 4)
      return 0.99
    })
    // Each rolls once for its easy wobble.
    expect(calls).toHaveLength(2)
    const inOrder = [2, 4].reduce((s, id) => applyCpuSnakeTurn(s, id as SnakeId, 'easy', () => 0.99, undefined, id === 4 ? [2] : []), state)
    expect(after).toEqual(inOrder)
  })
})

describe('what a tick reads', () => {
  const four = (overrides: Partial<Record<SnakeId, Partial<SnakeEntity>>> = {}) => party([snake(1, 5, 25, 'up', overrides[1]), snake(2, 25, 5, 'down', overrides[2]), snake(3, 25, 25, 'left', overrides[3]), snake(4, 5, 5, 'right', overrides[4])], { food: [{ x: 15, y: 15 }], enabledPowerups: SNAKE_POWERUP_ALL_TYPES })
  const boardsRead = (state: SnakeGameState, random: () => number) => {
    const read = jest.spyOn(searchBoard, 'makeSearchBoard')
    playSnakeCpus(state, [2, 3, 4], 'hard', true, random)
    const { length } = read.mock.calls
    read.mockRestore()
    return length
  }

  it('is read once for all its CPUs, and again only when a Constrict has changed it', () => {
    expect(boardsRead(four({ 2: { heldPowerup: 'sidewind' }, 3: { heldPowerup: 'frenzy' } }), () => 0.99)).toBe(1)
    // The offensive fallback's roll comes up: Frenzy changes no body, Constrict does.
    expect(boardsRead(four({ 3: { heldPowerup: 'frenzy' } }), () => 0)).toBe(1)
    expect(boardsRead(four({ 3: { heldPowerup: 'constrict' } }), () => 0)).toBe(2)
  })

  it('is as it was after each of them', () => {
    const state = four({ 2: { effects: BOOSTED }, 3: { heldPowerup: 'scales' } })
    const random = seededRandom(5)
    const together = playSnakeCpus(state, [2, 3, 4], 'hard', true, random)
    const settled: SnakeId[] = []
    const again = seededRandom(5)
    const apart = ([2, 3, 4] as const).reduce((s, id) => {
      const next = applyCpuSnakeTurn(applyCpuSnakePowerupActivation(s, id, 'hard', again), id, 'hard', again, undefined, [...settled])
      settled.push(id)
      return next
    }, state)
    expect(together).toEqual(apart)
  })
})

describe('a powerup aimed at another snake', () => {
  // A corridor three cells long that the snake riding right along row `y` is nearly at the end of.
  const corridor = (y: number): GridCell[] => [
    ...[6, 7, 8].flatMap((x) => [
      { x, y: y - 1 },
      { x, y: y + 1 }
    ]),
    { x: 9, y }
  ]
  const held = (type: SnakePowerupType, boxedRow: number) => party([snake(1, 5, 5, 'right'), snake(2, 25, 25, 'left'), snake(3, 5, 15, 'right'), snake(4, 5, 10, 'up', { heldPowerup: type, body: [{ x: 12, y: 8 }] })], { obstacles: corridor(boxedRow) })

  it.each(['mesmerize', 'frenzy', 'coldblood', 'constrict'] as const)("waits for the nearest snake's moment, whoever else is boxed in, and lands on it: %s", (type) => {
    // Snake 1 is the nearest to snake 4.
    expect(shouldCpuActivateSnakePowerup(held(type, 5), 4, 'hard', () => 0.99)).toBe(true)
    expect(shouldCpuActivateSnakePowerup(held(type, 15), 4, 'hard', () => 0.99)).toBe(false)
    expect(shouldCpuActivateSnakePowerup(held(type, 5), 4, 'easy', () => 0)).toBe(false)
    const before = held(type, 5)
    const after = applyCpuSnakePowerupActivation(before, 4, 'hard', () => 0.99)
    expect(of(after, 4).heldPowerup).toBeNull()
    expect(of(after, 1)).not.toBe(of(before, 1))
    for (const id of [2, 3] as const) expect(of(after, id)).toBe(of(before, id))
  })

  it('is for the nearest still alive', () => {
    const state = held('frenzy', 15)
    const without1 = { ...state, snakes: state.snakes.map((s) => (s.id === 1 ? { ...s, alive: false } : s)) }
    expect(shouldCpuActivateSnakePowerup(without1, 4, 'hard', () => 0.99)).toBe(true)
    expect(
      of(
        applyCpuSnakePowerupActivation(without1, 4, 'hard', () => 0.99),
        3
      ).effects.speed?.type
    ).toBe('frenzy')
  })
})

describe('the last person going out', () => {
  const left = (scores: Partial<Record<SnakeId, number>>, dead: SnakeId[], overrides: Partial<SnakeGameState> = {}) =>
    party(
      ([1, 2, 3, 4] as const).map((id) => snake(id, 5 * id, 10, 'up', { score: scores[id] ?? 0, alive: !dead.includes(id) })),
      overrides
    )

  it('ends it, the CPUs left ranked by score', () => {
    const state = left({ 2: 3, 3: 8, 4: 5 }, [1], { out: { 1: 4 } })
    expect(endOnceCpusAreAlone(state, [2, 3, 4])).toEqual({ ...state, phase: 'roundOver', outcome: { type: 'win', winner: 3, places: { 1: 4, 2: 3, 3: 1, 4: 2 } } })
  })

  it('is a draw between those on the top score, and shares the places below it', () => {
    expect(endOnceCpusAreAlone(left({ 2: 5, 3: 5, 4: 1 }, [1], { out: { 1: 4 } }), [2, 3, 4]).outcome).toEqual({ type: 'draw', places: { 1: 4, 2: 1, 3: 1, 4: 3 } })
    expect(endOnceCpusAreAlone(left({ 2: 9, 3: 5, 4: 5 }, [1], { out: { 1: 4 } }), [2, 3, 4]).outcome).toEqual({ type: 'win', winner: 2, places: { 1: 4, 2: 1, 3: 2, 4: 2 } })
  })

  it('is the last of several, one of them already out', () => {
    const state = left({ 2: 2, 4: 6 }, [1, 3], { out: { 3: 4, 1: 3 } })
    expect(endOnceCpusAreAlone(state, [2, 4]).outcome).toEqual({ type: 'win', winner: 4, places: { 1: 3, 2: 2, 3: 4, 4: 1 } })
    const still = left({ 2: 2, 4: 6 }, [1], { out: { 1: 4 } })
    expect(endOnceCpusAreAlone(still, [2, 4])).toBe(still)
  })

  it('never ends a round of people alone, one for two, or one already over', () => {
    const people = left({}, [1, 2])
    expect(endOnceCpusAreAlone(people, [])).toBe(people)
    const two = party([snake(1, 5, 10, 'up', { alive: false }), snake(2, 20, 10, 'up')])
    expect(endOnceCpusAreAlone(two, [2])).toBe(two)
    const over = left({}, [1, 2, 3], { phase: 'roundOver', outcome: { type: 'win', winner: 4, places: { 1: 4, 2: 3, 3: 2, 4: 1 } } })
    expect(endOnceCpusAreAlone(over, [2, 3, 4])).toBe(over)
  })

  it('comes out the same when they go out on the tick that leaves one CPU', () => {
    const state = tickSnake(party([snake(1, 5, 0, 'up'), snake(2, 15, 10, 'up'), snake(3, 25, 10, 'up', { alive: false })], { out: { 3: 3 } }), () => 0.5)
    expect(state.outcome).toEqual({ type: 'win', winner: 2, places: { 1: 2, 2: 1, 3: 3 } })
    expect(endOnceCpusAreAlone(state, [2, 3])).toBe(state)
  })
})
