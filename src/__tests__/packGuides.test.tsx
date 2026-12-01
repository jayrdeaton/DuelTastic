import type { RoundMode } from '@tastic/shell'

import { games } from '@/pack'
import type { KeyScheme, PlayerMap } from '@/shared/match/types'

// Every game's How to Play cards, against the fleet's copy rules (Jay, 2026-09-24): Title Case
// titles, bodies of 90 characters or less, art on every card, no em dashes, and nothing untrue for
// the device: touch copy never mentions keys, a mouse or dragging, desktop copy never says swipe.
// Each game's own cards come from its live settings, read through its selectInput, so this checks
// them across every pair of desktop controls and every game's own rules.

const SCHEME_SET: Record<KeyScheme, true> = { mouse: true, wasd: true, arrows: true, ijkl: true, numpad: true }
// How a card names each.
const KEY_WORD: Record<KeyScheme, RegExp> = { mouse: /mouse/, wasd: /WASD/, arrows: /arrow keys/i, ijkl: /IJKL/, numpad: /numpad/ }
const SCHEMES = Object.keys(SCHEME_SET) as KeyScheme[]
const EVERY_PAIR: PlayerMap<KeyScheme>[] = SCHEMES.flatMap((p1) => SCHEMES.map((p2) => ({ 1: p1, 2: p2 })))
const MODES: RoundMode[] = ['vsCpu', 'twoPlayer']
// A party's four controls are always four different ones.
const EVERY_FOUR: Required<PlayerMap<KeyScheme>>[] = SCHEMES.flatMap((p1) => SCHEMES.flatMap((p2) => SCHEMES.flatMap((p3) => SCHEMES.map((p4) => ({ 1: p1, 2: p2, 3: p3, 4: p4 }))))).filter((keys) => new Set(Object.values(keys)).size === 4)

// Each game's guide input with the given controls, plus every value of its own rule option.
const RULE_VARIANTS: Record<string, object[]> = {
  trap: [{}],
  turf: [{ crash: 'out' }, { crash: 'home' }],
  tag: [{ rule: 'hotPotato' }, { rule: 'leastIt' }],
  snake: [{}]
}

function cardsFor(gameId: string, touch: boolean, keys: PlayerMap<KeyScheme>, variant: object, mode: RoundMode) {
  const game = games.find((g) => g.id === gameId)!
  return game.guide.getSteps({ control1: keys[1], control2: keys[2], ...variant }, { touch, mode })
}

function partyCardsFor(gameId: string, touch: boolean, keys: PlayerMap<KeyScheme>, variant: object, players: 3 | 4, cpuSeats: readonly (2 | 3 | 4)[] = []) {
  const game = games.find((g) => g.id === gameId)!
  return game.guide.getSteps({ control1: keys[1], control2: keys[2], control3: keys[3], control4: keys[4], ...variant }, { touch, mode: 'party', partySeats: ([1, 2, 3, 4] as const).slice(0, players), cpuSeats })
}

function expectCopyRules(steps: ReturnType<typeof cardsFor>, touch: boolean) {
  expect(steps.length).toBeGreaterThanOrEqual(3)
  for (const step of steps) {
    expect(step.body.length).toBeLessThanOrEqual(90)
    expect(step.art).toBeDefined()
    expect(step.title).toMatch(/^([A-Z0-9][^\s]*)(\s(a|an|the|of|to|in|on|and|or|at)\b|\s[A-Z0-9][^\s]*)*$/)
    expect(`${step.title} ${step.body}`).not.toMatch(/[\u2013\u2014]/)
    if (touch) expect(step.body).not.toMatch(/\b(key|keys|mouse|drag)\b/i)
    else expect(step.body).not.toMatch(/swipe/i)
  }
}

describe.each(games.map((g) => [g.id]))("%s's How to Play cards", (gameId) => {
  // The first time a match starts, not on the tile's first tap (guideHold.test.tsx has what holds it).
  it('open over the board', () => {
    expect(games.find((g) => g.id === gameId)!.guide.atStart).toBe(true)
  })

  it('follow the copy rules on every device, controls and rules', () => {
    for (const variant of RULE_VARIANTS[gameId])
      for (const mode of MODES) {
        for (const touch of [true, false]) for (const keys of touch ? [EVERY_PAIR[0]] : EVERY_PAIR) expectCopyRules(cardsFor(gameId, touch, keys, variant, mode), touch)
      }
  })

  it('follow them in a party too, and say how everyone shares the screen', () => {
    for (const variant of RULE_VARIANTS[gameId])
      for (const players of [3, 4] as const)
        for (const touch of [true, false])
          for (const keys of touch ? EVERY_FOUR.slice(0, 1) : EVERY_FOUR) {
            const steps = partyCardsFor(gameId, touch, keys, variant, players)
            expectCopyRules(steps, touch)
            const last = steps[steps.length - 1]
            expect(last.title).toBe(`${players === 3 ? 'Three' : 'Four'} Players, One ${touch ? 'Tablet' : 'Computer'}`)
            // Nothing on any card speaks of the one other rider, or snake.
            for (const step of steps) expect(step.body).not.toMatch(/\bthe other (rider|snake)\b/i)
          }
  })

  it("follow them with CPUs in it too, and say who plays and nothing of a CPU's keys", () => {
    const TITLES = { '1+2': 'You Against Two CPUs', '1+3': 'You Against Three CPUs', '2+1': 'Two Players and a CPU', '2+2': 'Two Players and Two CPUs', '3+1': 'Three Players and a CPU' }
    for (const [round, title] of Object.entries(TITLES)) {
      const [people, cpus] = round.split('+').map(Number)
      const seats = ([1, 2, 3, 4] as const).slice(0, people + cpus)
      const cpuSeats = seats.slice(people) as (2 | 3 | 4)[]
      for (const touch of [true, false])
        for (const keys of touch ? EVERY_FOUR.slice(0, 1) : EVERY_FOUR) {
          const steps = partyCardsFor(gameId, touch, keys, RULE_VARIANTS[gameId][0], seats.length as 3 | 4, cpuSeats)
          expectCopyRules(steps, touch)
          const last = steps[steps.length - 1]
          expect(last.title).toBe(title)
          if (touch) expect(last.body).toMatch(people === 1 ? /^Swipe anywhere on the board\.$/ : /wipe in your own area\.$/)
          else for (const seat of seats) expect(KEY_WORD[keys[seat]].test(last.body)).toBe(seat <= people)
        }
    }
  })

  it('names what you steer and the two-player setup on the first and last cards', () => {
    const steps = cardsFor(gameId, true, EVERY_PAIR[0], RULE_VARIANTS[gameId][0], 'vsCpu')
    expect(steps[0].title).toMatch(/^Steer Your /)
    expect(steps[steps.length - 1].title).toBe('Two Players, One Phone')
  })
})

describe('the rules cards follow the loadout', () => {
  it("Turf's says what a crash costs this match", () => {
    expect(cardsFor('turf', true, EVERY_PAIR[0], { crash: 'out' }, 'vsCpu')[2].body).toMatch(/they crash/)
    expect(cardsFor('turf', true, EVERY_PAIR[0], { crash: 'home' }, 'vsCpu')[2].body).toMatch(/they lose it/)
  })

  it("Tag's says how the round is decided", () => {
    expect(cardsFor('tag', true, EVERY_PAIR[0], { rule: 'hotPotato' }, 'vsCpu')[1].body).toMatch(/It at the buzzer loses/)
    expect(cardsFor('tag', true, EVERY_PAIR[0], { rule: 'leastIt' }, 'vsCpu')[1].body).toMatch(/Less time as It wins/)
  })
})
