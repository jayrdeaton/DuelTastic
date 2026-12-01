import { render, screen, within } from '@testing-library/react-native'

import { TurfPartyBadge } from '../TurfHud'

const INSETS = { top: 0, right: 0, bottom: 0, left: 0 }
const badge = (props: Partial<Parameters<typeof TurfPartyBadge>[0]> = {}) => <TurfPartyBadge seat={4} seatCount={4} humanPlayers={[1, 2, 3, 4]} ground={250} totalCells={1000} place={2} secondsLeft={65} color='#fdd835' held={null} powerupsOn={false} insets={INSETS} {...props} />

describe("a party's badge", () => {
  it("shows the player's own share, their place and the clock, in their own corner", async () => {
    await render(badge())
    const corner = within(screen.getByTestId('corner-4'))
    for (const text of ['25%', '2ND', '1:05']) expect(corner.getByText(text)).toBeTruthy()
  })

  it('shows a rider that is out with nothing, at the place it took', async () => {
    await render(badge({ ground: 0, place: 4 }))
    for (const text of ['0%', '4TH']) expect(screen.getByText(text)).toBeTruthy()
  })
})
