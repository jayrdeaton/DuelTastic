// A step moves Tag's riders through shared values and leaves the board's Skia tree as it is, as in
// Trap (trap/__tests__/boardRenders.test.tsx): Tag's riders step on their own clocks, some forty times a
// second between them. Only what isn't a step renders it again.
import { render } from '@testing-library/react-native'

import { boardRenders } from '@/testUtils/boardRenders'

import { applyTagActivation, applyTagTurn, createTagState, freezeLeft, startTag, tickTag } from '../engine'
import { TagBoard, type TagBoardProps } from '../TagBoard'
import type { TagArena, TagState } from '../types'

jest.mock('@shopify/react-native-skia', () => jest.requireActual('@/testUtils/boardRenders').mockSkia)
jest.mock('react-native-reanimated', () => jest.requireActual('@/testUtils/boardRenders').mockReanimated)

const COLORS = { 1: '#2196f3', 2: '#f44336' }
function props(state: TagState): TagBoardProps {
  return { grid: state.grid, cellPx: 8, pillars: state.pillars, portals: state.portals, players: state.players, it: state.it, orientationMode: 'faceToFace', p1OnRight: true, freezeLeft: freezeLeft(state), colors: { ...COLORS }, phase: state.phase, tick: state.tick, intervalMs: 42, structureColor: '#7b787a', pickups: state.pickups, pickupColor: '#5cf32c' }
}

const step = (state: TagState) => tickTag(state, ['dash'], () => 0.4)
const round = (arena: TagArena = 'open') => step(startTag(createTagState({ grid: { cols: 49, rows: 90 }, layout: 'faceToFace', arena })))

describe("Tag's board", () => {
  beforeEach(() => {
    boardRenders.canvas = 0
    boardRenders.changes = 0
  })

  it.each(['open', 'pillars', 'gauntlet', 'portals'] as TagArena[])('moves its riders through steps and turns on %s without rendering its Skia tree again', async (arena) => {
    let state = round(arena)
    const view = await render(<TagBoard {...props(state)} />)
    for (let i = 0; i < 14; i++) {
      if (i === 2) state = applyTagTurn(applyTagTurn(state, 1, 'left'), 2, 'right')
      state = step(state)
      const before = boardRenders.changes
      await view.rerender(<TagBoard {...props(state)} />)
      // Each step does send both riders on, head and tail.
      expect(boardRenders.changes - before).toBeGreaterThanOrEqual(4)
    }
    expect(state.phase).toBe('playing')
    expect(boardRenders.canvas).toBe(1)
  })

  it('renders it again for a box, an effect, a daze and a tag, but not as a freeze runs out', async () => {
    let state = round()
    const view = await render(<TagBoard {...props(state)} />)
    const show = async (next: TagState) => {
      state = next
      const before = boardRenders.canvas
      await view.rerender(<TagBoard {...props(state)} />)
      return boardRenders.canvas - before
    }
    const player1 = (change: Partial<TagState['players'][1]>): TagState => ({ ...state, players: { ...state.players, 1: { ...state.players[1], ...change } } })

    expect(await show({ ...state, pickups: [{ id: 'another', type: 'dash', cell: { x: 10, y: 10 } }] })).toBe(1)
    // What's held shows in its badge, not on the board.
    expect(await show(player1({ held: 'dash' }))).toBe(0)
    expect(await show(applyTagActivation(state, 1))).toBe(1)
    expect(await show(step(state))).toBe(0)
    expect(await show(player1({ effects: { speed: null, reverse: null, shield: null } }))).toBe(1)

    expect(await show(player1({ dazedThrough: state.tick + 3 }))).toBe(1)
    expect(await show(step(state))).toBe(0)
    expect(await show(player1({ dazedThrough: 0 }))).toBe(1)

    // Tagged: player 1 is It, and frozen. The ring empties through a shared value.
    expect(await show({ ...state, it: 1, frozenThrough: state.tick + 8 })).toBe(1)
    for (let i = 0; i < 5; i++) {
      const before = boardRenders.changes
      expect(await show(step(state))).toBe(0)
      expect(boardRenders.changes).toBeGreaterThan(before)
    }
    // Free to move: the ring goes and the glow comes up.
    expect(await show({ ...state, frozenThrough: 0 })).toBe(1)
  })
})
