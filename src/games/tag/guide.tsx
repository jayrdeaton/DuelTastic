import type { GuideStep } from '@tastic/hud/guide'
import { createGameGuideSlice } from '@tastic/shell'

import { type PartySeats, partyStep, steeringStep, twoPlayerStep } from '@/shared/match/guideCards'
import type { KeyScheme, PlayerMap } from '@/shared/match/types'

import { GuideTagChase } from './GuideArt'
import type { TagRule } from './types'

// The version of Tag's How to Play cards this build teaches. Bump it only when a controls or rules
// change would leave the cards teaching something wrong: every player sees them once more.
export const GUIDE_VERSION = 1

// Which version this player has finished or skipped, under tagGuide (see createGameGuideSlice).
const slice = createGameGuideSlice('tagGuide')
export const guideActions = slice.actions
export const selectGuideVersionSeen = slice.selectVersionSeen
export const guideReducer = slice.reducer

interface GuideStepsInput {
  touch: boolean
  keys: PlayerMap<KeyScheme>
  // How this match's round is won (the loadout's rules).
  rule: TagRule
  // A party round's seats, undefined in a round for two.
  party?: PartySeats
}

const RULE_BODIES: Record<TagRule, string> = {
  hotPotato: "If you're It, catch your opponent. Whoever's It at the buzzer loses.",
  leastIt: "If you're It, catch your opponent. Less time as It wins."
}
const PARTY_RULE_BODIES: Record<TagRule, string> = {
  hotPotato: "If you're It, catch an opponent. Whoever's It as a heat ends is out. Last one in wins.",
  leastIt: "If you're It, catch an opponent. Least time as It wins."
}

// Tag's three cards: steering and how everyone shares one device are every game's (shared/match), between
// them who's chasing whom and how the round is decided.
export function getGuideSteps({ touch, keys, rule, party }: GuideStepsInput): GuideStep[] {
  return [
    steeringStep(touch, keys[1], 'rider'),
    {
      title: "Don't Be It",
      body: (party ? PARTY_RULE_BODIES : RULE_BODIES)[rule],
      art: <GuideTagChase />
    },
    party ? partyStep(touch, party, keys) : twoPlayerStep(touch, keys)
  ]
}
