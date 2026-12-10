import { render, screen, within } from '@testing-library/react-native'
import { readFileSync } from 'fs'
import { join } from 'path'

import { drawnSize } from '@/shared/match/boardFit'
import { MatchOverlays, type MatchOverlaysProps } from '@/shared/match/MatchOverlays'

// Each player's dashed area (the countdown's, the result cards with more than one person), the OUT banners and the
// corner readouts keep to the board's outline, where its colored edge is, not out to the window's edges where the
// window leaves room beside the board (Jay, 2026-12-10).

jest.mock('@tastic/shell', () => ({ ...jest.requireActual('@tastic/shell'), useBackBlock: () => jest.fn(), MatchChips: () => null, SettingsDialog: () => null }))
jest.mock('@/shared/match/OnboardingOverlay', () => {
  const { Text } = jest.requireActual('react-native')
  return { __esModule: true, default: () => <Text>countdown</Text> }
})
jest.mock('@/shared/SeatToasters', () => ({ SeatToasters: () => null }))
jest.mock('@/shared/match/RoundOverDialog', () => {
  const { Text } = jest.requireActual('react-native')
  return { __esModule: true, default: () => <Text>round card</Text> }
})

const flat = (style: unknown) => Object.assign({}, ...[style].flat(Infinity).filter(Boolean))

const props: MatchOverlaysProps = {
  phase: 'onboarding',
  orientationMode: 'faceToFace',
  p1OnRight: true,
  boardWidth: 470,
  boardHeight: 1000,
  settingsOpen: false,
  onSettingsDismiss: jest.fn(),
  onSettingsOpen: jest.fn(),
  confirmVisible: false,
  cancelBack: jest.fn(),
  guideCovering: false,
  seats: [1, 2],
  cpuSeats: [],
  humanPlayers: [1, 2],
  colors: { 1: '#0000FF', 2: '#FF0000' },
  profileNames: {},
  roundHistory: [],
  onOnboardingComplete: jest.fn(),
  showResultDialog: true,
  matchOver: false,
  controlsVisible: true,
  outcome: null,
  gameMode: 'twoPlayer',
  rematchReady: {},
  onRequestRematch: jest.fn(),
  onQuit: jest.fn(),
  onExit: jest.fn(),
  onBackPress: jest.fn(),
  backgroundPaused: false,
  onResume: jest.fn(),
  onConfirmQuit: jest.fn()
}
const frame = () => screen.getByTestId('board-frame')
const OUTCOME = { type: 'win', winner: 1 } as const

describe("the match's overlays", () => {
  it('count down in a frame the size of the board as drawn', async () => {
    await render(<MatchOverlays {...props} />)
    expect(flat(frame().props.style)).toMatchObject({ width: 470, height: 1000 })
    expect(within(frame()).getByText('countdown')).toBeTruthy()
  })

  it("put the OUT banners there, and more than one person's result cards", async () => {
    const view = await render(<MatchOverlays {...props} phase='playing' seats={[1, 2, 3]} humanPlayers={[1, 2, 3]} gameMode='party' colors={{ 1: '#0000FF', 2: '#FF0000', 3: '#00FF00' }} out={{ 3: 3 }} />)
    expect(within(frame()).getByTestId('out-3')).toBeTruthy()
    await view.rerender(<MatchOverlays {...props} phase='roundOver' outcome={OUTCOME} />)
    expect(within(frame()).getByText('round card')).toBeTruthy()
  })

  it("leave one person's result card, a plain card, centered on the screen", async () => {
    await render(<MatchOverlays {...props} phase='roundOver' outcome={OUTCOME} cpuSeats={[2]} humanPlayers={[1]} gameMode='vsCpu' />)
    expect(screen.getByText('round card')).toBeTruthy()
    expect(within(frame()).queryByText('round card')).toBeNull()
  })
})

describe('drawnSize', () => {
  it("is the board's size times its scale, kept in shape in a room of another", () => {
    const fit = { size: { width: 400, height: 800 }, room: { width: 1200, height: 400 }, grid: { cols: 50, rows: 100 }, cellPx: 8, fills: false }
    expect(drawnSize(fit)).toEqual({ width: 200, height: 400 })
  })
})

const source = (path: string) => readFileSync(join(__dirname, '..', '..', path), 'utf8')

it('is handed the board as drawn by every play screen on the shared match', () => {
  for (const game of ['trap', 'turf', 'tag']) {
    const screenSource = source(`games/${game}/PlayScreen.tsx`)
    expect(screenSource).toContain('const drawn = drawnSize(fit)')
    expect(screenSource).toContain('boardWidth={drawn.width} boardHeight={drawn.height}')
  }
})

it("holds Snake's countdown, OUT banners and seat cards the same way", () => {
  const snake = source('games/snake/PlayScreen.tsx')
  const framed = snake.match(/<BoardFrame width=\{drawn\.width\} height=\{drawn\.height\}[^]*?<\/BoardFrame>/)?.[0] ?? ''
  expect(framed).toContain('<OnboardingOverlay')
  expect(framed).toContain('<OutBanners')
  expect(framed).toContain("{shared && phase === 'gameOver' && showGameOverDialog && gameOverDialog}")
})
