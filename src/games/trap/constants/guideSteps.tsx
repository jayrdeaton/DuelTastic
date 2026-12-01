import type { GuideStep } from '@tastic/hud/guide'

import { GuideTrailCrash } from '@/games/trap/components/GuideArt'
import type { KeyScheme, PlayerMap } from '@/games/trap/types'
import { type PartySeats, partyStep, steeringStep, twoPlayerStep } from '@/shared/match/guideCards'

interface GuideStepsInput {
  // A touch screen vs. a desktop browser: a phone steers by swiping, a desktop by mouse or key.
  touch: boolean
  // Each seat's live controls (settings.controlScheme) - only read on desktop. Seats pick their own
  // in the loadout, any of them 'mouse', so a replayed guide has to name the real ones.
  keys: PlayerMap<KeyScheme>
  // A party round's seats, undefined in a round for two.
  party?: PartySeats
}

// The three cards of Trap's how-to-play flow. Pure and hook-free so it's trivially testable;
// the shell's GuideHost feeds it the device and the live controls, and memoizes the result.
//
// What's here is what a first-time player cannot work out alone (none of it is printed anywhere in
// the game): steering is absolute, not relative; walls and ANY trail are lethal, your own included;
// the last rider riding wins; and in two-player one phone is shared face to face, or in a party one
// tablet two to a side (the steering, two-player and party cards are shared/match's, the same in every
// game in the pack). The rules card is as true in a party, where a crash puts you out and the rest ride
// on.
export function getGuideSteps({ touch, keys, party }: GuideStepsInput): GuideStep[] {
  return [
    steeringStep(touch, keys[1], 'rider'),
    {
      title: 'Last One Riding Wins',
      body: 'Hit a wall or a trail, even your own, and you crash.',
      art: <GuideTrailCrash />
    },
    party ? partyStep(touch, party, keys) : twoPlayerStep(touch, keys)
  ]
}
