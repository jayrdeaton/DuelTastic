// Every useGameSound call is a pool of its own with at least one native player, built on the JS
// thread as a match starts (constants/sounds.ts). These pin that each part of Snake opens only the
// clips it plays, once each.
import { render } from '@testing-library/react-native'
import { readFileSync } from 'fs'
import { join } from 'path'
import { Platform } from 'react-native'

import KeyboardInputLayer from '@/games/snake/components/KeyboardInputLayer'
import OnboardingOverlay from '@/games/snake/components/OnboardingOverlay'
import TouchInputLayer from '@/games/snake/components/TouchInputLayer'
import { SNAKE_SOUNDS } from '@/games/snake/constants/sounds'

const mockOpened: { source: unknown; enabled: boolean }[] = []
jest.mock('@/shared/useGameSound', () => ({
  useGameSound: (source: unknown, options?: { enabled?: boolean }) => {
    mockOpened.push({ source, enabled: options?.enabled ?? true })
    return jest.fn()
  }
}))
jest.mock('@rific/feedback-press', () => ({ useVibration: () => ({ selection: jest.fn() }) }))
jest.mock('@rific/auto-paper', () => ({ useAutoPaperTheme: () => ({ dark: true, colors: {}, fonts: { displayLarge: { fontFamily: 'mono' } } }) }))
jest.mock('@tastic/core', () => ({ useOrientationState: () => ({ orientationMode: 'faceToFace', p1OnRight: false, upsideDown: false }), useIsTouchPrimaryDevice: () => true }))

const input = { enabled: true, onTurn: jest.fn(), onActivate: jest.fn(), controlInverted: { 1: false, 2: false }, currentDirections: { 1: 'up', 2: 'up' } } as const
// Paused, so it adds no key listener (there is no window here) but still opens what it opens in play.
const keyboard = <KeyboardInputLayer {...input} enabled={false} humanPlayers={[1]} controlScheme={{ 1: 'wasd', 2: 'arrows' }} />

describe("Snake's sounds", () => {
  const os = Platform.OS
  beforeEach(() => {
    mockOpened.length = 0
  })
  afterEach(() => {
    Platform.OS = os
  })

  it('opens the turn sound alone for swipes', async () => {
    await render(<TouchInputLayer {...input} humanPlayers={[1]} />)
    expect(mockOpened).toEqual([{ source: SNAKE_SOUNDS.turn, enabled: true }])
  })

  it('makes no player for the keyboard on a phone, where it plays nothing', async () => {
    Platform.OS = 'android'
    await render(keyboard)
    expect(mockOpened).toEqual([{ source: SNAKE_SOUNDS.turn, enabled: false }])
  })

  it('opens the turn sound for the keyboard on the web', async () => {
    Platform.OS = 'web'
    await render(keyboard)
    expect(mockOpened).toEqual([{ source: SNAKE_SOUNDS.turn, enabled: true }])
  })

  it('opens the tick and the go for the countdown', async () => {
    await render(<OnboardingOverlay onComplete={jest.fn()} humanPlayers={[1]} colors={{ 1: '#2196f3', 2: '#f44336' }} />)
    expect(mockOpened.map((o) => o.source)).toEqual([SNAKE_SOUNDS.countdownTick, SNAKE_SOUNDS.countdownGo])
  })

  it('opens three more on the play screen, and no hook opens them all', () => {
    const source = readFileSync(join(__dirname, '..', 'PlayScreen.tsx'), 'utf8')
    expect([...source.matchAll(/useGameSound\(SNAKE_SOUNDS\.(\w+)/g)].map((m) => m[1])).toEqual(['gameOver', 'activate', 'pickup'])
    expect(source).not.toMatch(/useSnakeSounds|AudioPool/)
  })
})
