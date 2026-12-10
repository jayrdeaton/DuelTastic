import { useAutoPaperTheme } from '@rific/auto-paper'
import { broadcastDeviceUnlocks } from '@tastic/achievements'
import { computeContentBounds } from '@tastic/core'
import { useActiveRound, useAtComputer, usePartySeatColors, useProfiles } from '@tastic/shell'
import { type ComponentType, useCallback, useMemo, useRef, useState } from 'react'
import { LayoutChangeEvent, StyleSheet, useWindowDimensions, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import type { RoundContext } from '@/shared/duelStats/statsEngine'
import type { AchievementDefinition } from '@/shared/duelStats/types'
import { useBigScreenParty } from '@/shared/match/boardFit'
import { DESKTOP_CHIP_BAND, MAX_BOARD_CONTENT_WIDTH } from '@/shared/match/constants'
import { GameMotion } from '@/shared/match/GameMotion'
import { type CpuDifficulty, cpuSeatsFor, type GameMode, type OrientationMode, type Player, type PlayerMap, type RoundOutcome, TWO_SEATS } from '@/shared/match/types'
import { useFinishPartyRound } from '@/shared/partyStats'
import { SEAT_TOAST_STACKS, useUnlockToasts } from '@/shared/useUnlockToasts'

// A stable, referentially-constant all-zero insets object - see safeAreaInsetsPx's own comment
// below for why the board passes this instead of the device's real insets whenever it isn't
// actually bleeding under them.
const ZERO_INSETS = { top: 0, right: 0, bottom: 0, left: 0 }

// What a game's round component is handed (Trap's GameRound, TurfRound, TagRound).
export interface MatchRoundProps<S> {
  // The board's one-time DESIGN measurement - read once, at mount (a round component freezes it
  // with a lazy useState), the size the grid itself is built from. It never changes for the life of
  // the round: the cols/rows a round plays out on can't change without invalidating every cell
  // already laid down in that coordinate space, so a side shouldn't swap out from under a player
  // mid-round just because the phone got bumped or picked up. The next round is built on the window's
  // size then (onNextRound). The floating dialogs live in
  // MatchOverlays, the board's sibling, so their live rotation tracking never re-renders the board.
  width: number
  height: number
  // The SAME container's current LIVE measurement - deliberately NOT frozen, so the round can scale
  // the board as one rigid unit (boardStyle) as the window
  // resizes or the gutter changes, without the frozen grid ever finding out anything changed.
  liveWidth: number
  liveHeight: number
  // Whether the board runs to every edge of the screen, for boardStyle: a big screen's party in Full Screen.
  fills: boolean
  // The device's real safe-area insets in px, but ONLY when the round is actually bleeding under
  // them (Full Screen) - all-zero otherwise, since the board's own pixel container
  // already stops short of the inset then. A game keeps pickups out of cells a notch, Dynamic
  // Island, home indicator or speaker cutout would hide.
  safeAreaInsetsPx: { top: number; right: number; bottom: number; left: number }
  settings: S
  gameMode: GameMode
  // Every seat in the round, the CPU's included: two, or a party's three or four.
  seats: readonly Player[]
  // The ones the CPU has, and the ones a person steers. All three stay the same arrays for the match.
  cpuSeats: readonly Player[]
  humanPlayers: readonly Player[]
  colors: PlayerMap<string>
  // The powerup boxes' color: the theme's tertiary, and its text color in a party round, since the tertiary
  // is worked out from seats 1 and 2 and can land on seat 3's or 4's.
  pickupColor: string
  // Seat -> saved profile name, only for seats that had one selected when the round was committed.
  profileNames: Partial<Record<Player, string>>
  // Always 'faceToFace' - see MatchScreen's own comment on why the board never uses 'sideBySide'.
  orientationMode: OrientationMode
  // Meaningless alongside a permanently-'faceToFace' orientationMode - see MatchScreen.
  p1OnRight: boolean
  // Owned by MatchScreen, not the round, so the match's record survives whatever the round does.
  roundHistory: RoundOutcome[]
  // Reports a just-finished round upward instead of the round tracking its own history.
  onRoundOutcome: (outcome: RoundOutcome) => void
  // Reports that play has begun: from here on the round keeps its board's size (see designSize below).
  onBegin: () => void
  // Play Again, agreed: plays the round's own rematch, or the next round on a board built for the window's
  // size now when that has changed (MatchScreen's nextRound).
  onNextRound: (rematch: () => void) => void
}

// What every game's settings carry for the frame: the CPU's difficulty (for the stats) and, where
// the game has one, Trap's Full Screen option.
interface MatchSettings {
  cpuDifficulty: CpuDifficulty
  extendIntoSafeArea?: boolean
  // The same for a party on a big screen (useBigScreenParty), which goes by this instead.
  partyFullScreen?: boolean
}

interface MatchScreenProps<S extends MatchSettings> {
  gameId: string
  // What a play screen reached without a committed round (a direct link, a web reload) plays.
  defaults: S
  Round: ComponentType<MatchRoundProps<S>>
  // The game's stats (see shared/duelStats): records one finished round and returns its unlocks.
  recordRoundOutcome: (outcome: RoundOutcome, context: RoundContext) => { device: AchievementDefinition[]; profiles: Partial<Record<Player, AchievementDefinition[]>> }
}

// Every game's play screen: the round the loadout committed (frozen at mount, so a settings change
// mid-match only affects the next match), the board area measured once, the match's record, and
// what a finished round does to the game's stats and the players' unlock toasts. The game's own
// round component runs the game itself, with the shared match flow (useMatchFlow, MatchOverlays).
export function MatchScreen<S extends MatchSettings>({ gameId, defaults, Round, recordRoundOutcome }: MatchScreenProps<S>) {
  // Committed once by the loadout when every human player readied up (see the shell's
  // liveplaySlice.ts and useActiveRound), and frozen here at mount.
  const activeRound = useActiveRound(gameId, defaults, true)
  const [{ settings, gameMode, seats, cpuSeats, humanPlayers }] = useState(() => {
    const { mode, settings } = activeRound
    const gameMode: GameMode = mode === 'solo' ? 'vsCpu' : mode
    const seats: readonly Player[] = activeRound.seats ?? TWO_SEATS
    const cpuSeats = cpuSeatsFor(gameMode, activeRound.cpuSeats)
    return { settings, gameMode, seats, cpuSeats, humanPlayers: seats.filter((seat) => !cpuSeats.includes(seat)) }
  })
  const party = gameMode === 'party'

  // The board itself always uses the SAME split, whatever the window's shape - 'faceToFace' (P1
  // near/bottom, P2 far/top, moving toward each other along the tall axis), never 'sideBySide'. This
  // isn't a frozen live reading, it's a fixed constant: a wide window (a landscape iPad, a desktop
  // browser) centers the same tall board. Only the loadout sits side by side in a wide browser window
  // (these games' sideBySideWhenWide is LOADOUT_SIDE_BY_SIDE_WHEN_WIDE), as the match's cards do. p1OnRight is meaningless alongside a permanently-'faceToFace' mode, so it's just a fixed
  // placeholder. Where the dialogs and countdown sit for each seat: see MatchOverlays.
  const [orientationMode] = useState<OrientationMode>('faceToFace')
  const [p1OnRight] = useState(true)

  const insets = useSafeAreaInsets()
  const { width: windowWidth, height: windowHeight } = useWindowDimensions()
  // A party round's board fills the window: four people need every bit of it.
  const gutterWidth = party ? 0 : computeContentBounds(windowWidth, MAX_BOARD_CONTENT_WIDTH).gutterWidth
  // Settled at mount: a window that loses the room mid-match scales the board it has.
  const bigScreenNow = useBigScreenParty(gameMode)
  const [bigScreenParty] = useState(bigScreenNow)
  const fills = bigScreenParty && settings.partyFullScreen === true
  const fullBleed = bigScreenParty ? fills : settings.extendIntoSafeArea === true
  // At a computer (the shell's useAtComputer) the back and settings chips stay up through play, in boardArea's top corners
  // (MatchOverlays), so there boardArea spans the whole safe area (the chips land in the page's own
  // corners, where the loadout's are) and is padded in to the board, which keeps at least a
  // DESKTOP_CHIP_BAND clear down each side for them, taken out of the gutter when the window has one.
  // boardSideInset is how far the board sits from the safe area's side edges (the window's, full
  // bleed); boardPadding is how much of that is boardArea's padding rather than its position.
  const atComputer = useAtComputer()
  const chipBand = atComputer ? DESKTOP_CHIP_BAND : 0
  const boardSideInset = fullBleed ? chipBand : Math.max(gutterWidth, chipBand)
  const boardPadding = atComputer ? boardSideInset : 0
  const { colors: themeColors, dark } = useAutoPaperTheme()
  // Seats 1 and 2 are the theme's two colors, and a party's other seats their own.
  const { colors: seatColors } = usePartySeatColors(seats, cpuSeats)
  const { 3: third, 4: fourth } = seatColors
  const colors = useMemo<PlayerMap<string>>(() => ({ 1: themeColors.primary, 2: themeColors.secondary, ...(third && { 3: third }), ...(fourth && { 4: fourth }) }), [themeColors.primary, themeColors.secondary, third, fourth])
  const pickupColor = party ? themeColors.onSurface : themeColors.tertiary

  // Resolved once at mount from whichever profile each seat had selected, like `settings` above: a
  // saved profile edited or deleted from another still-mounted screen shouldn't alter a round
  // already underway. Only a person's seat counts: against the CPU, a profile left in seat 2 from an
  // earlier 2 Player match would otherwise collect the CPU's results.
  const { profiles: savedProfiles, lastSelected } = useProfiles()
  const [profileIds] = useState<Partial<Record<Player, string>>>(() => {
    const ids: Partial<Record<Player, string>> = {}
    for (const seat of humanPlayers) {
      const profile = savedProfiles.find((p) => p.id === lastSelected[seat])
      if (profile) ids[seat] = profile.id
    }
    return ids
  })
  const [profileNames] = useState<Partial<Record<Player, string>>>(() => {
    const names: Partial<Record<Player, string>> = {}
    for (const seat of humanPlayers) {
      const profile = savedProfiles.find((p) => p.id === lastSelected[seat])
      if (profile) names[seat] = profile.name
    }
    return names
  })

  // Chronological record of each round's outcome this match, oldest first.
  const [roundHistory, setRoundHistory] = useState<RoundOutcome[]>([])
  // Each unlocked achievement gets its own tier-colored, tier-iconed toast, named for its seat's
  // profile (see useUnlockToasts).
  const showUnlockToasts = useUnlockToasts()
  const finishPartyRound = useFinishPartyRound()
  const handleRoundOutcome = useCallback(
    (outcome: RoundOutcome) => {
      setRoundHistory((history) => [...history, outcome])
      // A party round leaves the game's own stats and achievements alone, and counts in the pack's.
      if (gameMode === 'party') {
        finishPartyRound({ gameId, outcome, seatCount: seats.length, humanPlayers, profileIds, profileNames })
        return
      }
      const result = recordRoundOutcome(outcome, { gameMode, cpuDifficulty: settings.cpuDifficulty, colors, profileIds })
      // Each human seat's own unlocks plus the device-wide ones that are really that seat's (all of
      // them for a guest, only scope: 'device' ones for a profile; see @tastic/achievements'
      // broadcastDeviceUnlocks). In 2 Player the device-wide ones go to the round's winner only, both
      // seats on a draw (audit F037).
      const winners = gameMode === 'twoPlayer' && outcome.type === 'win' ? [outcome.winner] : undefined
      const seatUnlocks = broadcastDeviceUnlocks([...humanPlayers], result.profiles, result.device, profileIds, { winners })

      // Against the CPU only seat 1 is human, so its unlocks go on the app's screen-fixed toast. In 2
      // Player both seats are, face to face, so each seat's go to its own Toaster, in its half of the
      // board and turned to face it (MatchOverlays' SeatToasters), the way its own round card is.
      showUnlockToasts(seatUnlocks, humanPlayers, profileNames, gameMode === 'twoPlayer' ? SEAT_TOAST_STACKS : undefined)
    },
    [recordRoundOutcome, finishPartyRound, gameId, gameMode, seats, humanPlayers, settings.cpuDifficulty, colors, profileIds, profileNames, showUnlockToasts]
  )

  // The board area's edge IS the wall. Bounded to exactly the safe area by default plus a
  // @tastic/core gutter (gutterWidth above) on anything wider than MAX_BOARD_CONTENT_WIDTH, so the
  // wall always sits somewhere a player can see and reach AND the arena never stretches into an
  // unplayably wide, short rectangle on a maximized desktop-web window; Full Screen (fullBleed)
  // opts into bleeding the board all the way to the physical screen edge instead. This container's
  // own bounds track the window on every render; designSize below is the frozen ONE-TIME
  // measurement the round's grid is built from, while liveWidth/liveHeight (further below) are what
  // the round scales the board to.
  const [designSize, setDesignSize] = useState<{ width: number; height: number } | null>(null)
  // Measured again until play begins: the status bar hides as the screen opens, which gives an iPad about
  // 20pt more to play on. A board measured before that kept the old size in the middle of the new area, its
  // walls short of the players' zones (Jay, 2026-11-30). The round is keyed by its size, so it and its
  // countdown start over on the new one.
  const begunRef = useRef(false)
  const onBegin = useCallback(() => {
    begunRef.current = true
  }, [])
  const onBoardLayout = useCallback(
    (e: LayoutChangeEvent) => {
      // Captured eagerly, not read off `e` inside the updater below - React can invoke a functional
      // setState updater more than once, and by a second call React Native's synthetic
      // LayoutChangeEvent may already be recycled, leaving e.nativeEvent null.
      // The board gets boardArea's content box: its measured size less the padding.
      const { width, height } = e.nativeEvent.layout
      const size = { width: width - 2 * boardPadding, height }
      if (begunRef.current) return
      setDesignSize((prev) => (prev && prev.width === size.width && prev.height === size.height ? prev : size))
    },
    [boardPadding]
  )

  const bg = dark ? '#000000' : '#FFFFFF'

  // The container's LIVE content box, as plain numbers - the same arithmetic boardArea's own style
  // below expresses, computed directly rather than measured by a second onLayout: on react-native-
  // web, onLayout doesn't reliably re-fire on a bare window resize when boardArea's style object
  // never changes (the full-bleed case), so a measured live size could stay stuck.
  const liveWidth = fullBleed ? windowWidth - 2 * boardSideInset : windowWidth - insets.left - insets.right - 2 * boardSideInset
  const liveHeight = fullBleed ? windowHeight : windowHeight - insets.top - insets.bottom
  const safeAreaInsetsPx = fullBleed ? insets : ZERO_INSETS

  // Play Again plays the next round on the window's size now: a window made wider or narrower during a match
  // gets a board built to fill it from the next round on (Jay, 2026-12-10), as Snake's next game does. Until
  // then the round's board scales to fit, keeping its shape, so a wider window can't add columns mid-round. A
  // new size is a new round of its own (the Round's key), countdown and all; the same size is the round's
  // own rematch.
  const nextRound = useCallback(
    (rematch: () => void) => {
      if (designSize && Math.abs(designSize.width - liveWidth) < 1 && Math.abs(designSize.height - liveHeight) < 1) rematch()
      else setDesignSize({ width: liveWidth, height: liveHeight })
    },
    [designSize, liveWidth, liveHeight]
  )

  return (
    <View style={[styles.root, { backgroundColor: bg }]}>
      <GameMotion />
      {/* The OS status bar is hidden on the play screen (RootLayout's PLAY_OPTIONS), for the whole
      match, whether or not the board is bleeding under the safe area. */}
      <View testID='board-area' style={[styles.boardArea, fullBleed ? styles.boardAreaFullBleed : { top: insets.top, bottom: insets.bottom, left: insets.left + boardSideInset - boardPadding, right: insets.right + boardSideInset - boardPadding }, { paddingHorizontal: boardPadding }]} onLayout={onBoardLayout}>
        {designSize && <Round key={`${designSize.width}x${designSize.height}`} width={designSize.width} height={designSize.height} liveWidth={liveWidth} liveHeight={liveHeight} fills={fills} safeAreaInsetsPx={safeAreaInsetsPx} settings={settings} gameMode={gameMode} seats={seats} cpuSeats={cpuSeats} humanPlayers={humanPlayers} colors={colors} pickupColor={pickupColor} profileNames={profileNames} orientationMode={orientationMode} p1OnRight={p1OnRight} roundHistory={roundHistory} onRoundOutcome={handleRoundOutcome} onBegin={onBegin} onNextRound={nextRound} />}
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  // alignItems/justifyContent center the design-resolution board inside these live bounds - the
  // overlays' own children are all position:'absolute', laid out against the padding box, so on
  // desktop web (see boardPadding) they span the whole safe area, the chips in its corners, while the
  // board is centered in the content box between.
  boardArea: { alignItems: 'center', justifyContent: 'center', overflow: 'hidden', position: 'absolute' },
  boardAreaFullBleed: { bottom: 0, left: 0, right: 0, top: 0 },
  root: { flex: 1 }
})
