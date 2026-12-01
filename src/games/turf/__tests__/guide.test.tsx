import type { ShellState } from '@tastic/shell'

import type { Player } from '@/shared/match/types'

import { getGuideSteps } from '../guide'
import { turf } from '../index'

const KEYS = { 1: 'wasd', 2: 'arrows', 3: 'ijkl', 4: 'numpad' } as const
const body = (card: number, input: Partial<Parameters<typeof getGuideSteps>[0]>) => getGuideSteps({ touch: true, keys: KEYS, crash: 'out', ...input })[card].body
const party = (players: 3 | 4) => ({ seats: ([1, 2, 3, 4] as const).slice(0, players), cpuSeats: [] })
const cards = (mode: 'vsCpu' | 'twoPlayer' | 'party', partySeats?: readonly Player[], touch = true) => turf.guide.getSteps({ control1: 'wasd', control2: 'arrows', control3: 'ijkl', control4: 'numpad', crash: 'out' }, { touch, mode, partySeats })

describe("Turf's How to Play in a party", () => {
  it('says a cut puts a rider out, where it ends the round for two', () => {
    expect(body(2, { party: party(4) })).toBe("Hit their trail before they get home and they're out. Most ground at the buzzer wins.")
    expect(body(2, {})).toBe('Hit their trail before they get home and they crash. Most ground at the buzzer wins.')
    for (const round of [undefined, party(3), party(4)]) expect(body(2, { crash: 'home', party: round })).toBe('Hit their trail before they get home and they lose it. Most ground at the buzzer wins.')
    for (const round of [undefined, party(3), party(4)]) expect(body(2, { party: round }).length).toBeLessThanOrEqual(90)
  })

  it('ends on how many are playing, in a party round only', () => {
    expect(cards('party', [1, 2, 3]).at(-1)!.title).toBe('Three Players, One Tablet')
    expect(cards('party', [1, 2, 3, 4]).at(-1)!.title).toBe('Four Players, One Tablet')
    expect(cards('vsCpu').at(-1)!.title).toBe('Two Players, One Phone')
    expect(cards('twoPlayer').at(-1)!.title).toBe('Two Players, One Phone')
  })

  it('names everyone’s keys at a computer', () => {
    expect(cards('party', [1, 2, 3, 4], false).at(-1)!.body).toBe('WASD, the arrow keys, IJKL and the numpad, in player order.')
  })

  it("reads every seat's controls from the store", () => {
    const state = { profileSelection: { 1: null, 2: null, 3: null, 4: null }, opponent: { seatTwo: 'person' }, party: { players: 4, cpusAlone: 1, cpusTogether: 0 } } as unknown as ShellState
    expect(turf.guide.selectInput(state)).toEqual({ control1: 'wasd', control2: 'arrows', control3: 'ijkl', control4: 'numpad', crash: 'out' })
  })
})
