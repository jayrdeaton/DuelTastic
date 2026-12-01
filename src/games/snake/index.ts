import type { GameDefinition } from '@tastic/shell'

import { partyOf } from '@/shared/match/guideCards'

import { GameIcon } from './components/GameIcon'
import { getGuideSteps, GUIDE_VERSION, guideActions, guideReducer, selectGuideVersionSeen } from './guide'
import PlayScreen from './PlayScreen'
import { playerSettings } from './settings'
import { snakeStats } from './stats'
import type { ControlScheme } from './types'
import { useLoadout } from './useLoadout'

// What Snake's How to Play cards are built from (see getGuideSteps), flat for the guide's shallow
// compare.
interface GuideInput {
  control1: ControlScheme
  control2: ControlScheme
  control3: ControlScheme | undefined
  control4: ControlScheme | undefined
}

// Snake, from its own app (the Snake repo) into DuelTastic. Its store keys are its own
// (snakeSettings, snakeControls, snakeAchievements, snakeGuide).
export const snake: GameDefinition = {
  id: 'snake',
  title: 'Snake',
  blurb: 'The arcade classic. Eat, grow, and keep off the walls.',
  icon: GameIcon,
  // 'nobody' is Solo: one snake, scored, the run ending on the first crash.
  seatTwo: ['cpu', 'person', 'nobody'],
  maxPlayers: 4,
  partyCpus: true,
  // 2 Player splits side by side at a computer, and on a phone or tablet by the window's shape (see
  // useSeatSplit): face to face in a tall one, snake 1 at the bottom (a phone, always portrait), side by
  // side in a wide one (a landscape iPad). The loadout follows it.
  sideBySideAtComputer: true,
  sideBySideWhenWide: true,
  reducers: { ...playerSettings.reducers, ...snakeStats.reducers, snakeGuide: guideReducer },
  Provider: snakeStats.Provider,
  useLoadout,
  PlayScreen,
  StatsSections: snakeStats.StatsSections,
  AchievementList: snakeStats.AchievementList,
  resetStats: snakeStats.actions.reset,
  guide: {
    version: GUIDE_VERSION,
    selectVersionSeen: (state) => selectGuideVersionSeen(state),
    markSeen: guideActions.markSeen,
    selectInput: (state): GuideInput => {
      const s = playerSettings.select(state)
      return { control1: s.controlScheme[1], control2: s.controlScheme[2], control3: s.controlScheme[3], control4: s.controlScheme[4] }
    },
    getSteps: (input, context) => {
      const { control1, control2, control3, control4 } = input as GuideInput
      return getGuideSteps({ touch: context.touch, controls: { 1: control1, 2: control2, 3: control3, 4: control4 }, party: partyOf(context) })
    },
    // Over the board, the first time a match starts (useMatchControls, or Snake's PlayScreen, holds it)
    atStart: true
  }
}
