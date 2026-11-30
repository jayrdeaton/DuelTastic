// A step moves the snakes and the food through shared values and leaves the board's Skia tree as it is:
// Skia records the whole board again whenever that tree is rendered, reading every animated value on it
// back from the UI thread, which an LG Stylo 6 is busy on for most of 50 ms a frame (CLAUDE.md, "Android
// performance on the LG Stylo 6"). Only what isn't a step renders it again.
import { render } from '@testing-library/react-native'

import { SnakeBoard, type SnakeBoardProps } from '@/games/snake/components/SnakeBoardCanvas'
import { SNAKE_POWERUP_ALL_TYPES } from '@/games/snake/constants/snake'
import type { SnakeArenaVariant, SnakeGameState } from '@/games/snake/types'
import { applySnakePowerupActivation, applySnakeTurnIntent, createInitialSnakeState, tickSnake } from '@/games/snake/utils/snakeEngine'
import { boardRenders } from '@/testUtils/boardRenders'

jest.mock('@shopify/react-native-skia', () => jest.requireActual('@/testUtils/boardRenders').mockSkia)
jest.mock('react-native-reanimated', () => jest.requireActual('@/testUtils/boardRenders').mockReanimated)

function props(state: SnakeGameState): SnakeBoardProps {
  return { snakes: state.snakes, food: state.food, obstacles: state.obstacles, portals: state.portals, tunnels: state.tunnels, pickups: state.pickups, phase: state.phase, cellPx: 18, grid: state.grid, tick: state.tick, tickIntervalMs: 117, wrapEdges: state.wrapEdges, onboarding: false }
}

const seeded = () => 0.4
const step = (state: SnakeGameState) => tickSnake(state, seeded)
const round = (arenaVariant: SnakeArenaVariant = 'open', snakes: 1 | 2 = 2) => step(createInitialSnakeState({ cols: 21, rows: 43 }, snakes, { arenaVariant, wrapEdges: false, speedTier: 'normal', enabledPowerups: SNAKE_POWERUP_ALL_TYPES }, undefined, seeded))

describe("Snake's board", () => {
  beforeEach(() => {
    boardRenders.canvas = 0
    boardRenders.changes = 0
  })

  it.each(['open', 'pillars', 'gauntlet', 'portals', 'underpass'] as SnakeArenaVariant[])('moves its snakes through steps and turns on %s without rendering its Skia tree again', async (arena) => {
    let state = round(arena)
    const view = await render(<SnakeBoard {...props(state)} />)
    const start = state.tick
    for (let i = 0; i < 10; i++) {
      if (i === 3) state = applySnakeTurnIntent(applySnakeTurnIntent(state, 1, 'left'), 2, 'right')
      if (i === 6) state = applySnakeTurnIntent(applySnakeTurnIntent(state, 1, 'up'), 2, 'down')
      state = step(state)
      const before = boardRenders.changes
      await view.rerender(<SnakeBoard {...props(state)} />)
      // Each step does send both snakes on: its body, and its glide started again.
      expect(boardRenders.changes - before).toBeGreaterThanOrEqual(6)
    }
    expect(state.phase).toBe('playing')
    expect(state.tick).toBe(start + 10)
    expect(boardRenders.canvas).toBe(1)
  })

  it('moves its food, its solo snake, and a snake over a wrapped edge the same way', async () => {
    let state = round('open', 1)
    const view = await render(<SnakeBoard {...props(state)} />)
    const ahead = state.snakes[0].body[state.snakes[0].body.length - 1]
    state = { ...state, food: { x: ahead.x, y: ahead.y - 1 } }
    await view.rerender(<SnakeBoard {...props(state)} />)
    const before = boardRenders.changes
    state = step(state)
    expect(state.snakes[0].score).toBe(1)
    await view.rerender(<SnakeBoard {...props(state)} />)
    // The snake's body and glide, its bigger head, and where the food is now.
    expect(boardRenders.changes - before).toBeGreaterThanOrEqual(5)
    expect(boardRenders.canvas).toBe(1)

    let wrapped: SnakeGameState = { ...state, wrapEdges: true }
    await view.rerender(<SnakeBoard {...props(wrapped)} />)
    const drawn = boardRenders.canvas
    const rows = new Set<number>()
    for (let i = 0; i < 43; i++) {
      wrapped = step(wrapped)
      rows.add(wrapped.snakes[0].body[wrapped.snakes[0].body.length - 1].y)
      await view.rerender(<SnakeBoard {...props({ ...wrapped, pickups: state.pickups })} />)
    }
    expect(rows.size).toBe(43)
    expect(boardRenders.canvas).toBe(drawn)
  })

  it('renders it again for a box taken, an effect starting and running out, and a crash', async () => {
    let state = round()
    const view = await render(<SnakeBoard {...props(state)} />)
    const show = async (next: SnakeGameState) => {
      state = next
      const before = boardRenders.canvas
      await view.rerender(<SnakeBoard {...props(state)} />)
      return boardRenders.canvas - before
    }
    const held = (type: 'scales' | 'constrict'): SnakeGameState => ({ ...state, snakes: state.snakes.map((s) => (s.id === 1 ? { ...s, heldPowerup: type } : s)) })

    expect(await show({ ...state, pickups: [{ id: 'another', type: 'scales', cell: { x: 10, y: 10 } }] })).toBe(1)
    // What's held shows in its badge, not on the board.
    expect(await show(held('scales'))).toBe(0)
    expect(await show(applySnakePowerupActivation(state, 1))).toBe(1)
    expect(await show(step(state))).toBe(0)
    expect(await show({ ...state, snakes: state.snakes.map((s) => ({ ...s, effects: { speed: null, control: null, shield: null } })) })).toBe(1)
    // A Constrict shortens the other snake through its shared values.
    expect(await show(applySnakePowerupActivation(held('constrict'), 1))).toBe(0)
    expect(await show({ ...state, phase: 'roundOver', snakes: state.snakes.map((s) => (s.id === 2 ? { ...s, alive: false, crashCell: s.body[0] } : s)) })).toBe(1)
  })
})
