import { act, render, renderHook, screen } from '@testing-library/react-native'
import { readFileSync } from 'fs'
import { join } from 'path'
import { AppState } from 'react-native'

import { MatchOverlays, type MatchOverlaysProps } from '@/shared/match/MatchOverlays'
import { useMatchControls } from '@/shared/match/useMatchFlow'
import { emitAppState } from '@/testUtils/appState'

// Every game's How to Play cards open over its board the first time a match starts (the shell's
// GameGuide.atStart), so the match holds until they're closed: its steps, its input and its countdown,
// which starts from 3 once they are. The shell opens the cards and is tested for that itself; what's here
// is the holding.

let mockCovering = true
jest.mock('@tastic/shell', () => ({ ...jest.requireActual('@tastic/shell'), useGuideCovering: () => mockCovering, useBackBlock: () => jest.fn(), MatchChips: () => null, SettingsDialog: () => null }))
jest.mock('@/shared/match/OnboardingOverlay', () => {
  const { Text } = jest.requireActual('react-native')
  return { __esModule: true, default: () => <Text>3</Text> }
})

beforeEach(() => {
  mockCovering = true
})

describe('a match under its How to Play cards', () => {
  it('is paused until they close', async () => {
    const { result, rerender } = await renderHook(() => useMatchControls([]))
    expect(result.current.paused).toBe(true)

    mockCovering = false
    await rerender({})
    expect(result.current.paused).toBe(false)
  })

  it("doesn't come back to the Paused dialog too, when the app was left under them", async () => {
    jest.mocked(AppState.addEventListener).mockClear()
    const { result } = await renderHook(() => useMatchControls([]))
    await act(async () => emitAppState('background'))
    await act(async () => emitAppState('active'))
    expect(result.current.backgroundPaused).toBe(false)
  })

  it('does come back to it once they have closed', async () => {
    mockCovering = false
    jest.mocked(AppState.addEventListener).mockClear()
    const { result } = await renderHook(() => useMatchControls([]))
    await act(async () => emitAppState('background'))
    await act(async () => emitAppState('active'))
    expect(result.current.backgroundPaused).toBe(true)
  })

  it('counts down only once they close', async () => {
    const props: MatchOverlaysProps = {
      phase: 'onboarding',
      orientationMode: 'faceToFace',
      p1OnRight: true,
      boardWidth: 390,
      boardHeight: 800,
      settingsOpen: false,
      onSettingsDismiss: jest.fn(),
      onSettingsOpen: jest.fn(),
      confirmVisible: false,
      cancelBack: jest.fn(),
      guideCovering: true,
      seats: [1, 2],
      cpuSeats: [2],
      humanPlayers: [1],
      colors: { 1: '#0000FF', 2: '#FF0000' },
      profileNames: {},
      roundHistory: [],
      onOnboardingComplete: jest.fn(),
      showResultDialog: false,
      matchOver: false,
      controlsVisible: true,
      outcome: null,
      gameMode: 'vsCpu',
      rematchReady: { 1: false, 2: false },
      onRequestRematch: jest.fn(),
      onQuit: jest.fn(),
      onExit: jest.fn(),
      onBackPress: jest.fn(),
      backgroundPaused: false,
      onResume: jest.fn(),
      onConfirmQuit: jest.fn()
    }
    const { rerender } = await render(<MatchOverlays {...props} />)
    expect(screen.queryByText('3')).toBeNull()

    await rerender(<MatchOverlays {...props} guideCovering={false} />)
    expect(screen.getByText('3')).toBeTruthy()
  })
})

// Snake has its own play screen rather than the shared match's: the same hold, scanned for.
it("holds Snake's game the same way", () => {
  const source = readFileSync(join(__dirname, '..', 'games', 'snake', 'PlayScreen.tsx'), 'utf8')
  expect(source).toContain('const guideCovering = useGuideCovering()')
  expect(source).toContain('const paused = settingsOpen || confirmVisible || backgroundPaused || guideCovering')
  expect(source).toContain("{phase === 'onboarding' && !paused &&")
})
