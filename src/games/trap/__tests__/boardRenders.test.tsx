// A step moves Trap's riders through shared values and leaves the board's Skia tree as it is: Skia
// records the whole board again whenever that tree is rendered, reading every animated value on it back
// from the UI thread, and once a step that held an LG Stylo 6's JS thread for nearly half the round
// (CLAUDE.md, "Android performance on the LG Stylo 6"). Only what isn't a step renders it again.
import { render } from '@testing-library/react-native'

import { GameBoard, type GameBoardProps } from '@/games/trap/components/GameBoard'
import { POWERUP_ALL_TYPES } from '@/games/trap/constants/game'
import type { ArenaVariant, GameState } from '@/games/trap/types'
import { applyActivation, applyTurnIntent, createInitialGameState, startPlaying, tickGame } from '@/games/trap/utils/gameEngine'
import { boardRenders } from '@/testUtils/boardRenders'

jest.mock('@shopify/react-native-skia', () => jest.requireActual('@/testUtils/boardRenders').mockSkia)
jest.mock('react-native-reanimated', () => jest.requireActual('@/testUtils/boardRenders').mockReanimated)

const COLORS = { 1: '#2196f3', 2: '#f44336' }
// The pack's play screen makes these once a render from the theme; here they're just strings.
function props(state: GameState): GameBoardProps {
  return { players: state.players, phase: state.phase, tickIntervalMs: 67, cellPx: 8, grid: state.grid, orientationMode: 'faceToFace', p1OnRight: true, tick: state.tick, pickups: state.pickups, pickupColor: '#5cf32c', obstacles: state.obstacles, obstacleColor: '#7b787a', portals: state.portals, overpass: state.overpass, deckColor: '#000000', trailSpeedRate: 0.5, wrapEdges: false }
}

const seeded = () => 0.4
const step = (state: GameState) => tickGame(state, undefined, 0.5, POWERUP_ALL_TYPES, seeded)
const round = (arena: ArenaVariant = 'open') => step(startPlaying(createInitialGameState(393, 720, 'faceToFace', COLORS, 8, true, arena)))

describe("Trap's board", () => {
  beforeEach(() => {
    boardRenders.canvas = 0
    boardRenders.changes = 0
  })
  it.each(['open', 'pillars', 'gauntlet', 'portals', 'underpass'] as ArenaVariant[])('moves its riders through steps and turns on %s without rendering its Skia tree again', async (arena) => {
    let state = round(arena)
    const view = await render(<GameBoard {...props(state)} />)
    const start = state.tick
    for (let i = 0; i < 12; i++) {
      if (i === 5) state = applyTurnIntent(applyTurnIntent(state, 1, 'left'), 2, 'right')
      state = step(state)
      const before = boardRenders.changes
      await view.rerender(<GameBoard {...props(state)} />)
      // Each step does send both riders on.
      expect(boardRenders.changes - before).toBeGreaterThanOrEqual(4)
    }
    expect(state.phase).toBe('playing')
    expect(state.tick).toBe(start + 12)
    // Nor the Canvas round it, which registers a frame callback again each time it is.
    expect(boardRenders.canvas).toBe(1)
  })

  it('renders it again for a box taken, an effect starting and running out, and a crash', async () => {
    let state = round()
    const view = await render(<GameBoard {...props(state)} />)
    const show = async (next: GameState) => {
      state = next
      const before = boardRenders.canvas
      await view.rerender(<GameBoard {...props(state)} />)
      return boardRenders.canvas - before
    }
    const held = (type: 'shield' | 'prune'): GameState => ({ ...state, players: { ...state.players, 1: { ...state.players[1], heldPowerup: type } } })

    expect(await show({ ...state, pickups: [{ id: 'another', type: 'shield', cell: { x: 10, y: 10 } }] })).toBe(1)
    // What's held shows in its badge, not on the board.
    expect(await show(held('shield'))).toBe(0)
    expect(await show(applyActivation(state, 1))).toBe(1)
    expect(await show(step(state))).toBe(0)
    expect(await show({ ...state, players: { ...state.players, 1: { ...state.players[1], effects: { speed: null, control: null, shield: null } } } })).toBe(1)
    // A Prune cuts the other rider's trail through its shared values.
    expect(await show(applyActivation(held('prune'), 1))).toBe(0)
    expect(await show({ ...state, phase: 'roundOver', players: { ...state.players, 2: { ...state.players[2], alive: false, crashCell: state.players[2].trail[0] } } })).toBe(1)
  })
})
