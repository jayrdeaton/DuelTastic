import type { Player, RoundOutcome } from '@/shared/match/types'

// Party rounds' stats, as plain data (see partyStats.tsx for the rest).

export interface PartyTally {
  played: number
  wins: number
}

// By game id.
export type PartyTallies = Record<string, PartyTally>

// What's kept for one player, and for everyone together (where a win is any round someone won).
export interface PartyBucket {
  games: PartyTallies
  // Rounds with four riders in them, CPUs included.
  fours: number
  // Rounds won in a row, now and at best. For everyone together, by one and the same player.
  streak: number
  bestStreak: number
}

export interface PartyStats {
  everyone: PartyBucket
  // Who won the last round anyone did: a profile's id, or a seat's guest. Null after a draw, or the CPU's.
  lastWinner: string | null
  guests: PartyTallies
  // By profile id.
  profiles: Record<string, PartyBucket>
}

export const NO_TALLY: PartyTally = { played: 0, wins: 0 }
const NO_BUCKET: PartyBucket = { games: {}, fours: 0, streak: 0, bestStreak: 0 }
export const DEFAULT_PARTY_STATS: PartyStats = { everyone: NO_BUCKET, lastWinner: null, guests: {}, profiles: {} }

const isRecordOf = (value: unknown, isEntry: (entry: unknown) => boolean): boolean => typeof value === 'object' && value !== null && !Array.isArray(value) && Object.values(value).every(isEntry)
const isCount = (value: unknown): boolean => typeof value === 'number' && Number.isFinite(value) && value >= 0
const isTally = (value: unknown): boolean => isRecordOf(value, isCount) && 'played' in (value as object) && 'wins' in (value as object)
const isTallies = (value: unknown): boolean => isRecordOf(value, isTally)
const isBucket = (value: unknown): boolean => {
  if (typeof value !== 'object' || value === null) return false
  const { games, fours, streak, bestStreak } = value as Partial<PartyBucket>
  return isTallies(games) && [fours, streak, bestStreak].every(isCount)
}

export function isValidPartyStats(value: unknown): boolean {
  if (typeof value !== 'object' || value === null) return false
  const { everyone, lastWinner, guests, profiles } = value as Partial<PartyStats>
  return isBucket(everyone) && (lastWinner === null || typeof lastWinner === 'string') && isTallies(guests) && isRecordOf(profiles, isBucket)
}

// One profile's stats seen as everyone's, so an achievement reads either.
export function profileView(bucket: PartyBucket): PartyStats {
  return { ...DEFAULT_PARTY_STATS, everyone: bucket }
}

const bump = (tallies: PartyTallies, gameId: string, won: boolean): PartyTallies => {
  const { played, wins } = tallies[gameId] ?? NO_TALLY
  return { ...tallies, [gameId]: { played: played + 1, wins: wins + (won ? 1 : 0) } }
}

const bumpBucket = (bucket: PartyBucket, gameId: string, four: boolean, won: boolean, streak: number): PartyBucket => ({ games: bump(bucket.games, gameId, won), fours: bucket.fours + (four ? 1 : 0), streak, bestStreak: Math.max(bucket.bestStreak, streak) })

export interface PartyRound {
  gameId: string
  outcome: RoundOutcome
  // Every seat in it, the CPU's included.
  seatCount: number
  // The people.
  players: readonly Player[]
  profileIds: Partial<Record<Player, string>>
}

// One finished party round: one played (and, for the winner, won) for each person's profile, a seat without
// one counting for the guests, and for everyone together. A CPU counts for nobody.
export function applyPartyRound(prev: PartyStats, { gameId, outcome, seatCount, players, profileIds }: PartyRound): PartyStats {
  const four = seatCount === 4
  const winner = outcome.type === 'win' && players.includes(outcome.winner) ? outcome.winner : null
  const winnerKey = winner === null ? null : (profileIds[winner] ?? `guest:${winner}`)
  const streak = winnerKey === null ? 0 : winnerKey === prev.lastWinner ? prev.everyone.streak + 1 : 1
  let { guests, profiles } = prev
  for (const seat of players) {
    const won = seat === winner
    const profileId = profileIds[seat]
    if (!profileId) guests = bump(guests, gameId, won)
    else {
      const bucket = profiles[profileId] ?? NO_BUCKET
      profiles = { ...profiles, [profileId]: bumpBucket(bucket, gameId, four, won, won ? bucket.streak + 1 : 0) }
    }
  }
  return { everyone: bumpBucket(prev.everyone, gameId, four, winner !== null, streak), lastWinner: winnerKey, guests, profiles }
}

// The stats with one game's party rounds taken out, for that game's own Reset.
export function withoutGame(prev: PartyStats, gameId: string): PartyStats {
  const without = (games: PartyTallies): PartyTallies => Object.fromEntries(Object.entries(games).filter(([id]) => id !== gameId))
  const bucketWithout = (bucket: PartyBucket): PartyBucket => ({ ...bucket, games: without(bucket.games) })
  return { ...prev, everyone: bucketWithout(prev.everyone), guests: without(prev.guests), profiles: Object.fromEntries(Object.entries(prev.profiles).map(([id, bucket]) => [id, bucketWithout(bucket)])) }
}
