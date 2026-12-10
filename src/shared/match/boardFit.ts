import type { GridSize } from '@tastic/grid'
import type { RoundMode } from '@tastic/shell'
import { useRoomForParty } from '@tastic/shell'
import type { ViewStyle } from 'react-native'

// How a board is drawn in the room it has on the screen.

// Whether a round is a party on a tablet or at a computer (the shell's useRoomForParty). Full Screen is a setting
// of its own there, partyFullScreen, on unless the player turns it off (Jay, 2026-12-01): the board's sides were at
// the screen's edges while its ends stopped short of the home indicator. Every other round, a party on a phone
// with its notch among them, goes by the game's own Full Screen, off unless the player turns it on.
export function useBigScreenParty(mode: RoundMode): boolean {
  const room = useRoomForParty()
  return mode === 'party' && room
}

interface Size {
  width: number
  height: number
}

export interface BoardFit {
  // The board's own size, which its grid was cut from, and the room there is for it now.
  size: Size
  room: Size
  grid: GridSize
  cellPx: number
  // Whether it runs to every edge of that room: a big screen's party with its Full Screen on.
  fills: boolean
}

// The board's size and scale, worked out on every render as the window resizes: as big as fits, in its own
// proportions, so a window of another shape than the round started in leaves the extra room as margin rather
// than stretching riders into ovals. A transform on the board and its touch zones as one rigid unit, never new
// cols, rows or cells from the live size: the zones are shares of their parent, not pixels, so the two can't
// disagree about where anything is. One that fills its room takes up what's
// left of it past the last whole cell too, less than a cell each way, so that its walls are the room's edges.
// Not in a room of another shape (an iPad turned mid-round), where that would stretch it out of shape.
export function boardStyle(fit: BoardFit): ViewStyle {
  const { width, height, scaleX, scaleY, stretched } = boardScale(fit)
  return { width, height, transform: stretched ? [{ scaleX }, { scaleY }] : [{ scale: scaleX }] }
}

// The board's own size (its View's, before the transform) and how far boardStyle scales it each way, which
// is also how a point on the board maps onto the screen (the corner readouts' cover check, Readout.tsx).
// `stretched` when it fills a room of its own shape, each axis to its own edge.
export function boardScale({ size, room, grid, cellPx, fills }: BoardFit): Size & { scaleX: number; scaleY: number; stretched: boolean } {
  if (!fills) {
    const scale = Math.min(room.width / size.width, room.height / size.height)
    return { ...size, scaleX: scale, scaleY: scale, stretched: false }
  }
  const width = grid.cols * cellPx
  const height = grid.rows * cellPx
  const scaleX = room.width / width
  const scaleY = room.height / height
  const scale = Math.min(scaleX, scaleY)
  const cell = cellPx * scale
  const sameShape = room.width - width * scale < cell && room.height - height * scale < cell
  return sameShape ? { width, height, scaleX, scaleY, stretched: true } : { width, height, scaleX: scale, scaleY: scale, stretched: false }
}

// How big the board is drawn: its own size times boardStyle's scale. BoardFrame lays the players' dashed areas
// and the corner readouts out in a box this size, centered where the board is.
export function drawnSize(fit: BoardFit): Size {
  const { width, height, scaleX, scaleY } = boardScale(fit)
  return { width: width * scaleX, height: height * scaleY }
}
