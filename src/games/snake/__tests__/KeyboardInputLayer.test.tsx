import { cleanup, render } from '@testing-library/react-native'
import { Platform } from 'react-native'

import KeyboardInputLayer from '@/games/snake/components/KeyboardInputLayer'
import { DEFAULT_SETTINGS } from '@/games/snake/settings'

const mockPlayTurn = jest.fn()
jest.mock('@/shared/useGameSound', () => ({ useGameSound: () => mockPlayTurn }))
jest.mock('@rific/feedback-press', () => ({ useVibration: () => ({ selection: jest.fn() }) }))

// Four people at one computer, each with their own keys. The tests run without a DOM, so a stand-in
// window is enough to press them.
describe("KeyboardInputLayer's four seats", () => {
  const os = Platform.OS
  const globals = globalThis as unknown as { window: { addEventListener?: unknown; removeEventListener?: unknown } }
  const original = { add: globals.window.addEventListener, remove: globals.window.removeEventListener }
  let press: (event: { key: string; code: string }) => boolean

  beforeEach(() => {
    Platform.OS = 'web'
    mockPlayTurn.mockClear()
    globals.window.addEventListener = (type: string, listener: (event: object) => void) => {
      if (type !== 'keydown') return
      press = (event) => {
        let prevented = false
        listener({ ...event, preventDefault: () => (prevented = true) })
        return prevented
      }
    }
    globals.window.removeEventListener = () => undefined
  })
  afterEach(async () => {
    await cleanup()
    Platform.OS = os
    globals.window.addEventListener = original.add
    globals.window.removeEventListener = original.remove
  })

  async function renderKeys(out = {}) {
    const onTurn = jest.fn()
    const onActivate = jest.fn()
    await render(<KeyboardInputLayer enabled humanPlayers={[1, 2, 3, 4]} controlScheme={DEFAULT_SETTINGS.controlScheme} onTurn={onTurn} onActivate={onActivate} controlInverted={{ 1: false, 2: false, 3: false, 4: true }} currentDirections={{ 1: 'up', 2: 'down', 3: 'left', 4: 'right' }} out={out} />)
    return { onTurn, onActivate }
  }

  it('steers each snake with its own keys', async () => {
    const { onTurn } = await renderKeys()
    press({ key: 'd', code: 'KeyD' })
    press({ key: 'ArrowLeft', code: 'ArrowLeft' })
    press({ key: 'k', code: 'KeyK' })
    press({ key: '8', code: 'Numpad8' })
    // Seat 4 is mesmerized.
    expect(onTurn.mock.calls).toEqual([
      [1, 'right'],
      [2, 'left'],
      [3, 'down'],
      [4, 'down']
    ])
    expect(mockPlayTurn).toHaveBeenCalledTimes(4)
  })

  it("uses each snake's powerup with its own key", async () => {
    const { onActivate } = await renderKeys()
    for (const event of [
      { key: 'q', code: 'KeyQ' },
      { key: ' ', code: 'Space' },
      { key: 'u', code: 'KeyU' },
      { key: 'Enter', code: 'NumpadEnter' }
    ])
      press(event)
    expect(onActivate.mock.calls).toEqual([[1], [2], [3], [4]])
  })

  it("hears nothing from a seat that's out, though its keys still don't scroll the page", async () => {
    const { onTurn, onActivate } = await renderKeys({ 2: 4 })
    expect(press({ key: 'ArrowLeft', code: 'ArrowLeft' })).toBe(true)
    expect(press({ key: ' ', code: 'Space' })).toBe(true)
    expect(onTurn).not.toHaveBeenCalled()
    expect(onActivate).not.toHaveBeenCalled()
    expect(mockPlayTurn).not.toHaveBeenCalled()
    press({ key: 'l', code: 'KeyL' })
    expect(onTurn).toHaveBeenCalledWith(3, 'right')
  })

  it('has keys for four by default, all different', () => {
    expect(Object.keys(DEFAULT_SETTINGS.controlScheme)).toEqual(['1', '2', '3', '4'])
    expect(new Set(Object.values(DEFAULT_SETTINGS.controlScheme)).size).toBe(4)
  })
})
