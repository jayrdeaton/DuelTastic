import { type MenuOption, SectionedDropdown } from '@tastic/hud'
import type { GameLoadout, LoadoutOptionsProps, RoundMode } from '@tastic/shell'
import { useCallback, useMemo } from 'react'

import { sharedArenaOptions } from '@/shared/match/arenaOptions'
import { useBigScreenParty } from '@/shared/match/boardFit'
import { FULL_SCREEN_OPTION, GRID_SIZE_OPTIONS as SHARED_GRID_SIZE_OPTIONS, LoadoutOptionsRow, pickRandom, SPEED_OPTIONS as SHARED_SPEED_OPTIONS, useKeySchemeControl } from '@/shared/match/loadout'

import { SNAKE_CPU_DIFFICULTY_NAMES, SNAKE_POWERUP_ALL_TYPES, SNAKE_POWERUP_ICONS } from './constants/snake'
import { DEFAULT_SETTINGS, playerSettings } from './settings'
import type { Settings, SnakeArenaVariant, SnakeGridSizeTier, SnakeId, SnakePowerupType, SnakeSpeedTier } from './types'
import type { CpuDifficulty } from './utils/snakeAi'

// Snake-flavored escalation, matching Trap's Drone/Bot/Mainframe convention in reptile
// language: "Garter" (a famously harmless beginner snake), "Rattler" (a real pit-viper threat),
// "King Cobra" (the world's longest venomous snake, the final boss). Display only: the saved value
// stays easy/normal/hard. Solo is seat 2's Nobody, not a difficulty.
const CPU_DIFFICULTY_OPTIONS: MenuOption<CpuDifficulty>[] = [
  { value: 'easy', label: SNAKE_CPU_DIFFICULTY_NAMES.easy, icon: 'emoticon-happy-outline' },
  { value: 'normal', label: SNAKE_CPU_DIFFICULTY_NAMES.normal, icon: 'emoticon-neutral-outline' },
  { value: 'hard', label: SNAKE_CPU_DIFFICULTY_NAMES.hard, icon: 'emoticon-devil-outline' }
]

// Beside Full Screen (shared) in one multi-select section of the board menu, under the layouts: presence in
// the section's value array is each toggle's state. Pac-Man's own glyph for screen wrap.
const WRAP_EDGES_OPTION: MenuOption<'wrapEdges'> = { value: 'wrapEdges', label: 'Wrap Edges', icon: 'pac-man' }

// The board's static layout (see utils/arenas.ts for what each builds).
const ARENA_OPTIONS: MenuOption<SnakeArenaVariant>[] = sharedArenaOptions<SnakeArenaVariant>('snake')

// Shared pack icon language for grid size, to keep equivalent settings visually consistent across
// modes while Snake keeps its own setting values.
const GRID_SIZE_OPTIONS: MenuOption<SnakeGridSizeTier>[] = SHARED_GRID_SIZE_OPTIONS.map((option) => ({ ...option, value: option.value as SnakeGridSizeTier }))

// Shared pack icon language for speed, for the same cross-mode consistency as grid size.
const SPEED_OPTIONS: MenuOption<SnakeSpeedTier>[] = SHARED_SPEED_OPTIONS.map((option) => ({ ...option, value: option.value as SnakeSpeedTier }))

// The same icons and order as the held badge and the on-board glyph (constants/snake.ts).
const POWERUP_LABELS: Record<SnakePowerupType, string> = { sidewind: 'Sidewind', coldblood: 'Coldblood', scales: 'Scales', constrict: 'Constrict', mesmerize: 'Mesmerize', frenzy: 'Frenzy' }
// `other` is who the ones aimed at someone else hit.
function powerupOptions(other: string): MenuOption<SnakePowerupType>[] {
  const descriptions: Record<SnakePowerupType, string> = {
    sidewind: 'Boosts your speed',
    coldblood: `Freezes ${other}`,
    scales: 'Ride through bodies and walls',
    constrict: `Cuts ${other}'s body`,
    mesmerize: `Reverses ${other}'s controls`,
    frenzy: `Forces ${other} to boost`
  }
  return SNAKE_POWERUP_ALL_TYPES.map((type) => ({ value: type, label: POWERUP_LABELS[type], description: descriptions[type], icon: SNAKE_POWERUP_ICONS[type] }))
}

const POWERUP_OPTIONS = powerupOptions('your opponent')
// In a party one aimed at someone else hits the nearest snake.
const PARTY_POWERUP_OPTIONS = powerupOptions('the nearest opponent')

const OPTION_IDS = ['snakeBoard', 'snakeGridSize', 'snakeSpeed', 'snakePowerups']

// Snake's part of the shared loadout (@tastic/shell's LoadoutScreen): its board (layout, Full
// Screen, Wrap Edges), cell size, speed and powerups, each seat's controls on desktop web, and the
// CPU's difficulty.
export function useLoadout(mode: RoundMode, humanSeats: readonly SnakeId[]): GameLoadout {
  // Seat 1's player's own setup, and each seat's player's controls (settings.ts).
  const { settings, setSettings } = playerSettings.useSettings()
  // Which Full Screen the round goes by.
  const bigScreenParty = useBigScreenParty(mode)
  const fullScreen = bigScreenParty ? settings.partyFullScreen : settings.fullScreen
  const fullScreenPatch = useCallback((on: boolean) => (bigScreenParty ? { partyFullScreen: on } : { fullScreen: on }), [bigScreenParty])
  const powerups = mode === 'party' ? PARTY_POWERUP_OPTIONS : POWERUP_OPTIONS

  // Everything the options row shows but Full Screen: it's how the board fits the screen, a
  // preference a player wouldn't want flipped on every shuffle.
  const randomize = useCallback(() => {
    setSettings({
      wrapEdges: Math.random() < 0.5,
      arenaVariant: pickRandom(ARENA_OPTIONS),
      gridSizeTier: pickRandom(GRID_SIZE_OPTIONS),
      speedTier: pickRandom(SPEED_OPTIONS),
      enabledPowerups: SNAKE_POWERUP_ALL_TYPES.filter(() => Math.random() < 0.5)
    })
  }, [setSettings])

  const reset = useCallback(() => {
    setSettings({
      fullScreen: DEFAULT_SETTINGS.fullScreen,
      partyFullScreen: DEFAULT_SETTINGS.partyFullScreen,
      wrapEdges: DEFAULT_SETTINGS.wrapEdges,
      arenaVariant: DEFAULT_SETTINGS.arenaVariant,
      gridSizeTier: DEFAULT_SETTINGS.gridSizeTier,
      speedTier: DEFAULT_SETTINGS.speedTier,
      enabledPowerups: DEFAULT_SETTINGS.enabledPowerups
    })
  }, [setSettings])

  const options = useCallback(
    ({ host, accentColor, mutedColor, onAccentColor, dark, onRandomize, onReset, compact }: LoadoutOptionsProps) => {
      const look = { accentColor, mutedColor, onAccentColor, dark }
      return (
        <LoadoutOptionsRow ids={OPTION_IDS} host={host} onRandomize={onRandomize} onReset={onReset} dark={dark} compact={compact}>
          {/* Board first, size second, as in every game's loadout. */}
          <SectionedDropdown
            id='snakeBoard'
            host={host}
            icon='crop-square'
            accessibilityLabel='Board'
            sections={[
              { kind: 'single', id: 'arenaVariant', options: ARENA_OPTIONS, value: settings.arenaVariant, onChange: (arenaVariant) => setSettings({ arenaVariant }) },
              {
                kind: 'multi',
                id: 'boardToggles',
                options: [FULL_SCREEN_OPTION, WRAP_EDGES_OPTION],
                value: [...(fullScreen ? [FULL_SCREEN_OPTION.value] : []), ...(settings.wrapEdges ? [WRAP_EDGES_OPTION.value] : [])],
                onChange: (value) => setSettings({ ...fullScreenPatch(value.includes(FULL_SCREEN_OPTION.value)), wrapEdges: value.includes(WRAP_EDGES_OPTION.value) })
              }
            ]}
            {...look}
          />
          <SectionedDropdown id='snakeGridSize' host={host} icon='grid' accessibilityLabel='Grid size' sections={[{ kind: 'single', id: 'gridSize', options: GRID_SIZE_OPTIONS, value: settings.gridSizeTier, onChange: (gridSizeTier) => setSettings({ gridSizeTier }) }]} {...look} />
          <SectionedDropdown id='snakeSpeed' host={host} icon='speedometer' accessibilityLabel='Speed' sections={[{ kind: 'single', id: 'speed', options: SPEED_OPTIONS, value: settings.speedTier, onChange: (speedTier) => setSettings({ speedTier }) }]} {...look} />
          <SectionedDropdown id='snakePowerups' host={host} icon='flash' accessibilityLabel={`Powerups ${settings.enabledPowerups.length > 0 ? 'on' : 'off'}`} title='Powerups' sections={[{ kind: 'multi', id: 'powerups', options: powerups, value: settings.enabledPowerups, onChange: (enabledPowerups) => setSettings({ enabledPowerups }), allClear: true }]} {...look} />
        </LoadoutOptionsRow>
      )
    },
    [settings, setSettings, powerups, fullScreen, fullScreenPatch]
  )

  const setControlScheme = useCallback((controlScheme: Settings['controlScheme']) => setSettings({ controlScheme }), [setSettings])
  const seatControl = useKeySchemeControl(settings.controlScheme, setControlScheme, humanSeats)

  const cpuDifficulty = useMemo(() => ({ value: settings.cpuDifficulty, options: CPU_DIFFICULTY_OPTIONS, onChange: (value: string) => setSettings({ cpuDifficulty: value as CpuDifficulty }) }), [settings.cpuDifficulty, setSettings])

  return { roundSettings: settings, options, optionIds: OPTION_IDS, randomize, reset, seatControl, partySeatControl: seatControl, cpuDifficulty }
}
