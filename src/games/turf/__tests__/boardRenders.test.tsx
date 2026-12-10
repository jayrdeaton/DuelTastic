// A step moves Turf's riders through shared values and leaves the board's Skia tree as it is, as in
// Trap (trap/__tests__/boardRenders.test.tsx). Only what isn't a step renders it again.
import { render } from '@testing-library/react-native'

import { boardRenders } from '@/testUtils/boardRenders'

import { TURF_FLIGHT_TICKS } from '../constants'
import { applyTurfActivation, applyTurfTurn, createTurfState, finishTurfOnTime, startTurf, tickTurf } from '../engine'
import { TurfBoard, type TurfBoardProps } from '../TurfBoard'
import { DEFAULT_TURF_RULES, type TurfArena, type TurfState } from '../types'

jest.mock('@shopify/react-native-skia', () => jest.requireActual('@/testUtils/boardRenders').mockSkia)
jest.mock('react-native-reanimated', () => jest.requireActual('@/testUtils/boardRenders').mockReanimated)

const COLORS = { 1: '#2196f3', 2: '#f44336', 3: '#4caf50', 4: '#fdd835' }
function props(state: TurfState): TurfBoardProps {
  return { grid: state.grid, cellPx: 8, owner: state.owner, obstacles: state.obstacles, portals: state.portals, seats: state.seats, players: state.players, colors: { ...COLORS }, orientationMode: 'faceToFace', p1OnRight: true, phase: state.phase, tick: state.tick, intervalMs: 90, structureColor: '#7b787a', pickups: state.pickups, pickupColor: '#5cf32c', edgeHidden: false }
}

const RULES = { ...DEFAULT_TURF_RULES, crash: 'home' as const, powerups: ['dash' as const] }
const step = (state: TurfState) => tickTurf(state, RULES, () => 0.4)
const round = (arena: TurfArena = 'open') => step(startTurf(createTurfState({ grid: { cols: 49, rows: 90 }, layout: 'faceToFace', arena })))

describe("Turf's board", () => {
  beforeEach(() => {
    boardRenders.canvas = 0
    boardRenders.changes = 0
  })

  it.each(['open', 'pillars', 'gauntlet', 'portals'] as TurfArena[])('moves its riders through steps, turns and trails on %s without rendering its Skia tree again', async (arena) => {
    let state = round(arena)
    const view = await render(<TurfBoard {...props(state)} />)
    for (let i = 0; i < 14; i++) {
      if (i === 8) state = applyTurfTurn(applyTurfTurn(state, 1, 'left'), 2, 'right')
      state = step(state)
      const before = boardRenders.changes
      await view.rerender(<TurfBoard {...props(state)} />)
      // Each step does send both riders on.
      expect(boardRenders.changes - before).toBeGreaterThanOrEqual(2)
    }
    expect(state.phase).toBe('playing')
    // Out on a trail by now, its cells sent too.
    expect(state.players[1].trail.length).toBeGreaterThan(5)
    expect(boardRenders.canvas).toBe(1)
  })

  it('renders it again for ground claimed, a box, an effect, a crash home and its landing, and the end', async () => {
    let state = round()
    const view = await render(<TurfBoard {...props(state)} />)
    const show = async (next: TurfState) => {
      state = next
      const before = boardRenders.canvas
      await view.rerender(<TurfBoard {...props(state)} />)
      return boardRenders.canvas - before
    }
    const player1 = (change: Partial<TurfState['players'][1]>): TurfState => ({ ...state, players: { ...state.players, 1: { ...state.players[1], ...change } } })

    expect(await show({ ...state, owner: state.owner.slice() })).toBe(1)
    expect(await show({ ...state, pickups: [{ id: 'another', type: 'dash', cell: { x: 10, y: 10 } }] })).toBe(1)
    // What's held shows in its badge, not on the board.
    expect(await show(player1({ held: 'dash' }))).toBe(0)
    expect(await show(applyTurfActivation(state, 1))).toBe(1)
    expect(await show(step(state))).toBe(0)
    expect(await show(player1({ effects: { speed: null, reverse: null, shield: null } }))).toBe(1)

    // Sent home after a crash: the burst and the stars, then the stars again once it lands.
    const flight = { from: { x: 0, y: 5 }, trail: [{ x: 1, y: 5 }], startTick: state.tick, landsAtTick: state.tick + TURF_FLIGHT_TICKS }
    expect(await show(player1({ flight }))).toBeGreaterThan(0)
    expect(await show(step(state))).toBe(0)
    expect(await show(player1({ flight: null }))).toBe(1)
    expect(await show(step(state))).toBe(0)

    expect(await show(finishTurfOnTime(state))).toBeGreaterThan(0)
  })

  it('moves four riders without rendering it again, and renders it once for each going out', async () => {
    const rules = { ...DEFAULT_TURF_RULES }
    const wide = { grid: { cols: 96, rows: 128 }, layout: 'faceToFace' as const, seats: [1, 2, 3, 4] as const }
    let state = tickTurf(startTurf(createTurfState(wide)), rules)
    const view = await render(<TurfBoard {...props(state)} />)
    const show = async (next: TurfState) => {
      state = next
      const before = { ...boardRenders }
      await view.rerender(<TurfBoard {...props(state)} />)
      return { canvas: boardRenders.canvas - before.canvas, changes: boardRenders.changes - before.changes }
    }
    for (let i = 0; i < 14; i++) {
      const { canvas, changes } = await show(tickTurf(state, rules))
      expect(canvas).toBe(0)
      expect(changes).toBeGreaterThanOrEqual(4)
    }

    // Seat 3 rides off the board: its crash, and its ground gone, in one.
    const atTheEdge = { ...state, players: { ...state.players, 3: { ...state.players[3]!, head: { x: 0, y: 64 }, trail: [] } } }
    await show(atTheEdge)
    expect((await show(tickTurf(state, rules))).canvas).toBe(1)
    expect(state.out).toEqual({ 3: 4 })
    // The rest ride on.
    for (let i = 0; i < 3; i++) expect((await show(tickTurf(state, rules))).canvas).toBe(0)
  })
})
