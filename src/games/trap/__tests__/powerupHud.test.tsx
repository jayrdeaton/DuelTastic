import { render, screen } from '@testing-library/react-native'
import { StyleSheet } from 'react-native'

import { PartyPowerupHud, PowerupHud } from '@/games/trap/components/PowerupHud'
import type { Player } from '@/games/trap/types'

const mockAtComputer = jest.fn(() => false)
jest.mock('@tastic/shell', () => ({ ...jest.requireActual('@tastic/shell'), useAtComputer: () => mockAtComputer() }))

const INSETS = { top: 10, right: 20, bottom: 30, left: 40 }
const cornerOf = (seat: Player) => StyleSheet.flatten(screen.getByTestId(`corner-${seat}`).props.style)

// Each person's held powerup, in their own quarter of a party round's board and turned to face them.
describe("a party's held powerups", () => {
  it.each([3, 4])('sit in each seat’s own corner, with %i playing', async (seatCount) => {
    const seats = ([1, 2, 3, 4] as const).slice(0, seatCount)
    await render(
      <>
        {seats.map((seat) => (
          <PartyPowerupHud key={seat} seat={seat} seatCount={seatCount} humanPlayers={seats} held='shield' insets={INSETS} />
        ))}
      </>
    )
    const near = { bottom: 38 }
    const far = { top: 18, transform: [{ rotate: '180deg' }] }
    expect(cornerOf(1)).toMatchObject({ ...near, left: 48 })
    expect(cornerOf(3)).toMatchObject({ ...near, right: 28 })
    expect(cornerOf(2)).toMatchObject({ ...far, right: 28 })
    if (seatCount === 4) expect(cornerOf(4)).toMatchObject({ ...far, left: 48 })
    expect(cornerOf(1).transform).toBeUndefined()
    expect(cornerOf(3).transform).toBeUndefined()
  })

  it('are no part of a round for two, whose two badges have their own corners', async () => {
    await render(<PowerupHud held={{ 1: 'shield', 2: null }} orientationMode='faceToFace' p1OnRight insets={INSETS} />)
    for (const seat of [1, 2, 3, 4]) expect(screen.queryByTestId(`corner-${seat}`)).toBeNull()
  })
})
