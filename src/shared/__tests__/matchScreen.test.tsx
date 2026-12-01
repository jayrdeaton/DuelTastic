import { act, fireEvent, render, screen } from '@testing-library/react-native'
import { useEffect, useState } from 'react'
import { StyleSheet, Text } from 'react-native'

import { type MatchRoundProps, MatchScreen } from '../match/MatchScreen'

// The board area is measured while the screen is still opening: the status bar hides with it, which gives an
// iPad about 20pt more. A board built on the first size kept it in the middle of the new area, its walls
// short of the players' zones.

let mockRound: { mode: string; seats?: readonly number[] } = { mode: 'twoPlayer' }
let mockRoom = false
const mockColors = { primary: '#2196f3', secondary: '#f44336', tertiary: '#5cf32c', onSurface: '#ffffff' }
jest.mock('@rific/auto-paper', () => ({ ...jest.requireActual('@rific/auto-paper'), useAutoPaperTheme: () => ({ dark: true, colors: mockColors }) }))
jest.mock('@tastic/shell', () => ({
  useActiveRound: (_game: string, settings: object) => ({ ...mockRound, settings }),
  useAtComputer: () => false,
  usePartySeatColors: () => ({ colors: { 1: '#2196f3', 2: '#f44336' } }),
  useProfiles: () => ({ profiles: [], lastSelected: {} }),
  useRoomForParty: () => mockRoom
}))
jest.mock('react-native-safe-area-context', () => ({ ...jest.requireActual('react-native-safe-area-context'), useSafeAreaInsets: () => ({ top: 9, right: 0, bottom: 20, left: 0 }) }))
jest.mock('../partyStats', () => ({ useFinishPartyRound: () => jest.fn() }))
jest.mock('../useUnlockToasts', () => ({ SEAT_TOAST_STACKS: {}, useUnlockToasts: () => jest.fn() }))

let mounts = 0
let begin: () => void
let handed: Pick<MatchRoundProps<object>, 'fills' | 'safeAreaInsetsPx' | 'liveHeight'>
function Round({ width, height, fills, safeAreaInsetsPx, liveHeight, onBegin }: MatchRoundProps<{ cpuDifficulty: 'normal' }>) {
  // Each mount is a round of its own, started on that size.
  const [round] = useState(() => ++mounts)
  useEffect(() => {
    begin = onBegin
  }, [onBegin])
  useEffect(() => {
    handed = { fills, safeAreaInsetsPx, liveHeight }
  })
  return <Text testID='round'>{`${round}: ${width}x${height}`}</Text>
}
const shown = () => screen.getByTestId('round').props.children

const layout = (width: number, height: number) => act(async () => fireEvent(screen.getByTestId('board-area'), 'layout', { nativeEvent: { layout: { x: 0, y: 0, width, height } } }))

it('starts the round over on the size the screen settles at, and keeps the one play begins on', async () => {
  await render(<MatchScreen gameId='trap' defaults={{ cpuDifficulty: 'normal' }} Round={Round} recordRoundOutcome={() => ({ device: [], profiles: {} })} />)
  expect(screen.queryByTestId('round')).toBeNull()

  await layout(1376, 988)
  expect(shown()).toBe('1: 1376x988')
  await layout(1376, 988)
  expect(shown()).toBe('1: 1376x988')

  await layout(1376, 1012)
  expect(shown()).toBe('2: 1376x1012')

  // A window resized later on scales the board it has.
  await act(async () => begin())
  await layout(1000, 700)
  expect(shown()).toBe('2: 1376x1012')
})

// A party on a tablet goes by a Full Screen of its own, on unless the player turns it off; every other round by the
// game's, off unless they turn it on (Jay, 2026-12-01).
describe('Full Screen', () => {
  const PARTY = { mode: 'party', seats: [1, 2, 3, 4] }
  const OFF = { extendIntoSafeArea: false, partyFullScreen: false }
  async function boardArea(round: typeof mockRound, room: boolean, settings: typeof OFF) {
    mockRound = round
    mockRoom = room
    await render(<MatchScreen gameId='trap' defaults={{ cpuDifficulty: 'normal', ...settings }} Round={Round} recordRoundOutcome={() => ({ device: [], profiles: {} })} />)
    await layout(1376, 1032)
    return StyleSheet.flatten(screen.getByTestId('board-area').props.style)
  }

  it("takes a tablet's party to every edge, its boxes kept clear of what the screen's edges cover", async () => {
    expect(await boardArea(PARTY, true, { ...OFF, partyFullScreen: true })).toMatchObject({ top: 0, bottom: 0, left: 0, right: 0 })
    expect(handed).toMatchObject({ fills: true, safeAreaInsetsPx: { top: 9, bottom: 20 } })
  })

  it("keeps a tablet's party in the safe area with its own off, whatever the game's is", async () => {
    expect(await boardArea(PARTY, true, { ...OFF, extendIntoSafeArea: true })).toMatchObject({ top: 9, bottom: 20 })
    expect(handed).toMatchObject({ fills: false, safeAreaInsetsPx: { top: 0, bottom: 0 } })
  })

  it.each([
    ["a phone's party", PARTY, false],
    ['a round for two on a tablet', { mode: 'twoPlayer' }, true],
    ['one against the CPU on a tablet', { mode: 'vsCpu' }, true]
  ])("is the game's own in %s, whatever a tablet's party is", async (_, round, room) => {
    expect(await boardArea(round, room, { ...OFF, partyFullScreen: true })).toMatchObject({ top: 9, bottom: 20 })
    expect(handed).toMatchObject({ fills: false })
    await screen.unmount()
    expect(await boardArea(round, room, { ...OFF, extendIntoSafeArea: true })).toMatchObject({ top: 0, bottom: 0 })
    // Under the safe area, its cells as they are: only a party's are stretched to the very edge.
    expect(handed).toMatchObject({ fills: false, safeAreaInsetsPx: { top: 9, bottom: 20 } })
  })
})
