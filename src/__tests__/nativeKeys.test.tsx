import { render } from '@testing-library/react-native'

import SnakeKeyboardInputLayer from '@/games/snake/components/KeyboardInputLayer'
import TouchInputLayer from '@/shared/match/TouchInputLayer'
import type { KeyScheme, Player, PlayerMap } from '@/shared/match/types'

// The iOS app on a Mac, or with a keyboard attached to an iPad: @tastic/input's native module sends each key's HID
// usage and characters, and the same key map as the web's steers with them (keyControls.test.ts, and
// Snake's KeyboardInputLayer test on the web).
const mockPlay = jest.fn()
jest.mock('@/shared/useGameSound', () => ({ useGameSound: () => mockPlay }))
jest.mock('@rific/feedback-press', () => ({ useVibration: () => ({ selection: jest.fn() }) }))

const KEYS = { w: 26, a: 4, d: 7, q: 20, i: 12, u: 24, ' ': 44, left: 80, right: 79, numpad8: 96, numpadEnter: 88 }
type Key = keyof typeof KEYS

const modules = (globalThis as unknown as { expo: { modules: Record<string, unknown> } }).expo.modules
const listeners = new Set<(key: object) => void>()
const send = (type: 'down' | 'up', key: Key) => listeners.forEach((listener) => listener({ type, usage: KEYS[key], characters: key.length === 1 ? key : '' }))

beforeEach(() => {
  mockPlay.mockClear()
  modules.TasticInput = {
    addListener: (_event: string, listener: (key: object) => void) => {
      listeners.add(listener)
      return { remove: () => listeners.delete(listener) }
    }
  }
})
afterEach(() => {
  delete modules.TasticInput
})

const SCHEMES: PlayerMap<KeyScheme> = { 1: 'wasd', 2: 'arrows', 3: 'ijkl', 4: 'numpad' }
const base = { controlInverted: { 1: false, 2: true, 3: false, 4: false }, currentDirections: { 1: 'up', 2: 'up', 3: 'down', 4: 'left' } } as const

const LAYERS = {
  "Trap, Turf and Tag's": (props: { enabled: boolean; humanPlayers: readonly Player[]; onTurn: jest.Mock; onActivate: jest.Mock }) => <TouchInputLayer {...base} {...props} orientationMode='faceToFace' p1OnRight keyScheme={SCHEMES} />,
  "Snake's": (props: { enabled: boolean; humanPlayers: readonly Player[]; onTurn: jest.Mock; onActivate: jest.Mock }) => <SnakeKeyboardInputLayer {...base} {...props} controlScheme={SCHEMES} />
}

describe.each(Object.entries(LAYERS))('%s keys in the native app', (_name, layer) => {
  const setup = async (humanPlayers: readonly Player[], enabled = true) => {
    const onTurn = jest.fn()
    const onActivate = jest.fn()
    const view = await render(layer({ enabled, humanPlayers, onTurn, onActivate }))
    return { onTurn, onActivate, rerender: (on: boolean) => view.rerender(layer({ enabled: on, humanPlayers, onTurn, onActivate })) }
  }

  it('steers every seat with its own keys, held together', async () => {
    const { onTurn } = await setup([1, 2, 3, 4])
    for (const key of ['d', 'left', 'i', 'numpad8'] as const) send('down', key)
    // Seat 2's controls are inverted.
    expect(onTurn.mock.calls).toEqual([
      [1, 'right'],
      [2, 'right'],
      [3, 'up'],
      [4, 'up']
    ])
  })

  it("uses each seat's powerup with its own key", async () => {
    const { onActivate } = await setup([1, 2, 3, 4])
    for (const key of ['q', ' ', 'u', 'numpadEnter'] as const) send('down', key)
    expect(onActivate.mock.calls).toEqual([[1], [2], [3], [4]])
  })

  it("does nothing with a CPU's keys, or when a key comes up", async () => {
    const { onTurn } = await setup([1])
    send('down', 'left')
    send('up', 'd')
    expect(onTurn).not.toHaveBeenCalled()
  })

  it('leaves the keyboard alone while play is paused', async () => {
    const { rerender } = await setup([1])
    expect(listeners.size).toBe(1)
    await rerender(false)
    expect(listeners.size).toBe(0)
  })
})
