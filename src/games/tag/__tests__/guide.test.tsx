import type { KeyScheme, Player, PlayerMap } from '@/shared/match/types'

import { getGuideSteps } from '../guide'
import { tag } from '../index'
import type { TagRule } from '../types'

// Tag's How to Play in a party round: what the pack's own test (packGuides.test.tsx) checks of every game
// in a round for two, and what its rules card says.

const KEYS: PlayerMap<KeyScheme> = { 1: 'wasd', 2: 'arrows', 3: 'ijkl', 4: 'numpad' }
const MOUSE: PlayerMap<KeyScheme> = { 1: 'mouse', 2: 'arrows', 3: 'ijkl', 4: 'numpad' }
const RULES: TagRule[] = ['hotPotato', 'leastIt']

describe.each([3, 4] as const)('with %d people', (players) => {
  const party = { seats: ([1, 2, 3, 4] as const).slice(0, players), cpuSeats: [] }

  it.each(RULES.flatMap((rule) => [true, false].map((touch) => ({ rule, touch }))))('follows the copy rules ($rule, touch $touch)', ({ rule, touch }) => {
    for (const keys of touch ? [KEYS] : [KEYS, MOUSE]) {
      const steps = getGuideSteps({ touch, keys, rule, party })
      expect(steps).toHaveLength(3)
      for (const step of steps) {
        expect(step.body.length).toBeLessThanOrEqual(90)
        expect(step.art).toBeDefined()
        // Plain ASCII: no dashes but the hyphen.
        expect(`${step.title} ${step.body}`).toMatch(/^[ -~]+$/)
        if (touch) expect(step.body).not.toMatch(/\b(key|keys|mouse|drag)\b/i)
        else expect(step.body).not.toMatch(/swipe/i)
      }
      expect(steps[0].title).toBe('Steer Your Rider')
      expect(steps[2].title).toMatch(players === 3 ? /^Three Players, / : /^Four Players, /)
    }
  })

  it('says Hot Potato is heats, and nothing of "the other rider"', () => {
    const body = (rule: TagRule) => getGuideSteps({ touch: true, keys: KEYS, rule, party })[1].body
    expect(body('hotPotato')).toMatch(/as a heat ends is out/)
    expect(body('leastIt')).toMatch(/Least time as It wins/)
    for (const rule of RULES) expect(body(rule)).not.toMatch(/the other rider|buzzer/)
  })
})

describe("the game's guide", () => {
  const input = { control1: 'wasd', control2: 'arrows', control3: 'ijkl', control4: 'numpad', rule: 'hotPotato' }

  it("has the party's cards only in a party round", () => {
    const titles = (mode: 'party' | 'twoPlayer' | 'vsCpu', partySeats?: readonly Player[]) => tag.guide.getSteps(input, { touch: true, mode, partySeats }).map((step) => step.title)
    expect(titles('party', [1, 2, 3, 4])[2]).toBe('Four Players, One Tablet')
    expect(titles('twoPlayer')[2]).toBe('Two Players, One Phone')
    expect(titles('vsCpu')[2]).toBe('Two Players, One Phone')
  })

  it('names every player’s keys at a computer', () => {
    const body = tag.guide.getSteps(input, { touch: false, mode: 'party', partySeats: [1, 2, 3] })[2].body
    expect(body).toMatch(/WASD, the arrow keys and IJKL/)
  })
})
