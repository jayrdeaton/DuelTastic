import { stepCell } from '@tastic/grid'

import { Direction, GridCell, GridSize, SnakeCount, SnakeId } from '@/games/snake/types'
import { startingStateFor } from '@/shared/match/grid'

// Every snake starts as a straight 3-segment body - long enough to have a real tail distinct from
// its head (so the engine's tail-vacate rule has something to demonstrate) without any board being
// too small to spawn one.
export const SNAKE_START_LENGTH = 3

const REVERSE_DIRECTION: Record<Direction, Direction> = { up: 'down', down: 'up', left: 'right', right: 'left' }

// Where a snake starts: its head and the way it faces.
export interface SnakeSpawn {
  head: GridCell
  direction: Direction
}

// Starting head + heading for the two-snake face-to-face layout - snake 1 is the near/bottom seat
// (the human's own device orientation in every 2-snake mode, matching Trap's player-1-is-
// device-owner convention), snake 2 is the far/top seat. Both start at the vertical center of
// their own half of the board and face the shared middle, so the two begin as close together as
// possible while still leaving a full quarter-board of room behind each of them to maneuver into.
// Direct port of the math in Trap's startingStateFor's faceToFace branch, fixed to that one
// orientation - Snake's board, unlike Trap's, is never rotated into a side-by-side layout.
export function faceToFaceSpawnPoint(snakeId: SnakeId, grid: GridSize): SnakeSpawn {
  const firstHalfLength = Math.floor(grid.rows / 2)
  // Center of the [0, firstHalfLength) zone (snake 2's, far/top) and center of the
  // [firstHalfLength, rows) zone (snake 1's, near/bottom).
  const firstZoneCenter = Math.floor(firstHalfLength / 2)
  const secondZoneCenter = firstHalfLength + Math.floor((grid.rows - firstHalfLength) / 2)
  const x = Math.floor(grid.cols / 2)
  return snakeId === 2 ? { head: { x, y: firstZoneCenter }, direction: 'down' } : { head: { x, y: secondZoneCenter }, direction: 'up' }
}

// Starting head + heading for the solo (1-snake) case - dead center of the board. Direction is an
// arbitrary but fixed choice (there's no opponent to face), kept on the same up/down axis the
// two-snake case already spawns on for consistency.
export function soloSpawnPoint(grid: GridSize): SnakeSpawn {
  return { head: { x: Math.floor(grid.cols / 2), y: Math.floor(grid.rows / 2) }, direction: 'up' }
}

// Where a snake starts in a round of `snakeCount`. A party's start in the middle of their own zones,
// heading round in a pinwheel, as every game's riders do (shared/match/grid.ts).
export function spawnPointFor(snakeId: SnakeId, grid: GridSize, snakeCount: SnakeCount): SnakeSpawn {
  if (snakeCount === 1) return soloSpawnPoint(grid)
  if (snakeCount === 2) return faceToFaceSpawnPoint(snakeId, grid)
  return startingStateFor(snakeId, grid, 'faceToFace', true, snakeCount)
}

// Every snake's seat in a round of `snakeCount`.
export function snakeIdsFor(snakeCount: SnakeCount): readonly SnakeId[] {
  return ([1, 2, 3, 4] as const).slice(0, snakeCount)
}

// Lays out a fresh snake's body trailing straight behind its head, opposite its direction of
// travel - e.g. a snake heading 'up' gets a tail trailing downward, toward its own board edge (see
// faceToFaceSpawnPoint's own comment for why that matters in the 2-snake case). Oldest-first,
// matching SnakeEntity.body's convention: index 0 is the tail, the last element is the head.
export function startingBody({ head, direction }: SnakeSpawn, length: number = SNAKE_START_LENGTH): GridCell[] {
  const body: GridCell[] = [head]
  let cursor = head
  for (let i = 1; i < length; i++) {
    cursor = stepCell(cursor, REVERSE_DIRECTION[direction])
    body.unshift(cursor)
  }
  return body
}
