import type { GridCell, GridSize } from '@tastic/grid'

export type { GridCell, GridSize }

// What every game in the pack plays on: two riders on a grid (three or four in a party round), steered
// with absolute swipes or keys, a match of rounds with the same countdown, result cards and dialogs (see
// shared/match).

// A seat in a round. 1 and 2 are in every round; 3 and 4 only in a party's (see playerZones.ts for where
// each sits).
export type Player = 1 | 2 | 3 | 4

// Something each seat in a round has. 3 and 4 are only there in a party round with that many people, so
// read them by looping over the round's own seats (MatchRoundProps.seats, or a game state's) rather than
// by falling back to another seat's.
export type PlayerMap<T> = Record<1 | 2, T> & Partial<Record<3 | 4, T>>

export type Direction = 'up' | 'down' | 'left' | 'right'

// Which way the seats face each other on the board: top and bottom (a phone flat on a table), or
// left and right. The play screen always plays face to face (see MatchScreen).
export type OrientationMode = 'faceToFace' | 'sideBySide'

// A round for two: against the CPU (seat 2), or two people on one device. Only Snake has a solo mode.
export type TwoSeatMode = 'twoPlayer' | 'vsCpu'

// The same, or a party round: three or four players, the CPU any of them but seat 1, out one by one until
// one is left.
export type GameMode = TwoSeatMode | 'party'

export type SpeedTier = 'slow' | 'normal' | 'fast'

export type CpuDifficulty = 'easy' | 'normal' | 'hard'

export type GridSizeTier = 'small' | 'medium' | 'large'

// A seat's controls on desktop web. 'mouse' has no keys of its own: dragging steers and a click uses
// the powerup, which works on every seat whatever its scheme (TouchInputLayer.web.tsx's pointer
// listeners are always on), so picking it only turns that seat's keys off. Same five as Snake's.
export type KeyScheme = 'mouse' | 'wasd' | 'arrows' | 'ijkl' | 'numpad'

// The schemes that do have keys (@tastic/input's KeyScheme).
export type KeyboardScheme = Exclude<KeyScheme, 'mouse'>

export type GamePhase = 'onboarding' | 'playing' | 'roundOver'

// Where each seat finished a party round, 1 first. Seats that went out together share a place (places.ts).
export type Places = Partial<Record<Player, number>>

// How a round ended: one seat won it, or it's a draw. A party round's carries where everyone finished,
// the seats a draw is between sharing first; a round for two needs no more than its type.
export type RoundOutcome = { type: 'win'; winner: Player; places?: Places } | { type: 'draw'; places?: Places }

export interface TurnIntentEvent {
  player: Player
  direction: Direction
}

// The seats of a round for two.
export const TWO_SEATS: readonly Player[] = [1, 2]
const NO_SEATS: readonly Player[] = []
const VS_CPU_SEATS: readonly Player[] = [2]

// The seats the CPU has: seat 2 against it, and whichever of a party's were handed to it.
export function cpuSeatsFor(gameMode: GameMode, partyCpuSeats: readonly Player[] = NO_SEATS): readonly Player[] {
  return gameMode === 'vsCpu' ? VS_CPU_SEATS : gameMode === 'party' ? partyCpuSeats : NO_SEATS
}
