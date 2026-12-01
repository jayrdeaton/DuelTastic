import { SeatDevicesHint, SeatDiagram, SwipeHint } from '@tastic/hud/guide'
import { isValidElement, type ReactElement } from 'react'

import { trap } from '@/games/trap'
import { getGuideSteps } from '@/games/trap/constants/guideSteps'
import type { KeyScheme, Player, PlayerMap } from '@/games/trap/types'

const DEFAULT_KEYS: PlayerMap<KeyScheme> = { 1: 'wasd', 2: 'arrows' }

// Every KeyScheme, typed as a record so adding a scheme to the union fails typecheck here until it's
// listed, which keeps the exhaustive body-length check below exhaustive.
const SCHEME_SET: Record<KeyScheme, true> = { mouse: true, wasd: true, arrows: true, ijkl: true, numpad: true }
const SCHEMES = Object.keys(SCHEME_SET) as KeyScheme[]
const EVERY_PAIR: PlayerMap<KeyScheme>[] = SCHEMES.flatMap((p1) => SCHEMES.map((p2) => ({ 1: p1, 2: p2 })))

function textOf(touch: boolean, keys = DEFAULT_KEYS) {
  return getGuideSteps({ touch, keys })
    .map((step) => `${step.title} ${step.body}`)
    .join(' ')
}

describe('getGuideSteps', () => {
  it.each([
    ['touch', true],
    ['desktop', false]
  ])('gives the %s guide three complete, illustrated cards', (_name, touch) => {
    const steps = getGuideSteps({ touch, keys: DEFAULT_KEYS })

    expect(steps).toHaveLength(3)
    for (const step of steps) {
      expect(step.title.trim().length).toBeGreaterThan(0)
      // A card a casual player reads in a glance, not a wall of text.
      expect(step.body.length).toBeLessThanOrEqual(90)
      // The pager sizes every page to the tallest, so a card without art leaves a visible gap.
      expect(step.art).toBeDefined()
    }
  })

  it('states the rule the game never prints anywhere: walls and every trail, your own included, are lethal, and the last one riding wins', () => {
    for (const touch of [true, false]) {
      const [, rules] = getGuideSteps({ touch, keys: DEFAULT_KEYS })
      expect(rules.title).toBe('Last One Riding Wins')
      expect(rules.body).toMatch(/wall/i)
      expect(rules.body).toMatch(/even your own/i)
    }
  })

  it('teaches swiping on touch, and only says "your half" on the two-player card (it is not true solo)', () => {
    const [steer, , twoPlayer] = getGuideSteps({ touch: true, keys: DEFAULT_KEYS })

    expect(steer.body).toMatch(/swipe/i)
    expect(steer.body).not.toMatch(/half/i)
    expect(twoPlayer.body).toMatch(/your own half/i)
  })

  it('never tells a desktop player to swipe, and names the keys each seat actually uses', () => {
    expect(textOf(false)).not.toMatch(/swipe/i)
    expect(textOf(false)).toMatch(/Player 1 uses WASD, player 2 uses the arrow keys/)
    expect(textOf(false, { 1: 'ijkl', 2: 'wasd' })).toMatch(/Player 1 uses IJKL, player 2 uses WASD/)
    expect(textOf(false, { 1: 'numpad', 2: 'arrows' })).toMatch(/Player 1 uses the numpad, player 2 uses the arrow keys/)
    const [numpadSteer] = getGuideSteps({ touch: false, keys: { 1: 'numpad', 2: 'wasd' } })
    expect((numpadSteer.art as ReactElement<{ labels?: unknown }>).props.labels).toEqual({ up: '8', left: '4', down: '2', right: '6' })
  })

  it("uses the fleet's desktop two-player wording: One Keyboard when neither seat is on the mouse", () => {
    const [, , twoPlayer] = getGuideSteps({ touch: false, keys: DEFAULT_KEYS })

    expect(twoPlayer.title).toBe('Two Players, One Keyboard')
    expect(twoPlayer.body).toBe('Player 1 uses WASD, player 2 uses the arrow keys. Change them before a match.')
  })

  it("teaches a mouse seat to drag, with hud's mouse SwipeHint, and says One Computer", () => {
    const [steer, , twoPlayer] = getGuideSteps({ touch: false, keys: { 1: 'mouse', 2: 'wasd' } })

    expect(steer.body).toMatch(/^Drag the mouse/)
    expect((steer.art as ReactElement).type).toBe(SwipeHint)
    expect((steer.art as ReactElement<{ pointer?: string; direction?: string }>).props).toMatchObject({ pointer: 'mouse', direction: 'up' })
    expect(twoPlayer.title).toBe('Two Players, One Computer')
    expect(twoPlayer.body).toBe('Player 1 uses the mouse, player 2 uses WASD. Drag in your own half.')
    expect(getGuideSteps({ touch: false, keys: { 1: 'mouse', 2: 'mouse' } })[2].body).toBe('Both players use the mouse. Drag in your own half.')
  })

  it("draws the desktop two-player card with hud's shared SeatDevicesHint, each seat's own device", () => {
    const devices = (keys: PlayerMap<KeyScheme>) => (getGuideSteps({ touch: false, keys })[2].art as ReactElement<{ devices: readonly string[] }>).props.devices
    const [, , twoPlayer] = getGuideSteps({ touch: false, keys: DEFAULT_KEYS })

    expect(isValidElement(twoPlayer.art)).toBe(true)
    expect((twoPlayer.art as ReactElement).type).toBe(SeatDevicesHint)
    expect(devices(DEFAULT_KEYS)).toEqual(['keyboard', 'keyboard'])
    expect(devices({ 1: 'mouse', 2: 'arrows' })).toEqual(['mouse', 'keyboard'])
    expect(devices({ 1: 'ijkl', 2: 'mouse' })).toEqual(['keyboard', 'mouse'])
  })

  it.each(EVERY_PAIR)('keeps every desktop body within 90 characters for seat keys %j', (keys) => {
    for (const step of getGuideSteps({ touch: false, keys })) {
      expect(step.body.length).toBeLessThanOrEqual(90)
    }
  })
})

describe("a party's cards", () => {
  const KEYS: PlayerMap<KeyScheme> = { 1: 'wasd', 2: 'arrows', 3: 'ijkl', 4: 'numpad' }

  it.each([
    [3, 'Three'],
    [4, 'Four']
  ] as const)('end on how %i people sit, in place of the two-player card', (players, word) => {
    const party = { seats: players === 3 ? ([1, 2, 3] as const) : ([1, 2, 3, 4] as const), cpuSeats: [] }
    const touch = getGuideSteps({ touch: true, keys: KEYS, party })
    expect(touch).toHaveLength(3)
    expect(touch[1].title).toBe('Last One Riding Wins')
    expect(touch[2].title).toBe(`${word} Players, One Tablet`)
    expect((touch[2].art as ReactElement).type).toBe(SeatDiagram)
    const desktop = getGuideSteps({ touch: false, keys: KEYS, party })
    expect(desktop[2].title).toBe(`${word} Players, One Computer`)
    expect(desktop[2].body).toMatch(players === 3 ? /^WASD, the arrow keys and IJKL/ : /^WASD, the arrow keys, IJKL and the numpad/)
    for (const step of [...touch, ...desktop]) expect(step.body.length).toBeLessThanOrEqual(90)
  })

  it('come with a party round only', () => {
    const input = { control1: 'wasd', control2: 'arrows', control3: 'ijkl', control4: 'numpad' }
    const last = (mode: 'party' | 'twoPlayer' | 'vsCpu', partySeats?: readonly Player[]) => trap.guide.getSteps(input, { touch: true, mode, partySeats }).at(-1)!.title
    expect(last('party', [1, 2, 3, 4])).toBe('Four Players, One Tablet')
    expect(last('twoPlayer')).toBe('Two Players, One Phone')
    expect(last('vsCpu')).toBe('Two Players, One Phone')
  })
})
