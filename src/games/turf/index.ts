import type { GameDefinition } from '@tastic/shell'

import { partyOf } from '@/shared/match/guideCards'
import type { KeyScheme } from '@/shared/match/types'

import { GameIcon } from './GameIcon'
import { getGuideSteps, GUIDE_VERSION, guideActions, guideReducer, selectGuideVersionSeen } from './guide'
import PlayScreen from './PlayScreen'
import { playerSettings } from './settings'
import { turfStats } from './stats'
import type { TurfCrashRule } from './types'
import { useLoadout } from './useLoadout'

// What Turf's How to Play cards are built from (see getGuideSteps), flat for the guide's shallow
// compare.
interface GuideInput {
  control1: KeyScheme
  control2: KeyScheme
  // Seats 3's and 4's: a party round's card reads them.
  control3: KeyScheme | undefined
  control4: KeyScheme | undefined
  crash: TurfCrashRule
}

// Turf, DuelTastic's first new game. Its store keys are its own (turfSettings, turfControls,
// turfAchievements, turfGuide).
export const turf: GameDefinition = {
  id: 'turf',
  title: 'Turf',
  blurb: 'Loop out from your ground to claim more. Cut their trail.',
  icon: GameIcon,
  seatTwo: ['cpu', 'person'],
  maxPlayers: 4,
  partyCpus: true,
  // The board is one tall, fixed split (see MatchScreen), so on a phone or tablet 2 Player is face to
  // face in any window; at a computer the players sit side by side, here and in the match's cards
  // (useAtComputer).
  sideBySideAtComputer: true,
  reducers: { ...playerSettings.reducers, ...turfStats.reducers, turfGuide: guideReducer },
  Provider: turfStats.Provider,
  useLoadout,
  PlayScreen,
  StatsSections: turfStats.StatsSections,
  AchievementList: turfStats.AchievementList,
  resetStats: turfStats.actions.reset,
  guide: {
    version: GUIDE_VERSION,
    selectVersionSeen: (state) => selectGuideVersionSeen(state),
    markSeen: guideActions.markSeen,
    selectInput: (state): GuideInput => {
      const { controlScheme, crash } = playerSettings.select(state)
      return { control1: controlScheme[1], control2: controlScheme[2], control3: controlScheme[3], control4: controlScheme[4], crash }
    },
    getSteps: (input, context) => {
      const { control1, control2, control3, control4, crash } = input as GuideInput
      return getGuideSteps({ touch: context.touch, keys: { 1: control1, 2: control2, 3: control3, 4: control4 }, crash, party: partyOf(context) })
    },
    // Over the board, the first time a match starts (useMatchControls, or Snake's PlayScreen, holds it)
    atStart: true
  }
}
