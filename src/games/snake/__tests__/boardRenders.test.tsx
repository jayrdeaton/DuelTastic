// A step moves the snakes and the food through shared values and leaves the board's Skia tree as it is:
// Skia records the whole board again whenever that tree is rendered, reading every animated value on it
// back from the UI thread, which an LG Stylo 6 is busy on for most of 50 ms a frame (CLAUDE.md, "Android
// performance on the LG Stylo 6"). Only what isn't a step renders it again.
import { stepCell } from '@tastic/grid'
import { render } from '@testing-library/react-native'
import { Children, isValidElement } from 'react'

import { BODY_SEGMENTS, type BodySegments, COARSE_BODY_SEGMENTS, SnakeBoard, type SnakeBoardProps } from '@/games/snake/components/SnakeBoardCanvas'
import { SNAKE_POWERUP_ALL_TYPES } from '@/games/snake/constants/snake'
import type { SnakeArenaVariant, SnakeCount, SnakeGameState } from '@/games/snake/types'
import { applySnakePowerupActivation, applySnakeTurnIntent, createInitialSnakeState, tickSnake } from '@/games/snake/utils/snakeEngine'
import { boardRenders, playFrames } from '@/testUtils/boardRenders'

jest.mock('@shopify/react-native-skia', () => jest.requireActual('@/testUtils/boardRenders').mockSkia)
jest.mock('react-native-reanimated', () => jest.requireActual('@/testUtils/boardRenders').mockReanimated)

const COLORS = { 1: '#2196f3', 2: '#f44336', 3: '#4caf50', 4: '#fdd835' }

function props(state: SnakeGameState): SnakeBoardProps {
  return { snakes: state.snakes, food: state.food, colors: COLORS, obstacles: state.obstacles, portals: state.portals, tunnels: state.tunnels, pickups: state.pickups, phase: state.phase, cellPx: 18, grid: state.grid, tick: state.tick, tickIntervalMs: 117, wrapEdges: state.wrapEdges, onboarding: false, edgeHidden: false }
}

const seeded = () => 0.4
const step = (state: SnakeGameState) => tickSnake(state, seeded)
const round = (arenaVariant: SnakeArenaVariant = 'open', snakes: SnakeCount = 2) => step(createInitialSnakeState({ cols: 21, rows: 43 }, snakes, { arenaVariant, wrapEdges: false, speedTier: 'normal', enabledPowerups: SNAKE_POWERUP_ALL_TYPES }, undefined, seeded))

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
      // Each step does send both snakes on.
      expect(boardRenders.changes - before).toBeGreaterThanOrEqual(2)
    }
    expect(state.phase).toBe('playing')
    expect(state.tick).toBe(start + 10)
    expect(boardRenders.canvas).toBe(1)
  })

  it('moves its food, its solo snake, and a snake over a wrapped edge the same way', async () => {
    let state = round('open', 1)
    const view = await render(<SnakeBoard {...props(state)} />)
    const ahead = state.snakes[0].body[state.snakes[0].body.length - 1]
    state = { ...state, food: [{ x: ahead.x, y: ahead.y - 1 }] }
    await view.rerender(<SnakeBoard {...props(state)} />)
    const before = boardRenders.changes
    state = step(state)
    expect(state.snakes[0].score).toBe(1)
    await view.rerender(<SnakeBoard {...props(state)} />)
    // The snake's step, its bigger head, and where the food is now.
    expect(boardRenders.changes - before).toBeGreaterThanOrEqual(3)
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

  it.each([3, 4] as const)("moves a party's %i snakes and both its pieces of food without rendering its Skia tree again", async (count) => {
    let state = round('pillars', count)
    const view = await render(<SnakeBoard {...props(state)} />)
    for (let i = 0; i < 6; i++) {
      if (i === 2) state = applySnakeTurnIntent(applySnakeTurnIntent(state, 1, 'left'), 3, 'down')
      state = step(state)
      const before = boardRenders.changes
      await view.rerender(<SnakeBoard {...props(state)} />)
      // Each step sends every snake on.
      expect(boardRenders.changes - before).toBeGreaterThanOrEqual(count)
    }
    // Both pieces eaten at once, by seats 2 and 3.
    const ahead = [state.snakes[1], state.snakes[2]].map(({ body, direction }) => stepCell(body[body.length - 1], direction))
    state = { ...state, food: ahead }
    await view.rerender(<SnakeBoard {...props(state)} />)
    state = step(state)
    expect(state.snakes.map((s) => s.score).slice(1, 3)).toEqual([1, 1])
    const before = boardRenders.changes
    await view.rerender(<SnakeBoard {...props(state)} />)
    // Every snake's step, two bigger heads, and where both pieces are now.
    expect(boardRenders.changes - before).toBeGreaterThanOrEqual(count + 4)
    expect(state.phase).toBe('playing')
    expect(boardRenders.canvas).toBe(1)
  })

  it('renders it once for a snake going out while the rest play on, and not for the steps after', async () => {
    let state = round('open', 4)
    const view = await render(<SnakeBoard {...props(state)} />)
    state = { ...state, out: { 3: 4 }, snakes: state.snakes.map((s) => (s.id === 3 ? { ...s, alive: false, crashCell: s.body[0] } : s)) }
    await view.rerender(<SnakeBoard {...props(state)} />)
    expect(boardRenders.canvas).toBe(2)
    for (let i = 0; i < 4; i++) {
      state = step(state)
      await view.rerender(<SnakeBoard {...props(state)} />)
    }
    expect(state.phase).toBe('playing')
    expect(boardRenders.canvas).toBe(2)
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

// A party's snakes are 35 segments, or 18 from GO on where the countdown ran slowly, as it does on an LG
// Stylo 6, which plays four of them at 17 frames a second at 35 (CLAUDE.md, "Four riders on the LG Stylo 6").
describe("how finely Snake's board cuts its snakes", () => {
  const countdown = (count: SnakeCount) => ({ ...props(round('open', count)), onboarding: true })
  // How each snake it drew last is cut now.
  const cuts = () =>
    Children.toArray(boardRenders.children)
      .filter((child) => isValidElement<{ segments?: { value: BodySegments } }>(child))
      .flatMap((child) => (child.props.segments ? [child.props.segments.value] : []))
  const all = (count: number, segments: BodySegments) => Array(count).fill(segments)
  const SLOW = 48
  const SMOOTH = 1000 / 60
  // About as many frames as a countdown of 2.9s has.
  const run = (ms: number) => playFrames(Math.round(2900 / ms), ms)

  it.each([3, 4] as const)('is at 35 for a countdown of %i, then at 18 if it ran slowly', async (count) => {
    const shown = countdown(count)
    const view = await render(<SnakeBoard {...shown} />)
    run(SLOW)
    expect(cuts()).toEqual(all(count, BODY_SEGMENTS))
    await view.rerender(<SnakeBoard {...shown} onboarding={false} />)
    expect(cuts()).toEqual(all(count, COARSE_BODY_SEGMENTS))
  })

  // 60 and 120 frames a second, and an iPhone's 30 in Low Power Mode.
  it.each([SMOOTH, 1000 / 120, 1000 / 30])('stays at 35 after one at %d ms a frame, however slow the round is', async (ms) => {
    const shown = countdown(4)
    const view = await render(<SnakeBoard {...shown} />)
    run(ms)
    await view.rerender(<SnakeBoard {...shown} onboarding={false} />)
    run(SLOW)
    await view.rerender(<SnakeBoard {...shown} onboarding={false} phase='roundOver' />)
    expect(cuts()).toEqual(all(4, BODY_SEGMENTS))
  })

  it.each([1, 2] as const)('is 35 for %i whatever the countdown', async (count) => {
    const shown = countdown(count)
    const view = await render(<SnakeBoard {...shown} />)
    run(SLOW)
    await view.rerender(<SnakeBoard {...shown} onboarding={false} />)
    expect(cuts()).toEqual(all(count, BODY_SEGMENTS))
  })

  it('stays at 18 for the next rounds, whose countdowns that makes faster, and as snakes go out', async () => {
    const shown = countdown(4)
    const view = await render(<SnakeBoard {...shown} />)
    run(SLOW)
    await view.rerender(<SnakeBoard {...shown} onboarding={false} />)
    const snakes = shown.snakes.map((s) => (s.id > 2 ? { ...s, alive: false, crashCell: s.body[0] } : s))
    await view.rerender(<SnakeBoard {...shown} onboarding={false} snakes={snakes} />)
    expect(cuts()).toEqual(all(4, COARSE_BODY_SEGMENTS))
    await view.rerender(<SnakeBoard {...shown} />)
    run(SMOOTH)
    await view.rerender(<SnakeBoard {...shown} onboarding={false} />)
    expect(cuts()).toEqual(all(4, COARSE_BODY_SEGMENTS))
  })

  it("leaves out each countdown's first half second", async () => {
    const shown = countdown(4)
    const view = await render(<SnakeBoard {...shown} />)
    for (let i = 0; i < 2; i++) {
      await view.rerender(<SnakeBoard {...shown} />)
      playFrames(5, 100)
      playFrames(20, SMOOTH)
      await view.rerender(<SnakeBoard {...shown} onboarding={false} />)
      expect(cuts()).toEqual(all(4, BODY_SEGMENTS))
    }
  })

  it('times each countdown on its own', async () => {
    const shown = countdown(4)
    const view = await render(<SnakeBoard {...shown} />)
    run(SMOOTH)
    await view.rerender(<SnakeBoard {...shown} onboarding={false} />)
    run(SLOW)
    await view.rerender(<SnakeBoard {...shown} />)
    run(SLOW)
    expect(cuts()).toEqual(all(4, BODY_SEGMENTS))
    await view.rerender(<SnakeBoard {...shown} onboarding={false} />)
    expect(cuts()).toEqual(all(4, COARSE_BODY_SEGMENTS))
  })
})
