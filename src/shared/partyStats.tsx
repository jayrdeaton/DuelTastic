import { broadcastDeviceUnlocks, getAchievementCatalogRows } from '@tastic/achievements'
import { AchievementCatalogSection, StatRow, StatSection } from '@tastic/hud'
import { createGameStats, type PackStatsSectionsProps, useProfiles } from '@tastic/shell'
import { useCallback } from 'react'
import type { Action, Reducer } from 'redux'

import type { Player } from '@/shared/match/types'
import { PARTY_ACHIEVEMENTS } from '@/shared/partyAchievements'
import { applyPartyRound, DEFAULT_PARTY_STATS, isValidPartyStats, NO_TALLY, type PartyBucket, type PartyRound, type PartyStats, type PartyTallies, type PartyTally, profileView, withoutGame } from '@/shared/partyStatsEngine'
import { SEAT_TOAST_STACKS, useUnlockToasts } from '@/shared/useUnlockToasts'

// Party rounds' stats and achievements, for the whole pack: their store slice and context, what a finished
// round does to them, and their sections on the stats screen. Under a key of their own rather than in the
// games' own stats, which only know a round for two (see shared/duelStats): a party bucket there would
// change the shape of what's already saved.

const KEY = 'partyAchievements'

const gameStats = createGameStats<PartyStats, PartyBucket>({ key: KEY, defaultStats: DEFAULT_PARTY_STATS, isValidStats: isValidPartyStats, catalog: PARTY_ACHIEVEMENTS, getProfileStatsView: profileView })

export const PartyStatsProvider = gameStats.Provider

// The pack's reducer for them (PackDefinition.reducers). The stats screen resets a game through its own
// action, which takes that game's party rounds with it, and their achievements once the last game's go.
export function partyStatsReducers(games: readonly { id: string; resetStats?: () => Action }[]): Record<string, Reducer> {
  const resets = new Map(games.flatMap(({ id, resetStats }) => (resetStats ? [[resetStats().type, id] as const] : [])))
  return {
    [KEY]: (state, action) => {
      const next = gameStats.reducer(state, action)
      const gameId = resets.get(action.type)
      if (gameId === undefined) return next
      const stats = withoutGame(next.stats, gameId)
      return Object.keys(stats.everyone.games).length === 0 ? gameStats.reducer(next, gameStats.actions.reset()) : { ...next, stats }
    }
  }
}

export interface FinishedPartyRound extends Omit<PartyRound, 'players'> {
  // The people in it.
  humanPlayers: readonly Player[]
  profileNames: Partial<Record<Player, string>>
}

// What a game's play screen does once as a party round ends: records it and toasts what it unlocked, on each
// person's own stack, as 2 Player's are (the winner's seat gets the device-wide ones, everyone's on a draw).
export function useFinishPartyRound(): (round: FinishedPartyRound) => void {
  const { record } = gameStats.useStats()
  const showUnlockToasts = useUnlockToasts()
  return useCallback(
    ({ gameId, outcome, seatCount, humanPlayers, profileIds, profileNames }) => {
      const result = record((prev) => applyPartyRound(prev, { gameId, outcome, seatCount, players: humanPlayers, profileIds }), profileIds)
      const winners = outcome.type === 'win' ? humanPlayers.filter((seat) => seat === outcome.winner) : undefined
      showUnlockToasts(broadcastDeviceUnlocks([...humanPlayers], result.profiles, result.device, profileIds, { winners: winners?.length ? winners : undefined }), humanPlayers, profileNames, SEAT_TOAST_STACKS)
    },
    [record, showUnlockToasts]
  )
}

const sumOf = (games: PartyTallies | undefined, gameIds: readonly string[] | null): PartyTally => Object.entries(games ?? {}).reduce((sum, [id, { played, wins }]) => (gameIds && !gameIds.includes(id) ? sum : { played: sum.played + played, wins: sum.wins + wins }), NO_TALLY)

const wonOf = ({ played, wins }: PartyTally) => `${wins} of ${played}`

// The stats screen's Party section (PackDefinition.StatsSections), for its two filters. Nothing until
// there's been a party round to show.
export function PartyStatsSection({ profileId, gameIds }: PackStatsSectionsProps) {
  const { stats } = gameStats.useStats()
  const { profiles } = useProfiles()
  if (profileId) {
    const tally = sumOf(stats.profiles[profileId]?.games, gameIds)
    if (tally.played === 0) return null
    return (
      <StatSection label='PARTY'>
        <StatRow label='Played' value={String(tally.played)} />
        <StatRow label='Wins' value={String(tally.wins)} />
      </StatSection>
    )
  }
  const { played: rounds } = sumOf(stats.everyone.games, gameIds)
  if (rounds === 0) return null
  const players = profiles.map(({ id, name }) => ({ id, name, tally: sumOf(stats.profiles[id]?.games, gameIds) })).filter(({ tally }) => tally.played > 0)
  const guests = sumOf(stats.guests, gameIds)
  return (
    <StatSection label='PARTY'>
      <StatRow label='Rounds' value={String(rounds)} />
      {players
        .sort((a, b) => b.tally.wins - a.tally.wins || a.tally.played - b.tally.played)
        .map(({ id, name, tally }) => (
          <StatRow key={id} label={name} value={wonOf(tally)} />
        ))}
      {guests.played > 0 && <StatRow label='Guests' value={wonOf(guests)} />}
    </StatSection>
  )
}

// The party's achievements on the Achievements tab (PackDefinition.AchievementSections), across every game.
export function PartyAchievementSection({ profileId, gameIds }: PackStatsSectionsProps) {
  const { stats, unlockedAchievements } = gameStats.useStats()
  if (gameIds) return null
  const bucket = profileId ? stats.profiles[profileId] : undefined
  const view = profileId ? profileView(bucket ?? DEFAULT_PARTY_STATS.everyone) : stats
  return <AchievementCatalogSection label='PARTY' rows={getAchievementCatalogRows(PARTY_ACHIEVEMENTS, stats, view, unlockedAchievements, profileId)} />
}
