import { fireEvent, render, screen, within } from '@testing-library/react-native'

import { GameOverDialog, type GameOverSeatResult, type PartySeatResult } from '@/games/snake/components/GameOverDialog'

jest.mock('@rific/auto-paper', () => {
  const { View: MockView } = require('react-native')
  return {
    // @tastic/hud's OverlayCard draws on auto-paper's BlurView and reads the Blur setting with useBlur.
    BlurView: ({ children, style }: { children?: React.ReactNode; style?: unknown }) => <MockView style={style}>{children}</MockView>,
    getContrastColor: () => '#123456',
    useAutoPaperTheme: () => ({ dark: false, colors: { primary: '#00AA00', secondary: '#AAAA00', onPrimary: '#FFFFFF', onSecondary: '#000000' } }),
    useBlur: () => false
  }
})

jest.mock('@rific/feedback-press', () => {
  const { Pressable, Text: MockText } = require('react-native')
  return {
    Button: ({ children, disabled, onPress }: { children: string; disabled?: boolean; onPress: () => void }) => (
      <Pressable disabled={disabled} onPress={onPress}>
        <MockText>{children}</MockText>
      </Pressable>
    )
  }
})

jest.mock('@tastic/core', () => ({
  ...jest.requireActual('@tastic/core'),
  useOrientationState: () => ({ orientationMode: 'faceToFace', p1OnRight: false, upsideDown: false })
}))

// The nearest view laying its children out in a row: hud's action row, for a card's buttons.
const rowOf = (el: { parent: unknown }) => {
  let node = el.parent as { parent: unknown; props?: { style?: unknown } } | null
  while (node && Object.assign({}, ...[node.props?.style].flat(Infinity).filter(Boolean)).flexDirection !== 'row') node = node.parent as typeof node
  return node
}

const SEATS: Record<1 | 2, GameOverSeatResult> = {
  1: { outcome: 'win', score: 14, opponentScore: 6, highScore: 20, isNewHighScore: false, color: '#00AA00' },
  2: { outcome: 'loss', score: 6, opponentScore: 14, highScore: 9, isNewHighScore: true, color: '#AAAA00' }
}

// Regression coverage for F170: 2 Player used to show one card from seat 1's point of view, so the
// player in seat 2 read seat 1's YOU WIN!, seat 1's scores as YOU/OPPONENT, and seat 1's BEST.
describe('GameOverDialog 2 Player cards', () => {
  it('gives each seat its own result, scores and best', async () => {
    await render(<GameOverDialog score={0} highScore={0} isNewHighScore={false} onRetry={jest.fn()} onHome={jest.fn()} seatResults={SEATS} />)

    expect(screen.getByText('YOU WIN!')).toBeTruthy()
    expect(screen.getByText('YOU LOSE!')).toBeTruthy()
    // Seat 1's own best; seat 2 set a new one, so its card shows the badge instead.
    expect(screen.getByText('BEST 20')).toBeTruthy()
    expect(screen.queryByText('BEST 9')).toBeNull()
    expect(screen.getByText('New High Score!')).toBeTruthy()
    // Both cards show both scores, each from its own seat's side.
    expect(screen.getAllByText('14')).toHaveLength(2)
    expect(screen.getAllByText('6')).toHaveLength(2)
  })

  it('gives each seat its own Quit and Play Again, side by side, asking for its own seat', async () => {
    const onRetry = jest.fn()
    const onRequestRetry = jest.fn()
    const onHome = jest.fn()
    await render(<GameOverDialog score={0} highScore={0} isNewHighScore={false} onRetry={onRetry} onHome={onHome} seatResults={SEATS} retryReady={{}} onRequestRetry={onRequestRetry} />)

    const retries = screen.getAllByText('Play Again')
    // Each card's two buttons share hud's action row, Quit on the left.
    for (const seat of [0, 1]) {
      const row = rowOf(screen.getAllByText('Quit')[seat])
      expect(row).not.toBeNull()
      expect(rowOf(retries[seat])).toBe(row)
    }
    expect(retries).toHaveLength(2)
    expect(screen.getAllByText('Quit')).toHaveLength(2)
    await fireEvent.press(retries[1])
    expect(onRequestRetry.mock.calls).toEqual([[2]])
    expect(onRetry).not.toHaveBeenCalled()
    await fireEvent.press(screen.getAllByText('Quit')[0])
    expect(onHome).toHaveBeenCalledTimes(1)
  })

  it('shows Waiting… on the card of a player who has asked, until the other does', async () => {
    const onRequestRetry = jest.fn()
    await render(<GameOverDialog score={0} highScore={0} isNewHighScore={false} onRetry={jest.fn()} onHome={jest.fn()} seatResults={SEATS} retryReady={{ 1: true }} onRequestRetry={onRequestRetry} />)
    await fireEvent.press(screen.getByText('Waiting…'))
    expect(onRequestRetry).not.toHaveBeenCalled()
    await fireEvent.press(screen.getByText('Play Again'))
    expect(onRequestRetry.mock.calls).toEqual([[2]])
  })

  it("puts each card in its seat's toast spot, turned the same way", async () => {
    // Side by side, both upright, where the split without spots (faceToFace in this file's mock) would
    // put seat 1 at the bottom and turn seat 2 across the table.
    const spots = { 1: { rotation: 0, zone: 'left' }, 2: { rotation: 0, zone: 'right' } } as const
    await render(<GameOverDialog score={0} highScore={0} isNewHighScore={false} onRetry={jest.fn()} onHome={jest.fn()} seatResults={SEATS} seatSpots={spots} />)
    const flat = (style: unknown) => Object.assign({}, ...[style].flat(Infinity).filter(Boolean))
    const zones = [screen.getByTestId('seat-result-1'), screen.getByTestId('seat-result-2')]
    expect(zones.map((zone) => flat(zone.props.style).left)).toEqual([0, '50%'])
    const cardRotations = zones.map((zone) => flat((zone.children[0] as unknown as { props: { style: unknown } }).props.style).transform?.[0]?.rotate)
    expect(cardRotations).toEqual([undefined, undefined])
  })

  it('shows DRAW on both cards for a draw', async () => {
    const draw: Record<1 | 2, GameOverSeatResult> = { 1: { ...SEATS[1], outcome: 'draw' }, 2: { ...SEATS[2], outcome: 'draw' } }
    await render(<GameOverDialog score={0} highScore={0} isNewHighScore={false} onRetry={jest.fn()} onHome={jest.fn()} seatResults={draw} />)
    expect(screen.getAllByText('DRAW')).toHaveLength(2)
  })

  it('keeps the single card without seatResults (Solo, Vs CPU)', async () => {
    await render(<GameOverDialog score={8} highScore={12} isNewHighScore={false} onRetry={jest.fn()} onHome={jest.fn()} outcome='loss' opponentScore={10} />)
    expect(screen.getByText('YOU LOSE!')).toBeTruthy()
    expect(screen.getAllByText('Play Again')).toHaveLength(1)
    // Side by side on hud's action row, Quit on the left, as on the 2 Player cards.
    const row = rowOf(screen.getByText('Quit'))
    expect(row).not.toBeNull()
    expect(rowOf(screen.getByText('Play Again'))).toBe(row)
    expect(screen.getByText('BEST 12')).toBeTruthy()
  })
})

describe('GameOverDialog party cards', () => {
  const COLORS = ['#2196f3', '#f44336', '#4caf50', '#fdd835']
  const results = (places: number[], shared = false) => Object.fromEntries(places.map((place, i) => [i + 1, { place, shared, score: 10 + i, color: COLORS[i] }])) as Record<1 | 2 | 3 | 4, PartySeatResult>
  const SPOTS = { 1: { rotation: 0, zone: 'bottomLeft' }, 2: { rotation: 180, zone: 'topRight' }, 3: { rotation: 0, zone: 'bottomRight' }, 4: { rotation: 180, zone: 'topLeft' } } as const
  const card = (seat: number) => within(screen.getByTestId(`seat-result-${seat}`))
  const flat = (style: unknown) => Object.assign({}, ...[style].flat(Infinity).filter(Boolean))

  async function renderParty(props: Partial<React.ComponentProps<typeof GameOverDialog>> = {}) {
    const onRequestRetry = jest.fn()
    const onRetry = jest.fn()
    const onHome = jest.fn()
    await render(<GameOverDialog score={0} highScore={0} isNewHighScore={false} onRetry={onRetry} onHome={onHome} partyResults={results([3, 1, 2, 4])} retryReady={{}} onRequestRetry={onRequestRetry} seatSpots={SPOTS} {...props} />)
    return { onRequestRetry, onRetry, onHome }
  }

  it('tell each seat the place it came and its own score, and nothing of its stats', async () => {
    await renderParty()
    expect(card(1).getByText('3RD')).toBeTruthy()
    expect(card(2).getByText('YOU WIN!')).toBeTruthy()
    expect(card(3).getByText('2ND')).toBeTruthy()
    expect(card(4).getByText('4TH')).toBeTruthy()
    for (const seat of [1, 2, 3, 4]) expect(card(seat).getByText(String(9 + seat))).toBeTruthy()
    expect(screen.queryByText(/BEST|High Score|YOU LOSE/)).toBeNull()
  })

  it('say DRAW to the seats that shared first, and the rest their place', async () => {
    await renderParty({ partyResults: results([1, 4, 1, 3], true) })
    expect(card(1).getByText('DRAW')).toBeTruthy()
    expect(card(3).getByText('DRAW')).toBeTruthy()
    expect(card(2).getByText('4TH')).toBeTruthy()
    expect(card(4).getByText('3RD')).toBeTruthy()
    expect(screen.queryByText('YOU WIN!')).toBeNull()
  })

  it("sit in their seat's quarter, the far ones turned", async () => {
    await renderParty()
    const zone = (seat: number) => flat(screen.getByTestId(`seat-result-${seat}`).props.style)
    expect([1, 2, 3, 4].map((seat) => [zone(seat).left, zone(seat).top])).toEqual([
      [0, '50%'],
      ['50%', 0],
      ['50%', '50%'],
      [0, 0]
    ])
    const turns = [1, 2, 3, 4].map((seat) => flat((screen.getByTestId(`seat-result-${seat}`).children[0] as unknown as { props: { style: unknown } }).props.style).transform?.[0]?.rotate)
    expect(turns).toEqual([undefined, '180deg', undefined, '180deg'])
  })

  it('ask for the next game one seat at a time, showing who is waiting', async () => {
    const { onRequestRetry, onRetry, onHome } = await renderParty({ retryReady: { 2: true } })
    expect(card(2).getByText('Waiting…')).toBeTruthy()
    expect(screen.getAllByText('Play Again')).toHaveLength(3)
    await fireEvent.press(card(3).getByText('Play Again'))
    expect(onRequestRetry.mock.calls).toEqual([[3]])
    await fireEvent.press(card(2).getByText('Waiting…'))
    expect(onRequestRetry).toHaveBeenCalledTimes(1)
    expect(onRetry).not.toHaveBeenCalled()
    await fireEvent.press(card(4).getByText('Quit'))
    expect(onHome).toHaveBeenCalledTimes(1)
  })

  it('are three for three', async () => {
    await renderParty({ partyResults: results([1, 2, 3]), seatSpots: { ...SPOTS, 2: { rotation: 180, zone: 'top' } } })
    expect(screen.queryByTestId('seat-result-4')).toBeNull()
    expect(flat(screen.getByTestId('seat-result-2').props.style)).toMatchObject({ left: 0, right: 0, top: 0, bottom: '50%' })
  })

  it("are only the people's, a half each for two whoever else was in the round", async () => {
    const { 1: first, 2: second } = results([2, 4, 3, 1])
    const halves = { 1: { rotation: 0, zone: 'bottom' }, 2: { rotation: 180, zone: 'top' } } as const
    await renderParty({ partyResults: { 1: first, 2: second }, seatSpots: halves })
    expect(screen.queryByTestId('seat-result-3')).toBeNull()
    expect(screen.queryByTestId('seat-result-4')).toBeNull()
    expect(flat(screen.getByTestId('seat-result-1').props.style)).toMatchObject({ left: 0, right: 0, top: '50%' })
    expect(flat(screen.getByTestId('seat-result-2').props.style)).toMatchObject({ left: 0, right: 0, bottom: '50%' })
    expect(screen.getAllByText('Play Again')).toHaveLength(2)
    expect(screen.queryByText(/CPU/)).toBeNull()
  })

  it('are one upright card for one person among CPUs, whose Play Again is the only one there is to wait for', async () => {
    const { onRequestRetry, onRetry, onHome } = await renderParty({ partyResults: { 1: results([3, 1, 2, 4])[1] } as React.ComponentProps<typeof GameOverDialog>['partyResults'], seatSpots: { 1: SPOTS[1] } as React.ComponentProps<typeof GameOverDialog>['seatSpots'] })
    expect(screen.queryByTestId('seat-result-1')).toBeNull()
    expect(screen.getByText('3RD')).toBeTruthy()
    expect(screen.getByText('SCORE')).toBeTruthy()
    expect(screen.getByText('10')).toBeTruthy()
    expect(screen.queryByText(/BEST|High Score|OPPONENT|CPU/)).toBeNull()
    await fireEvent.press(screen.getByText('Play Again'))
    expect(onRequestRetry.mock.calls).toEqual([[1]])
    expect(onRetry).not.toHaveBeenCalled()
    await fireEvent.press(screen.getByText('Quit'))
    expect(onHome).toHaveBeenCalledTimes(1)
  })
})
