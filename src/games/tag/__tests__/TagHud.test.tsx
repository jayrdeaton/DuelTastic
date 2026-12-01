import { render, screen } from '@testing-library/react-native'

import { TagCorner, type TagCornerProps, TagHud, type TagHudProps } from '../TagHud'

const COLORS = { 1: '#2196f3', 2: '#f44336', 3: '#4caf50', 4: '#fdd835' }
const NO_INSETS = { top: 0, right: 0, bottom: 0, left: 0 }

// A party round's badge for one player, in their corner (PartyCorner).
describe('TagCorner', () => {
  const corner: TagCornerProps = { seat: 3, seatCount: 4, humanPlayers: [1, 2, 3, 4], color: COLORS[3], isIt: false, itSeconds: null, secondsLeft: 30, held: null, powerupsOn: false, insets: NO_INSETS }

  it('says whether the player is It or running, and the clock', async () => {
    const view = await render(<TagCorner {...corner} />)
    expect(screen.getByTestId('corner-3')).toBeTruthy()
    expect(screen.getByText('RUN')).toBeTruthy()
    expect(screen.getByText('0:30')).toBeTruthy()
    await view.rerender(<TagCorner {...corner} isIt secondsLeft={9} />)
    expect(screen.getByText('IT')).toBeTruthy()
    expect(screen.queryByText('RUN')).toBeNull()
    expect(screen.getByText('0:09')).toBeTruthy()
  })

  it("has the player's own time as It on Least Time It only", async () => {
    const view = await render(<TagCorner {...corner} />)
    expect(screen.queryByText(/^\d+s$/)).toBeNull()
    await view.rerender(<TagCorner {...corner} itSeconds={12} />)
    expect(screen.getByText('12s')).toBeTruthy()
  })
})

// A round for two keeps its badges: one at each player's edge, with both players' times as It.
describe('TagHud', () => {
  const hud: TagHudProps = { insets: NO_INSETS, it: 2, itSeconds1: 4, itSeconds2: 11, rule: 'leastIt', secondsLeft: 65, colors: COLORS, humanPlayers: [1, 2], held1: null, held2: null, powerupsOn: false }

  it('gives each player theirs', async () => {
    await render(<TagHud {...hud} />)
    expect(screen.getAllByText('IT')).toHaveLength(1)
    expect(screen.getAllByText('RUN')).toHaveLength(1)
    expect(screen.getAllByText('1:05')).toHaveLength(2)
    expect(screen.getAllByText('4s')).toHaveLength(2)
    expect(screen.getAllByText('11s')).toHaveLength(2)
  })

  it('gives only player 1 one against the CPU', async () => {
    await render(<TagHud {...hud} humanPlayers={[1]} />)
    expect(screen.getAllByText('1:05')).toHaveLength(1)
  })
})
