import type { GameLoadout, LoadoutOptionsProps, RoundMode } from '@tastic/shell'
import { act, renderHook } from '@testing-library/react-native'
import { isValidElement, type ReactElement, type ReactNode } from 'react'
import { Provider } from 'react-redux'

import { pack, store } from '@/pack'

// Full Screen in each game's board menu: a party on a tablet or at a computer has one of its own (useBigScreenParty),
// on until the player turns it off, and every other round the game's, off until they turn it on.

let mockRoom = false
jest.mock('@tastic/shell', () => ({ ...jest.requireActual('@tastic/shell'), useRoomForParty: () => mockRoom }))

const HOST = { openId: null, toggle: jest.fn(), close: jest.fn() } as unknown as LoadoutOptionsProps['host']
const LOOK = { host: HOST, accentColor: '#fff', mutedColor: '#888', onAccentColor: '#000', dark: true, titleShown: true, compact: true } as LoadoutOptionsProps

type Section = { id: string; options: readonly { value: string }[]; value: unknown; onChange: (value: never) => void }

// Every dial's sections in a game's options row.
function sections(loadout: GameLoadout): Section[] {
  const row = loadout.options(LOOK) as ReactElement<{ children: ReactNode[] }>
  return row.props.children.flatMap((child) => (isValidElement(child) ? (child as ReactElement<{ sections: Section[] }>).props.sections : []))
}

async function loadoutFor(useLoadout: (mode: RoundMode, seats: readonly (1 | 2 | 3 | 4)[]) => GameLoadout, mode: RoundMode, room: boolean) {
  mockRoom = room
  const { result } = await renderHook(() => useLoadout(mode, mode === 'party' ? [1, 2, 3, 4] : [1, 2]), { wrapper: ({ children }) => <Provider store={store}>{children}</Provider> })
  return result
}

describe.each(pack.games.map((game) => [game.id, game.useLoadout!] as const))('%s', (id, useLoadout) => {
  const ownKey = id === 'snake' ? 'fullScreen' : 'extendIntoSafeArea'
  const saved = (loadout: GameLoadout) => {
    const settings = loadout.roundSettings as Record<string, unknown>
    return { own: settings[ownKey], party: settings.partyFullScreen }
  }
  const toggles = (loadout: GameLoadout) => sections(loadout).find(({ options }) => options.some(({ value }) => value === 'fullScreen'))!

  it('is offered in every round, on only in a party on a big screen', async () => {
    const rounds = [
      ['twoPlayer', true],
      ['vsCpu', true],
      ['party', false]
    ] as const
    for (const [mode, room] of rounds) expect(toggles((await loadoutFor(useLoadout, mode, room)).current).value).toEqual([])
    expect(toggles((await loadoutFor(useLoadout, 'party', true)).current).value).toEqual(['fullScreen'])
  })

  it("is the party's alone there, and every other round's anywhere else", async () => {
    const party = await loadoutFor(useLoadout, 'party', true)
    expect(saved(party.current)).toEqual({ own: false, party: true })
    await act(async () => toggles(party.current).onChange([] as never))
    expect(saved(party.current)).toEqual({ own: false, party: false })

    const two = await loadoutFor(useLoadout, 'twoPlayer', true)
    await act(async () => toggles(two.current).onChange(['fullScreen'] as never))
    expect(saved(two.current)).toEqual({ own: true, party: false })
    expect(toggles((await loadoutFor(useLoadout, 'party', false)).current).value).toEqual(['fullScreen'])
    expect(toggles((await loadoutFor(useLoadout, 'party', true)).current).value).toEqual([])
  })

  it('goes back to its defaults with Reset, and stays put with Randomize', async () => {
    const two = await loadoutFor(useLoadout, 'twoPlayer', true)
    await act(async () => toggles(two.current).onChange(['fullScreen'] as never))
    const party = await loadoutFor(useLoadout, 'party', true)
    await act(async () => toggles(party.current).onChange([] as never))
    await act(async () => party.current.randomize())
    expect(saved(party.current)).toEqual({ own: true, party: false })

    await act(async () => party.current.reset())
    expect(saved(party.current)).toEqual({ own: false, party: true })
  })
})
