// When the players' dashed areas are on screen: the countdown's (one person's area is the whole board),
// and the round's result cards where more than one person shares the screen (one person's card is a
// plain card, with no area round it). The board's colored edge fades out while they're up and back in
// as they go, so the two outlines never show together (Jay, 2026-12-09).
export function seatAreasShown(countdown: boolean, resultCards: boolean, people: number): boolean {
  return countdown || (resultCards && people > 1)
}

// How long the board's colored edge takes to fade out or in: the countdown's own fade.
export const EDGE_FADE_MS = 300
