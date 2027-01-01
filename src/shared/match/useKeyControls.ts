import { useKeyEvents } from '@tastic/input/keys'

import { resolveKeyAction } from '@/shared/match/keyControls'
import type { Direction, KeyScheme, Player, PlayerMap } from '@/shared/match/types'

export interface KeyControls {
  enabled: boolean
  // The people. A CPU's seat keeps a scheme it isn't using, and its keys do nothing.
  humanPlayers: readonly Player[]
  keyScheme: PlayerMap<KeyScheme>
  onTurn: (player: Player, direction: Direction) => void
  onActivate: (player: Player) => void
}

// Steering with the keyboard, in all four games: on the web, and in the iOS app on a Mac or with a keyboard
// attached (@tastic/input/keys). keyControls.ts is the one key map. Always live, touch-first screen or not:
// only the loadout's picker and the key hints are left off one, since a tablet can have a keyboard too.
export function useKeyControls({ enabled, humanPlayers, keyScheme, onTurn, onActivate }: KeyControls): void {
  useKeyEvents({
    enabled,
    onKeyDown: (event) => {
      const action = resolveKeyAction(event, keyScheme, humanPlayers)
      if (!action) return
      event.preventDefault()
      if (action.kind === 'activate') onActivate(action.player)
      else onTurn(action.player, action.direction)
    }
  })
}
