import type { GuideStep } from '@tastic/hud/guide'
import { createGameGuideSlice } from '@tastic/shell'

import { type PartySeats, partyStep, steeringStep, twoPlayerStep } from '@/shared/match/guideCards'

import { GuideSnakeCrash } from './components/GuideArt'
import type { ControlScheme, PlayerMap } from './types'

// The version of Snake's How to Play cards this build teaches. Bump it only when a controls or rules
// change would leave the cards teaching something wrong: every player sees them once more.
export const GUIDE_VERSION = 1

// Which version this player has finished or skipped, under snakeGuide (see createGameGuideSlice).
const slice = createGameGuideSlice('snakeGuide')
export const guideActions = slice.actions
export const selectGuideVersionSeen = slice.selectVersionSeen
export const guideReducer = slice.reducer

interface GuideStepsInput {
  touch: boolean
  // Each seat's live controls, only read on desktop: seats pick their own in the loadout, any of
  // them the mouse, so a replayed guide names the real ones.
  controls: PlayerMap<ControlScheme>
  // A party round's seats, undefined in a round for one or two.
  party?: PartySeats
}

// Snake's three cards: steering and two players on one device are every game's (shared/match), and
// between them the one rule every mode shares. Not a win condition, since Solo has none (the run
// ends on the first crash), so the versus rule is scoped: a same-tick double crash is a draw, which
// "the first to crash loses" still covers. A party's does have one, and its own card for how everyone
// sits. No card for powerups (off by default).
export function getGuideSteps({ touch, controls, party }: GuideStepsInput): GuideStep[] {
  return [
    steeringStep(touch, controls[1], 'snake'),
    {
      title: "Don't Crash",
      body: party ? 'Walls and snakes, even your own, are deadly. The last snake alive wins.' : 'Walls and snakes, even your own, are deadly. With two snakes, the first to crash loses.',
      art: <GuideSnakeCrash />
    },
    party ? partyStep(touch, party, controls) : twoPlayerStep(touch, controls)
  ]
}
