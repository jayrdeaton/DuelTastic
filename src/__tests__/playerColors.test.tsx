import { defaultThemeSettings, getContrastRatio, Provider, type ThemeSettings, useAutoPaperTheme } from '@rific/auto-paper'
import { type DialogAccent, useDialogAccent } from '@rific/dialogs'
import { render, screen } from '@testing-library/react-native'
import { type ReactNode, useEffect } from 'react'
import { StyleSheet } from 'react-native'

import { GameOverDialog } from '@/games/snake/components/GameOverDialog'
import { pack } from '@/pack'
import { PackProviders } from '@/providers'
import MatchOverDialog from '@/shared/match/MatchOverDialog'
import RoundOverDialog from '@/shared/match/RoundOverDialog'
import { colorName, type ColorShades, useColorShades, usePickedColors, useRoundColors } from '@/shared/playerColors'

const YELLOW = '#fdd835'
const INDIGO = '#3f51b5'
const GREEN = '#4caf50'
const COLORS = { 1: YELLOW, 2: INDIGO, 3: GREEN, 4: '#ffeb3b' }

jest.mock('@/shared/partyStats', () => ({ PartyStatsProvider: ({ children }: { children: ReactNode }) => children, partyStatsReducers: () => ({}) }))
jest.mock('@tastic/shell', () => ({ ...jest.requireActual('@tastic/shell'), usePartySeatColors: () => ({ colors: { 1: '#111111', 2: '#222222', 3: '#4caf50', 4: '#ffeb3b' } }) }))

interface Seen {
  accent: DialogAccent
  picked: ReturnType<typeof usePickedColors>
  primary: string
  round: ReturnType<typeof useRoundColors>
  shades: ColorShades
  surface: string
}
let seen: Seen
function Probe() {
  const { colors } = useAutoPaperTheme()
  const now = { accent: useDialogAccent(), picked: usePickedColors(), primary: colors.primary, round: useRoundColors([1, 2, 3, 4], []), shades: useColorShades(), surface: colors.surface }
  useEffect(() => {
    seen = now
  })
  return null
}

const drawn = async (appearance: ThemeSettings['appearance'], children: ReactNode = <Probe />) => {
  await render(
    <Provider initialValue={{ ...defaultThemeSettings, ...pack.seatTheme!({ 1: YELLOW, 2: INDIGO }, appearance === 'dark'), appearance }} paletteTone={pack.paletteTone}>
      <PackProviders>{children}</PackProviders>
    </Provider>
  )
  return seen
}

const colorOf = (text: string) => StyleSheet.flatten(screen.getByText(text).props.style).color as string
const reads = (color: string) => expect(getContrastRatio(color, '#ffffff')).toBeGreaterThanOrEqual(4.5)

describe("the players' colors", () => {
  it.each(['light', 'dark'] as const)('in %s mode fill what is theirs exactly as picked, and read as text, for all four seats', async (appearance) => {
    const { accent, round, shades, surface } = await drawn(appearance)
    expect(round).toEqual(COLORS)
    expect(accent.fill).toBe(YELLOW)
    for (const color of Object.values(COLORS)) {
      expect(getContrastRatio(shades.text(color), surface)).toBeGreaterThanOrEqual(4.5)
      expect(getContrastRatio(shades.onFill(color), color)).toBeGreaterThanOrEqual(2.5)
    }
    expect(getContrastRatio(shades.onFill(YELLOW), YELLOW)).toBeGreaterThanOrEqual(4.5)
  })

  it("use the theme's own shade for text, and leave a color that reads as it is", async () => {
    const light = await drawn('light')
    expect(light.shades.text(YELLOW)).toBe(light.primary)
    expect(light.shades.text(YELLOW)).not.toBe(YELLOW)
    expect(light.shades.text(INDIGO)).toBe(INDIGO)
    expect(light.shades.header(INDIGO)).toEqual({ color: INDIGO })
    expect(light.shades.header(YELLOW)).toEqual({ color: light.primary, iconColor: YELLOW, iconLine: light.primary })
  })
})

describe("a yellow winner's card, in light mode", () => {
  const actions = { onRequestRematch: jest.fn(), onQuit: jest.fn() }

  it.each([1, 4] as const)('has a title that reads after a round, for seat %i', async (winner) => {
    await drawn('light', <RoundOverDialog orientationMode='faceToFace' p1OnRight humanPlayers={[1, 2, 3, 4]} gameMode='party' outcome={{ type: 'win', winner, places: { 1: winner === 1 ? 1 : 2, 2: 3, 3: 4, 4: winner === 4 ? 1 : 2 } }} colors={COLORS} rematchReady={{}} {...actions} />)
    reads(colorOf('YOU WIN!'))
  })

  it('has a title and scores that read after a match', async () => {
    await drawn('light', <MatchOverDialog roundHistory={[{ type: 'win', winner: 1 }]} seats={[1, 2]} cpuSeats={[]} colors={COLORS} gameMode='twoPlayer' onExit={jest.fn()} />)
    for (const text of ['P1 WINS THE MATCH!', 'P1', 'P2', '1', '0']) reads(colorOf(text))
  })

  it("has a title that reads in Snake, and so does player 2's high score", async () => {
    const card = { score: 4, highScore: 4, isNewHighScore: true, onRetry: jest.fn(), onHome: jest.fn() }
    await drawn('light', <GameOverDialog {...card} outcome='win' opponentScore={2} />)
    reads(colorOf('YOU WIN!'))
    reads(colorOf('New High Score!'))
  })
})

// Stats listed "#2196F3" until 2026-12-31's round.
it("names a color as the picker does, with its code for one that isn't there", () => {
  expect([colorName('#2196f3'), colorName('#FDD835'), colorName('#123abc')]).toEqual(['Blue', 'Yellow', '#123ABC'])
})

// Without a seatTheme the shell reads the seats' colors back from the theme, and would save the darker shade as the player's pick.
it("keeps the seats' colors apart from the theme's shades of them", () => {
  expect(pack.paletteTone).toBeDefined()
  expect(pack.seatTheme!({ 1: YELLOW, 2: INDIGO }, false).color).toMatchObject({ primary: YELLOW, secondary: INDIGO })
})
