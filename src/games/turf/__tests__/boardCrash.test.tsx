// A rider that goes out of a party bursts once: the burst is the same element while the rest ride on and
// once the round is over, rather than played again with the last one's.
import { render } from '@testing-library/react-native'
import type { ReactNode } from 'react'

import { createTurfState, startTurf, tickTurf } from '../engine'
import { TurfBoard, type TurfBoardProps } from '../TurfBoard'
import type { TurfState } from '../types'

const mockCrashes: string[] = []
jest.mock('@/shared/match/RiderCrash', () => {
  const { useEffect } = jest.requireActual('react')
  return {
    RiderCrash: function RiderCrash({ color }: { color: string }) {
      useEffect(() => {
        mockCrashes.push(color)
        // Once, as it mounts.
        // eslint-disable-next-line react-hooks/exhaustive-deps
      }, [])
      return null
    }
  }
})
jest.mock('@shopify/react-native-skia', () => {
  const { mockSkia } = jest.requireActual('@/testUtils/boardRenders')
  const drawn: Record<string, unknown> = { __esModule: true, Canvas: ({ children }: { children: ReactNode }) => children, Path: () => null, Circle: () => null, Group: () => null }
  return new Proxy(drawn, { get: (target, prop: string) => (prop in target ? target[prop] : mockSkia[prop]) })
})
jest.mock('@/shared/match/ArenaBlocks', () => ({ ArenaBlocks: () => null }))
jest.mock('@/shared/match/Gates', () => ({ Gates: () => null, useGateColors: () => [] }))
jest.mock('@/shared/match/SplitWalls', () => ({ SplitWalls: () => null, EdgeFade: ({ children }: { children: unknown }) => children }))
jest.mock('@/shared/match/RiderHead', () => ({ RiderHead: () => null }))
jest.mock('@/shared/BoardPowerups', () => ({ EffectRings: () => null, PickupGlyph: () => null }))
jest.mock('react-native-reanimated', () => jest.requireActual('@/testUtils/boardRenders').mockReanimated)

const COLORS = { 1: '#2196f3', 2: '#f44336', 3: '#4caf50' }
const props = (state: TurfState): TurfBoardProps => ({ grid: state.grid, cellPx: 8, owner: state.owner, obstacles: state.obstacles, portals: state.portals, seats: state.seats, players: state.players, colors: COLORS, orientationMode: 'faceToFace', p1OnRight: true, phase: state.phase, tick: state.tick, intervalMs: 90, structureColor: '#7b787a', pickups: state.pickups, pickupColor: '#ffffff', edgeHidden: false })
const offTheBoard = (state: TurfState, seat: 2 | 3): TurfState => ({ ...state, players: { ...state.players, [seat]: { ...state.players[seat]!, head: { x: 0, y: 30 }, direction: 'left', trail: [] } } })

it('bursts each rider once, whichever of the round and its end comes after', async () => {
  let state = startTurf(createTurfState({ grid: { cols: 60, rows: 80 }, layout: 'faceToFace', seats: [1, 2, 3] }))
  const view = await render(<TurfBoard {...props(state)} />)
  const show = async (next: TurfState) => {
    state = next
    await view.rerender(<TurfBoard {...props(state)} />)
  }
  await show(tickTurf(offTheBoard(state, 3)))
  expect(state.phase).toBe('playing')
  expect(mockCrashes).toEqual([COLORS[3]])
  await show(tickTurf(state))
  await show(tickTurf(offTheBoard(state, 2)))
  expect(state.phase).toBe('roundOver')
  expect(mockCrashes).toEqual([COLORS[3], COLORS[2]])
})
