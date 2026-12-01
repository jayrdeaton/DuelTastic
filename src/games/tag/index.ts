import type { GameDefinition } from '@tastic/shell'

import { partyOf } from '@/shared/match/guideCards'
import type { KeyScheme } from '@/shared/match/types'

import { GameIcon } from './GameIcon'
import { getGuideSteps, GUIDE_VERSION, guideActions, guideReducer, selectGuideVersionSeen } from './guide'
import PlayScreen from './PlayScreen'
import { playerSettings } from './settings'
import { tagStats } from './stats'
import type { TagRule } from './types'
import { useLoadout } from './useLoadout'

// What Tag's How to Play cards are built from (see getGuideSteps), flat for the guide's shallow
// compare.
interface GuideInput {
  control1: KeyScheme
  control2: KeyScheme
  control3?: KeyScheme
  control4?: KeyScheme
  rule: TagRule
}

// Tag, DuelTastic's second new game. Its store keys are its own (tagSettings, tagControls,
// tagAchievements, tagGuide).
export const tag: GameDefinition = {
  id: 'tag',
  title: 'Tag',
  blurb: 'The playground classic. Catch the other rider, then run.',
  icon: GameIcon,
  seatTwo: ['cpu', 'person'],
  maxPlayers: 4,
  partyCpus: true,
  // The board is one tall, fixed split (see MatchScreen), so on a phone or tablet 2 Player is face to
  // face in any window; at a computer the players sit side by side, here and in the match's cards
  // (useAtComputer).
  sideBySideAtComputer: true,
  reducers: { ...playerSettings.reducers, ...tagStats.reducers, tagGuide: guideReducer },
  Provider: tagStats.Provider,
  useLoadout,
  PlayScreen,
  StatsSections: tagStats.StatsSections,
  AchievementList: tagStats.AchievementList,
  resetStats: tagStats.actions.reset,
  guide: {
    version: GUIDE_VERSION,
    selectVersionSeen: (state) => selectGuideVersionSeen(state),
    markSeen: guideActions.markSeen,
    selectInput: (state): GuideInput => {
      const { controlScheme, rule } = playerSettings.select(state)
      return { control1: controlScheme[1], control2: controlScheme[2], control3: controlScheme[3], control4: controlScheme[4], rule }
    },
    getSteps: (input, context) => {
      const { control1, control2, control3, control4, rule } = input as GuideInput
      return getGuideSteps({ touch: context.touch, keys: { 1: control1, 2: control2, 3: control3, 4: control4 }, rule, party: partyOf(context) })
    },
    // Over the board, the first time a match starts (useMatchControls, or Snake's PlayScreen, holds it)
    atStart: true
  }
}
