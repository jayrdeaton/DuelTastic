import { createAchievementBindings } from '@tastic/achievements'

import type { Player, RoundOutcome } from '@/shared/match/types'
import { PARTY_ACHIEVEMENTS } from '@/shared/partyAchievements'
import { partyStatsReducers } from '@/shared/partyStats'
import { applyPartyRound, DEFAULT_PARTY_STATS, isValidPartyStats, type PartyStats, profileView, withoutGame } from '@/shared/partyStatsEngine'

const FOUR: readonly Player[] = [1, 2, 3, 4]
const win = (winner: Player): RoundOutcome => ({ type: 'win', winner })
const DRAW: RoundOutcome = { type: 'draw' }
const play = (stats: PartyStats, gameId: string, outcome: RoundOutcome, players: readonly Player[] = FOUR, profileIds: Partial<Record<Player, string>> = {}, seatCount = 4) => applyPartyRound(stats, { gameId, outcome, seatCount, players, profileIds })
const unlocked = (stats: PartyStats) => [...createAchievementBindings(PARTY_ACHIEVEMENTS, (stats: PartyStats) => stats).evaluateUnlockedIds(stats)].sort()

describe('party stats', () => {
  it('counts a round for the game, and one played (won by the winner) for each person', () => {
    const once = play(DEFAULT_PARTY_STATS, 'trap', win(3), FOUR, { 1: 'amy', 3: 'ben' })
    expect(once.everyone).toEqual({ games: { trap: { played: 1, wins: 1 } }, fours: 1, streak: 1, bestStreak: 1 })
    expect(once.guests).toEqual({ trap: { played: 2, wins: 0 } })
    expect(once.profiles.amy).toEqual({ games: { trap: { played: 1, wins: 0 } }, fours: 1, streak: 0, bestStreak: 0 })
    expect(once.profiles.ben).toEqual({ games: { trap: { played: 1, wins: 1 } }, fours: 1, streak: 1, bestStreak: 1 })

    const twice = play(once, 'trap', DRAW, [1, 2, 3], { 1: 'amy' }, 3)
    expect(twice.everyone).toEqual({ games: { trap: { played: 2, wins: 1 } }, fours: 1, streak: 0, bestStreak: 1 })
    expect(twice.guests.trap).toEqual({ played: 4, wins: 0 })
    expect(isValidPartyStats(twice)).toBe(true)
  })

  it('counts nothing for a CPU, its win included', () => {
    const stats = play(DEFAULT_PARTY_STATS, 'tag', win(2), [1, 3], { 1: 'amy' })
    expect(stats.everyone).toEqual({ games: { tag: { played: 1, wins: 0 } }, fours: 1, streak: 0, bestStreak: 0 })
    expect(stats.guests).toEqual({ tag: { played: 1, wins: 0 } })
    expect(stats.lastWinner).toBeNull()
  })

  it('keeps a streak by the player, from one seat to another', () => {
    let stats = play(DEFAULT_PARTY_STATS, 'trap', win(1), FOUR, { 1: 'amy' })
    stats = play(stats, 'snake', win(3), FOUR, { 3: 'amy' })
    expect(stats.profiles.amy.streak).toBe(2)
    expect(stats.everyone.streak).toBe(2)
    stats = play(stats, 'trap', win(2), FOUR, { 3: 'amy' })
    expect(stats.profiles.amy).toMatchObject({ streak: 0, bestStreak: 2 })
    expect(stats.everyone).toMatchObject({ streak: 1, bestStreak: 2 })
  })

  it('refuses a save of any other shape', () => {
    expect(isValidPartyStats(DEFAULT_PARTY_STATS)).toBe(true)
    expect(isValidPartyStats(null)).toBe(false)
    expect(isValidPartyStats({ ...DEFAULT_PARTY_STATS, lastWinner: 3 })).toBe(false)
    expect(isValidPartyStats({ ...DEFAULT_PARTY_STATS, guests: { trap: { played: 1 } } })).toBe(false)
    expect(isValidPartyStats({ ...DEFAULT_PARTY_STATS, everyone: { games: {} } })).toBe(false)
  })

  it("goes with a game's own reset, leaves the other games' alone, and takes the achievements with the last of them", () => {
    let stats = play(DEFAULT_PARTY_STATS, 'trap', win(1), [1, 2, 3], { 1: 'amy' }, 3)
    stats = play(stats, 'tag', win(2), [1, 2, 3], { 1: 'amy' }, 3)
    expect(withoutGame(stats, 'trap')).toMatchObject({ everyone: { games: { tag: { played: 1, wins: 1 } } }, guests: { tag: { played: 2, wins: 1 } }, profiles: { amy: { games: { tag: { played: 1, wins: 0 } } } } })

    const { partyAchievements } = partyStatsReducers([
      { id: 'trap', resetStats: () => ({ type: 'trap/reset' }) },
      { id: 'tag', resetStats: () => ({ type: 'tag/reset' }) }
    ])
    const saved = { ...partyAchievements(undefined, { type: '@@init' }), stats, unlocked: { party_win: 1 } }
    const withoutTrap = partyAchievements(saved, { type: 'trap/reset' })
    expect(Object.keys(withoutTrap.stats.everyone.games)).toEqual(['tag'])
    expect(withoutTrap.unlocked).toEqual({ party_win: 1 })
    expect(partyAchievements(saved, { type: 'other' }).stats).toEqual(stats)
    expect(partyAchievements(withoutTrap, { type: 'tag/reset' })).toEqual(partyAchievements(undefined, { type: '@@init' }))
  })
})

describe('party achievements', () => {
  it('start locked', () => expect(unlocked(DEFAULT_PARTY_STATS)).toEqual([]))

  it('unlock for four players, a win, every game, three wins in a row and 25 rounds', () => {
    const three = play(DEFAULT_PARTY_STATS, 'trap', DRAW, [1, 2, 3], {}, 3)
    expect(unlocked(three)).toEqual([])
    expect(unlocked(play(three, 'trap', DRAW))).toEqual(['party_four'])
    expect(unlocked(play(three, 'trap', win(2), [1, 2, 3], {}, 3))).toEqual(['party_win'])

    const everyGame = ['trap', 'turf', 'tag', 'snake'].reduce((stats, id) => play(stats, id, DRAW, [1, 2, 3], {}, 3), DEFAULT_PARTY_STATS)
    expect(unlocked(everyGame)).toEqual(['party_games'])
    const rounds = Array.from({ length: 25 }).reduce<PartyStats>((stats) => play(stats, 'trap', DRAW, [1, 2, 3], {}, 3), DEFAULT_PARTY_STATS)
    expect(unlocked(rounds)).toEqual(['party_played'])
    const streak = [1, 2, 3].reduce((stats) => play(stats, 'trap', win(1), [1, 2, 3], {}, 3), DEFAULT_PARTY_STATS)
    expect(unlocked(streak)).toEqual(['party_streak', 'party_win'])
  })

  it('read a profile as they read everyone', () => {
    const stats = play(DEFAULT_PARTY_STATS, 'trap', win(1), FOUR, { 1: 'amy', 2: 'ben' })
    expect(unlocked(profileView(stats.profiles.amy))).toEqual(['party_four', 'party_win'])
    expect(unlocked(profileView(stats.profiles.ben))).toEqual(['party_four'])
  })

  it('are in Title Case, with a sentence each and no repeated id', () => {
    for (const { title, description } of PARTY_ACHIEVEMENTS) {
      expect(title).toMatch(/^[A-Z][^\s]*(\s(a|an|the|of|to|in|on|and|or|at)\b|\s[A-Z][^\s]*)*$/)
      expect(description).toMatch(/^[A-Z].*\.$/)
    }
    expect(new Set(PARTY_ACHIEVEMENTS.map(({ id }) => id)).size).toBe(PARTY_ACHIEVEMENTS.length)
  })
})
