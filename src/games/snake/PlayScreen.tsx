import { useAutoPaperTheme } from '@rific/auto-paper'
import { useKeepAwake } from '@rific/core'
import { useVibration } from '@rific/feedback-press'
import { useToast } from '@rific/toaster'
import { broadcastDeviceUnlocks, resultFor } from '@tastic/achievements'
import { computeContentBounds, useBackgroundPause, useSettledWindowDimensions } from '@tastic/core'
import { computeGridSize } from '@tastic/grid'
import { ConfirmDialog, useQuitConfirmation } from '@tastic/hud'
import { liveplayActions, MatchChips, safeBack, SettingsDialog, useActiveRound, useAtComputer, useBackBlock, useGuideCovering, usePartySeatColors, useProfiles } from '@tastic/shell'
import { needsSharedNeutralZone } from '@tastic/split-screen'
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { StyleSheet, View } from 'react-native'
import { Text } from 'react-native-paper'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { useDispatch } from 'react-redux'

import { boardStyle, drawnSize, useBigScreenParty } from '@/shared/match/boardFit'
import { BoardFrame } from '@/shared/match/BoardFrame'
import { DESKTOP_CHIP_BAND } from '@/shared/match/constants'
import { GameMotion } from '@/shared/match/GameMotion'
import { OutBanners } from '@/shared/match/OutBanners'
import { headAt, Readouts } from '@/shared/match/Readout'
import { seatAreasShown } from '@/shared/match/seatAreas'
import { seatToastSpots } from '@/shared/match/seatToastSpots'
import { cpuSeatsFor, TWO_SEATS } from '@/shared/match/types'
import { useFinishPartyRound } from '@/shared/partyStats'
import { SeatToasters } from '@/shared/SeatToasters'
import { useGameSound } from '@/shared/useGameSound'
import { SEAT_TOAST_STACKS, useUnlockToasts } from '@/shared/useUnlockToasts'

import { GameOverDialog, type GameOverOutcome, type GameOverSeatResult, type PartySeatResult } from './components/GameOverDialog'
import KeyboardInputLayer from './components/KeyboardInputLayer'
import OnboardingOverlay from './components/OnboardingOverlay'
import { SnakeBoard } from './components/SnakeBoard'
import TouchInputLayer from './components/TouchInputLayer'
import { MAX_BOARD_CONTENT_WIDTH, SNAKE_CELL_PX, SNAKE_GAME_OVER_DIALOG_HOLD_MS, SNAKE_POWERUP_ICONS, snakeDeathFadeMs } from './constants/snake'
import { SNAKE_SOUNDS } from './constants/sounds'
import { usePartySeats } from './hooks/usePartySeats'
import { useSeatSplit } from './hooks/useSeatSplit'
import { SnakeRoundMode, useSnakeState } from './hooks/useSnakeState'
import { DEFAULT_SETTINGS } from './settings'
import { snakeStats } from './stats'
import { Direction, GamePhase, PlayerMap, ProfileStats, SnakeCount, SnakeId, SnakePowerupType, SnakeRoundSettings } from './types'
import type { SeatRoundOutcome } from './utils/statsEngine'
import { DEFAULT_PROFILE_STATS } from './utils/statsValidation'

// A stable, referentially-constant all-zero insets object - see safeAreaInsetsPx's own comment
// below for why this is passed instead of the device's real insets whenever the board isn't
// actually bleeding under them.
const ZERO_INSETS = { top: 0, right: 0, bottom: 0, left: 0 }
// Solo's one seat, and the only one with a person against the CPU.
const SOLO_SEATS: readonly SnakeId[] = [1]
const NO_SEATS: readonly SnakeId[] = []

interface CommittedRound {
  mode: SnakeRoundMode
  settings: typeof DEFAULT_SETTINGS
  // Every seat in the round, the CPU's included.
  seats: readonly SnakeId[]
  // The ones the CPU has, and the ones a person steers.
  cpuSeats: readonly SnakeId[]
  humanPlayers: readonly SnakeId[]
}

// Snake's play screen. The round the loadout committed (seat 2's Nobody is Solo, the CPU Vs CPU, a
// person 2 Player, three or four players a party), frozen at mount like every game's, so a settings
// change made mid-match (the loadout stays mounted under this screen) only affects the next match. A
// direct link or a web reload, with nothing committed, plays the defaults against the CPU.
export default function PlayScreen() {
  const activeRound = useActiveRound('snake', DEFAULT_SETTINGS, true)
  // The seats stay the same arrays for the whole match, so a tick never hands the memoized input layers new ones.
  const [{ mode, settings: activeRoundSettings, seats, cpuSeats, humanPlayers }] = useState<CommittedRound>(() => {
    const { mode, settings, seats = mode === 'solo' ? SOLO_SEATS : TWO_SEATS } = activeRound
    const cpuSeats = mode === 'solo' ? NO_SEATS : cpuSeatsFor(mode, activeRound.cpuSeats)
    return { mode, settings, seats, cpuSeats, humanPlayers: seats.filter((seat) => !cpuSeats.includes(seat)) }
  })
  const party = mode === 'party'

  // Each snake is its seat's color: the shell paints the theme's primary and secondary in the two
  // seats' colors (the seat button's pick, or the profile's own), the same as every game's pieces, and
  // a party's other seats have their own.
  const { colors: themeColors, dark } = useAutoPaperTheme()
  const { colors: partyColors } = usePartySeatColors(seats, cpuSeats)
  const colors = usePartySeats([partyColors[3], partyColors[4]], [themeColors.primary, themeColors.secondary])

  const { width, height } = useSettledWindowDimensions()
  // A party on a big screen goes by a Full Screen of its own (useBigScreenParty), settled at mount.
  const bigScreenNow = useBigScreenParty(mode)
  const [bigScreenParty] = useState(bigScreenNow)
  const fills = bigScreenParty && activeRoundSettings.partyFullScreen
  const fullScreen = bigScreenParty ? fills : activeRoundSettings.fullScreen
  // Resolved once here (not inside the computeGridSize useMemo below) since designWidth/
  // designHeight and the cellPx prop passed to SnakeBoard both need the same resolved pixel size
  // too - see constants/snake.ts's own SNAKE_CELL_PX comment for what each tier actually means.
  const gridSizeTier = activeRoundSettings.gridSizeTier
  const cellPx = SNAKE_CELL_PX[gridSizeTier]
  const insets = useSafeAreaInsets()
  // At a computer (the shell's useAtComputer) the chips stay up in the page's top corners for the
  // whole match, so there's always a way out or into Settings; either dialog pauses play (see `paused`
  // below). On a phone or tablet they only show before and after a round.
  const atComputer = useAtComputer()
  // A party's board fills the window: four people need every bit of it. But for a band down each side of
  // it at a computer, where the chips and everyone's readouts are (Readout.tsx) - boardArea's padding, as in
  // the shared MatchScreen, so the readouts sit in the page's own corners.
  const gutterWidth = party ? 0 : computeContentBounds(width, MAX_BOARD_CONTENT_WIDTH).gutterWidth
  const chipBand = party && atComputer ? DESKTOP_CHIP_BAND : 0
  // The AVAILABLE width/height computeGridSize sizes the grid from - not just a visual crop applied
  // after the fact, so a wide desktop-web window genuinely gets a narrower board (fewer columns) and
  // a device's notch/status bar/home indicator genuinely gets a shorter one (fewer rows), instead of
  // a merely letterboxed view of a bigger one. Mirrors Trap's own Full Screen/extendIntoSafeArea
  // setting, which also governs the actual grid a round plays on, not just its on-screen presentation:
  // width loses both the desktop-web gutter and the left/right safe-area insets, height loses the
  // top/bottom safe-area insets. Both ignored entirely once fullScreen is on, same as Trap's
  // extendIntoSafeArea bypassing its own gutter+insets. Live (not frozen) - see designWidth's own
  // comment below for how a live availableWidth/availableHeight and a frozen state.grid stay
  // reconciled across a resize instead of fighting each other.
  const availableWidth = (fullScreen ? width : width - insets.left - insets.right - 2 * gutterWidth) - 2 * chipBand
  const availableHeight = fullScreen ? height : height - insets.top - insets.bottom
  const grid = useMemo(() => computeGridSize(availableWidth, availableHeight, cellPx), [availableWidth, availableHeight, cellPx])

  const wrapEdges = activeRoundSettings.wrapEdges
  const speedTier = activeRoundSettings.speedTier
  const arenaVariant = activeRoundSettings.arenaVariant
  const enabledPowerups = activeRoundSettings.enabledPowerups
  // Every CPU's level, and only read where there is one: Solo and 2 Player never hand it to the CPU or the stats.
  const cpuDifficulty = activeRoundSettings.cpuDifficulty
  const controlScheme = activeRoundSettings.controlScheme
  const { recordRoundOutcome, stats } = snakeStats.useSnakeStats()
  const finishPartyRound = useFinishPartyRound()
  const { lastSelected, profiles } = useProfiles()
  const { clear: clearToasts } = useToast()
  const showUnlockToasts = useUnlockToasts()
  const dispatch = useDispatch()

  // Bundled once via useMemo: see types.ts's own SnakeRoundSettings comment for why this is
  // just a function-signature convenience over 4 already-read round settings, not a second
  // settings home. Memoized so useSnakeState's own retry/tick-loop callbacks (which depend on this
  // object's identity) don't churn every render, only when one of the underlying values actually
  // changes.
  const roundSettings: SnakeRoundSettings = useMemo(() => ({ wrapEdges, speedTier, arenaVariant, enabledPowerups }), [wrapEdges, speedTier, arenaVariant, enabledPowerups])

  // All-zero unless the board is actually bleeding under the real insets (fullScreen) - see
  // useSnakeState's own safeAreaInsetsPx comment for why: the non-fullScreen boardArea style below
  // already stops short of the inset on its own, so there's nothing left for food/a pickup to avoid.
  const safeAreaInsetsPx = fullScreen ? insets : ZERO_INSETS

  // useSnakeState's own outer phase (onboarding -> playing -> gameOver - see that hook's own
  // extensive comment on why this is a different, hook-layer phase from the pure engine's inner
  // state.phase) isn't part of what the hook returns; only state/turn/beginPlaying/retry/
  // tickIntervalMs are. Mirrored here instead: `localPhase` tracks exactly the same
  // onboarding<->playing transition the hook's own internal `phaseIntent` does, since both only
  // ever flip via the same two call sites (beginPlaying / retry) this screen already owns calling.
  // `state.phase` flipping to 'roundOver' (the engine's own one-way transition, driven by
  // tickSnake) still drives the rest exactly the way it does inside the hook, through `phase` below
  // useSnakeState. Declared up here, ahead of the pause hooks, because useBackgroundPause's getter
  // reads `phase`: with this state declared after that getter, the React Compiler gives up on
  // memoizing the whole screen (react-hooks/preserve-manual-memoization warns on handleBeginPlaying
  // and handleRetry).
  const [localPhase, setLocalPhase] = useState<'onboarding' | 'playing'>('onboarding')

  // Mirrors BoxHockey's/AirHockey's/Pong's/Trap's identical onBackPress + ConfirmDialog
  // pair (rendered near SettingsDialog below): only interrupts with a "Quit Match?" confirmation
  // when there's an actual score to lose (or, in a party, somebody already out of it), so backing out
  // of a still-scoreless round (onboarding, or a round that ended 0-0) exits immediately instead of
  // confirming nothing. Previously this
  // screen had no confirmation at all: its back button only ever showed during onboarding, where
  // this same zero-score case already made it a no-op. Now backed by @tastic/hud's shared
  // useQuitConfirmation (see that hook's own doc for why it owns only confirmVisible/requestBack/
  // cancelBack, not the ConfirmDialog JSX/copy itself). Called above useSnakeState, like AirHockey's,
  // because `paused` below (which useSnakeState takes) depends on confirmVisible: the getter reads
  // scores/outCount, declared further down from useSnakeState's state, only lazily, inside
  // a real requestBack() call. Once the round is over (gameOver) its stats are already recorded and
  // nothing is lost, so back exits at once, the same as the result card's own Quit.
  const [settingsOpen, setSettingsOpen] = useState(false)
  const openSettings = useCallback(() => setSettingsOpen(true), [])
  const closeSettings = useCallback(() => setSettingsOpen(false), [])
  const { confirmVisible, requestBack, cancelBack } = useQuitConfirmation(() => phase !== 'gameOver' && (Object.values(scores).some((score) => score > 0) || outCount > 0), safeBack)
  // The How to Play cards over the first game (the shell's useGuideCovering): it waits, countdown and
  // all, until they're closed.
  const guideCovering = useGuideCovering()
  // Leaving the app mid-match (home, app switch, a phone call, Control Center) latches a pause that
  // only the Paused dialog's Resume clears - see @tastic/core's useBackgroundPause. Skipped once the
  // match is over, or while a dialog already holds the pause by itself.
  const { backgroundPaused, resume } = useBackgroundPause(() => phase !== 'gameOver' && !settingsOpen && !confirmVisible && !guideCovering)
  // Keeps the screen from dimming and locking while a match is up, unless Keep Awake is off in
  // Settings (read live, so the toggle applies mid-match). Expo only does this by itself in
  // development builds, and the OS auto-lock only counts screen touches, so tilt or keyboard
  // steering, or watching the CPU, could let a release build lock mid-match. The setting and the
  // expo-keep-awake module are @rific/core's, from @tastic/shell's Providers.tsx KeepAwakeBridge.
  useKeepAwake('game')
  const paused = settingsOpen || confirmVisible || backgroundPaused || guideCovering

  const { state, turn, activate, beginPlaying, retry, tickIntervalMs } = useSnakeState(grid, mode, roundSettings, cpuDifficulty, colors, cellPx, safeAreaInsetsPx, paused, seats.length as SnakeCount, cpuSeats)
  const snakeOf = (seat: SnakeId) => state.snakes.find((s) => s.id === seat)
  // A party's seats that are out so far, the same object until another is.
  const { out } = state
  const outCount = Object.keys(out).length

  // See localPhase's own comment above.
  const phase: GamePhase = state.phase === 'roundOver' ? 'gameOver' : localPhase
  // While Quit Match? would ask, Android's back and the browser's back open it too (audit F093):
  // @tastic/shell's useBackBlock holds the route, as the pack's useMatchControls does, and handleQuit
  // (Quit Match?'s and Paused's Quit) gets past the block. The same test as the getter above, read
  // from the state that now exists.
  const handleQuit = useBackBlock(phase !== 'gameOver' && (state.snakes.some((s) => s.score > 0) || outCount > 0), requestBack)

  const handleBeginPlaying = useCallback(() => {
    beginPlaying()
    setLocalPhase('playing')
  }, [beginPlaying])

  const handleRetry = useCallback(() => {
    retry()
    setLocalPhase('onboarding')
  }, [retry])

  // The screen's size settles after it opens (the status bar hides with it, which gives an iPad about 20pt
  // more to play on), so a game nobody has begun is laid out again on the size it's got. Once begun, its
  // grid stays and boardStyle fits that to the window.
  const handleBoardLayout = () => {
    if (phase === 'onboarding' && (grid.cols !== state.grid.cols || grid.rows !== state.grid.rows)) retry()
  }

  // Each seat's current (committed) heading, straight from game state - passed down to both
  // TouchInputLayer and KeyboardInputLayer so each can gate its own turn sound/haptic on
  // isEffectiveTurn, mirroring Trap's identical currentDirections memo (and identical prop on
  // its own TouchInputLayer/TouchInputLayer.web) in its own play screen exactly - the feedback itself
  // lives in the input layers there too, not here. 'up' is an arbitrary placeholder for solo's snake 2,
  // which doesn't exist; neither input layer ever actually looks it up for a seat no
  // zone/key scheme is wired to.
  //
  // Keyed on the headings, not on state.snakes (a new array every tick), so the memoized input
  // layers only re-render on a turn (see Trap's TouchInputLayer for what a re-render costs there).
  const direction1 = snakeOf(1)?.direction ?? 'up'
  const direction2 = snakeOf(2)?.direction ?? 'up'
  const currentDirections = usePartySeats([snakeOf(3)?.direction, snakeOf(4)?.direction], [direction1, direction2])

  // A CPU's snake is never human-steered. TouchInputLayer only lays zones for humanPlayers and
  // KeyboardInputLayer only maps their keys, so nothing should report a CPU's snake here. The
  // guard stays as a backstop: the CPU splice inside useSnakeState already drives those snakes'
  // pendingDirection every tick, and a stray `turn` for one would have human input and the CPU
  // fighting over the same seat. See useSnakeState.ts's own module comment for the full
  // responsibility split this mirrors.
  const handleTurn = useCallback(
    (snakeId: SnakeId, direction: Direction) => {
      if (cpuSeats.includes(snakeId)) return
      turn(snakeId, direction)
    },
    [cpuSeats, turn]
  )

  // Hoisted above handleActivate (which needs playActivate and selection). Only the clips this screen
  // plays: the turn and countdown sounds belong to the layers that play them (constants/sounds.ts).
  const playGameOver = useGameSound(SNAKE_SOUNDS.gameOver)
  const playActivate = useGameSound(SNAKE_SOUNDS.activate)
  const playPickup = useGameSound(SNAKE_SOUNDS.pickup)
  const { notification, selection } = useVibration()

  // Same seat-gating as handleTurn above, for the identical reason: the CPU splice inside
  // useSnakeState already decides a CPU's own activation every tick, so a stray one for its snake must
  // never reach it (a backstop, as above). Only plays the
  // activate sound and haptic for a MEANINGFUL activation (the seat actually had something held): a
  // bare tap with nothing to use is silent, matching how a no-op activation already produces no
  // visible effect.
  //
  // The snakes, sound and haptic are read through a ref, so handleActivate never changes during a
  // game and the memoized input layers don't re-render every tick for it.
  const activateRef = useRef({ snakes: state.snakes, playActivate, selection })
  useEffect(() => {
    activateRef.current = { snakes: state.snakes, playActivate, selection }
  })
  const handleActivate = useCallback(
    (snakeId: SnakeId) => {
      if (cpuSeats.includes(snakeId)) return
      const { snakes, playActivate, selection } = activateRef.current
      const snake = snakes.find((s) => s.id === snakeId)
      if (snake?.alive && snake.heldPowerup) {
        playActivate()
        selection()
      }
      activate(snakeId)
    },
    [cpuSeats, activate]
  )

  // Fires once per snake the instant its heldPowerup transitions from empty to held - a board-wide
  // pickup-collection event, unlike activation, so this fires for a CPU's own collection too, not
  // just a human's. Tracked via a ref (not state) purely to detect the null->non-null edge across
  // ticks; a fresh round's snakes all start back at heldPowerup: null, so this self-heals on retry
  // without needing an explicit reset (a stale 'held' snapshot from the previous round can never
  // itself read as a fresh pickup - only a transition INTO holding something does).
  const prevHeldPowerupRef = useRef<Partial<Record<SnakeId, SnakePowerupType | null>>>({})
  useEffect(() => {
    for (const snake of state.snakes) {
      if (!prevHeldPowerupRef.current[snake.id] && snake.heldPowerup) playPickup()
      prevHeldPowerupRef.current[snake.id] = snake.heldPowerup
    }
  }, [state.snakes, playPickup])

  // Whether each seat's own controls are currently Mesmerized (see types.ts's
  // SnakeControlEffect) - both input layers invert a mesmerized seat's resolved direction before
  // calling onTurn. `false` for solo's snake 2, which doesn't exist, rather than
  // throwing on a missing lookup.
  const isMesmerized = (snake: (typeof state.snakes)[number] | undefined) => snake && snake.effects.control?.type === 'mesmerize'
  const mesmerized1 = isMesmerized(snakeOf(1)) ?? false
  const mesmerized2 = isMesmerized(snakeOf(2)) ?? false
  const controlInverted = usePartySeats([isMesmerized(snakeOf(3)), isMesmerized(snakeOf(4))], [mesmerized1, mesmerized2])

  // Snake 1 is always the human in every mode (solo's only snake, or Vs CPU's human seat); snake
  // 2 is the CPU in Vs CPU or the second human in 2 Player. See snakeEngine.ts's own spawn
  // convention for why seat 2 is always the non-primary one.
  const humanScore = state.snakes[0]?.score ?? 0
  const opponentScore = state.snakes[1]?.score
  const scores = usePartySeats([snakeOf(3)?.score, snakeOf(4)?.score], [humanScore, opponentScore ?? 0])

  // Each seat's own stats bucket: its selected profile's, or the device-wide one for a guest seat,
  // mirroring how @tastic/achievements' own device-vs-profile scope split works. Each seat's "BEST"
  // and New High Score on GameOverDialog compare against this, never the other seat's bucket. Two
  // guest seats share the device one, so a guest's BEST can be the other guest's score.
  const seatStats = (seat: SnakeId): ProfileStats => (lastSelected[seat] ? (stats.profiles[lastSelected[seat]!] ?? DEFAULT_PROFILE_STATS) : stats)

  // The winning seat, or null for a draw (or before the round has ended).
  const winner: SnakeId | null = state.outcome?.type === 'win' ? state.outcome.winner : null

  // The single Vs CPU card's win/loss/draw framing, from seat 1's (the human's) perspective. Solo
  // has no outcome at all (undefined renders the plain score framing instead), and 2 Player's and a
  // party's per-seat cards each get their own (see the GameOverDialog call below).
  const gameOverOutcome: GameOverOutcome | undefined = mode === 'solo' || !state.outcome ? undefined : resultFor(winner, 1)

  // Records stats/achievements exactly once per round, on the onboarding/playing -> gameOver
  // transition. hasRecordedRef (not just the phase check alone) guards against a second dispatch
  // from an unrelated re-render while still in 'gameOver'; it resets the instant the round leaves
  // 'gameOver' (via handleRetry above) so the next round's own transition can fire again.
  // newHighScoreSeats is captured once at that same instant (each seat compared against its own
  // pre-update seatStats bucket) rather than derived live every render, so it can't flip from true
  // to false the moment recordRoundOutcome below actually lands.
  const hasRecordedRef = useRef(false)
  const [newHighScoreSeats, setNewHighScoreSeats] = useState<Partial<Record<SnakeId, boolean>>>({})
  // Where each person's countdown, result card and unlock toasts go, in 2 Player and a party: the part of
  // the screen that's theirs, turned the way they read it, so seat 2, rotated 180° from seat 1 face to face,
  // reads its own the right way up, and players side by side each get theirs on their own side. One person
  // among a party's CPUs has the countdown and card to themselves, and only their toasts go by it.
  const { orientationMode, p1OnRight } = useSeatSplit()
  // People on both ends of the screen, where the chips sit between them: three or four but at a computer, and
  // two where 2 Player's are.
  const faceToFace = humanPlayers.length > 2 ? !atComputer : needsSharedNeutralZone(orientationMode, humanPlayers.length)
  const seatSpots = useMemo(() => (humanPlayers.length > 1 || party ? seatToastSpots(atComputer, orientationMode, p1OnRight, humanPlayers) : undefined), [atComputer, orientationMode, p1OnRight, humanPlayers, party])

  useEffect(() => {
    // A party's is below.
    if (phase !== 'gameOver' || mode === 'party') {
      hasRecordedRef.current = false
      return
    }
    if (hasRecordedRef.current) return
    hasRecordedRef.current = true

    // One entry per seat a human actually drives (humanPlayers): snake 2 is the CPU in Vs CPU, and
    // doesn't exist at all in Solo, so the CPU's score and length never reach anyone's stats.
    // peakLength, not live body.length: a Constrict can shrink a body mid-round (see
    // types.ts's own SnakeEntity.peakLength comment), and this stat should credit the
    // high-water mark a snake actually reached. profileIds is seat-keyed so recordRoundOutcome can
    // bump each profile from its own seat and hand unlocks back split by seat below.
    const seatRounds: Partial<Record<SnakeId, SeatRoundOutcome>> = {}
    const newHighScore: Partial<Record<SnakeId, boolean>> = {}
    const profileIds: Partial<Record<SnakeId, string>> = {}
    // Every guest seat shares the device-wide bucket, and only the round's top human score lands in
    // it, so a guest seat that scored less never claims New High Score, even past the old best.
    const topScore = Math.max(...humanPlayers.map((seat) => state.snakes.find((s) => s.id === seat)?.score ?? 0))
    for (const seat of humanPlayers) {
      const snake = state.snakes.find((s) => s.id === seat)
      const score = snake?.score ?? 0
      const profileId = lastSelected[seat]
      seatRounds[seat] = { score, snakeLength: snake?.peakLength ?? 0 }
      newHighScore[seat] = score > seatStats(seat).byMode[mode].bestScore && (Boolean(profileId) || score === topScore)
      if (profileId) profileIds[seat] = profileId
    }
    setNewHighScoreSeats(newHighScore)
    const unlocked = recordRoundOutcome({ mode, seats: seatRounds, winner }, { cpuDifficulty, profileIds })

    // Each human seat's own unlocks plus the device-wide ones that are really that seat's (all of
    // them for a guest, only scope: 'device' ones for a profile; see @tastic/achievements'
    // broadcastDeviceUnlocks), same as Trap. In 2 Player the device-wide ones go to the
    // round's winner only, both seats on a draw (audit F037). A round where nothing unlocked comes
    // back as {}.
    const seatUnlocks = broadcastDeviceUnlocks([...humanPlayers], unlocked.profiles, unlocked.device, profileIds, { winners: mode === 'twoPlayer' && winner !== null ? [winner] : undefined })

    // Toasts, each named for its seat's profile (see useUnlockToasts). 2 Player: both seats are
    // human and often physically opposite each other, so each seat's go to its own Toaster, in its
    // half of the screen and turned to face it (seatSpots above). Solo/Vs CPU: only ever one human perspective to address (Solo has no
    // seat 2 at all; Vs CPU's seat 2 is the CPU and never earns a profile unlock of its own), so the
    // app's screen-fixed toast is already right-side-up for whoever's looking.
    const ownerName = (seat: SnakeId) => profiles.find((p) => p.id === lastSelected[seat])?.name
    if (mode === 'twoPlayer') showUnlockToasts(seatUnlocks, humanPlayers, { 1: ownerName(1), 2: ownerName(2) }, SEAT_TOAST_STACKS)
    else showUnlockToasts(seatUnlocks, SOLO_SEATS, { 1: ownerName(1) })
    // eslint-disable-next-line react-hooks/exhaustive-deps -- state.snakes is read once per gameOver entry, matching the roundOver effect below; adding it would re-run this on every tick.
  }, [phase, mode, stats, humanPlayers, winner, cpuDifficulty, lastSelected, profiles, recordRoundOutcome, showUnlockToasts])

  // A party leaves Snake's own stats and achievements alone, and counts in the pack's, whose unlocks are
  // toasted on each person's own stack. Once a game, as above, for the people in it.
  const { outcome } = state
  const hasRecordedPartyRef = useRef(false)
  useEffect(() => {
    if (!party || !outcome) {
      hasRecordedPartyRef.current = false
      return
    }
    if (hasRecordedPartyRef.current) return
    hasRecordedPartyRef.current = true
    const profileIds: Partial<Record<SnakeId, string>> = {}
    const profileNames: Partial<Record<SnakeId, string>> = {}
    for (const seat of humanPlayers) {
      const profileId = lastSelected[seat]
      if (!profileId) continue
      profileIds[seat] = profileId
      profileNames[seat] = profiles.find((p) => p.id === profileId)?.name
    }
    finishPartyRound({ gameId: 'snake', outcome, seatCount: seats.length, humanPlayers, profileIds, profileNames })
  }, [party, outcome, seats, humanPlayers, lastSelected, profiles, finishPartyRound])

  // Crash sound + haptic - fires once, the instant the engine's own state.phase (not the derived,
  // onboarding-aware `phase` above) flips into 'roundOver', mirroring Trap's own immediate
  // crash sound+haptic (its play screen fires on the identical transition, independent of any dialog
  // delay). useGameSound/useVibration each already gate themselves on the user's own sound/haptics
  // settings, so no extra enabled-check is needed here. playGameOver and notification come from the
  // useGameSound/useVibration calls hoisted up near handleActivate above.
  const hasFiredCrashFeedbackRef = useRef(false)

  useEffect(() => {
    if (state.phase !== 'roundOver') {
      hasFiredCrashFeedbackRef.current = false
      return
    }
    if (hasFiredCrashFeedbackRef.current) return
    hasFiredCrashFeedbackRef.current = true
    playGameOver()
    notification()
  }, [state.phase, playGameOver, notification])

  // A party's snake going out while the rest play on sounds and buzzes as the game's end does above.
  const prevOutCountRef = useRef(outCount)
  useEffect(() => {
    if (state.phase === 'playing' && outCount > prevOutCountRef.current) {
      playGameOver()
      notification()
    }
    prevOutCountRef.current = outCount
  }, [state.phase, outCount, playGameOver, notification])

  // Gates GameOverDialog's own visibility behind the death-fade ceremony (see SnakeBoardCanvas.tsx's
  // own per-snake deathProgress animation) rather than showing it the instant phase flips -
  // mirrors Trap's identical showResultDialog effect. Reads state.snakes once per
  // 'roundOver' entry rather than as a dependency: a dead snake's body/alive never changes again
  // for the rest of the round, so there's nothing to go stale. Math.max across every dead snake
  // (not just the first) is what makes a simultaneous double-death in 2P/Vs CPU wait for whichever
  // fade takes longer, rather than revealing the dialog over a still-fading loser.
  const [showGameOverDialog, setShowGameOverDialog] = useState(false)
  // Who has pressed Play Again on a party's cards, which start the next game once every person has. Reset
  // with the dialog, so the next one never opens already "ready".
  const [retryReady, setRetryReady] = useState<Partial<Record<SnakeId, boolean>>>({})
  // (The ref is the same, for two people pressing theirs in one batch.)
  const retryReadyRef = useRef(retryReady)
  const handleRequestRetry = useCallback(
    (seat: SnakeId) => {
      const ready = { ...retryReadyRef.current, [seat]: true }
      retryReadyRef.current = ready
      setRetryReady(ready)
      if (humanPlayers.every((each) => ready[each])) handleRetry()
    },
    [humanPlayers, handleRetry]
  )

  // When the back and settings chips (the shell's MatchChips) show: play is off.
  const controlsVisible = atComputer || phase === 'onboarding' || (phase === 'gameOver' && showGameOverDialog)
  // While the players' dashed areas are up (the countdown, more than one person's game over cards), the
  // board's colored edge fades out, as in every game (seatAreasShown).
  const edgeHidden = seatAreasShown(phase === 'onboarding', phase === 'gameOver' && showGameOverDialog, humanPlayers.length)

  // Mirrors phase === 'playing' into Redux (the shell's liveplaySlice - see its own doc) rather than calling
  // @tastic/edge-guard's useEdgeGestureGuard directly here: that hook stays mounted once at the app
  // root (@tastic/shell's Providers.tsx EdgeGuardBridge), same as every other cross-cutting settings bridge in
  // this app (FeedbackBridge, ScrollViewBridge) - this just reports the one signal that bridge has
  // no other way to read. Reset to false on unmount too, so leaving this screen mid-round by any
  // path (not just the in-app back button) can't leave Edge Guard stuck on.
  useEffect(() => {
    dispatch(liveplayActions.setActivelyPlaying(phase === 'playing' && !paused))
    return () => {
      dispatch(liveplayActions.setActivelyPlaying(false))
    }
  }, [phase, paused, dispatch])

  // No toast may stay on screen during live play - only between rounds or at game over. Unlock
  // toasts fire at game over and last 7s, so a quick Retry would otherwise carry them past the
  // countdown into the next round.
  useEffect(() => {
    if (phase === 'playing') clearToasts()
  }, [phase, clearToasts])

  useEffect(() => {
    if (state.phase !== 'roundOver') return undefined
    const deadSnakes = state.snakes.filter((s) => !s.alive)
    const fadeMs = deadSnakes.length > 0 ? Math.max(...deadSnakes.map((s) => snakeDeathFadeMs(s.body.length))) : 0
    const timer = setTimeout(() => setShowGameOverDialog(true), fadeMs + SNAKE_GAME_OVER_DIALOG_HOLD_MS)
    return () => {
      clearTimeout(timer)
      setShowGameOverDialog(false)
      retryReadyRef.current = {}
      setRetryReady({})
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- state.snakes intentionally read once per roundOver entry, not tracked as a dep; see comment above.
  }, [state.phase])

  const bg = dark ? '#000000' : '#FFFFFF'
  const fgMuted = dark ? 'rgba(255,255,255,0.5)' : 'rgba(0,0,0,0.5)'
  // Each seat's snake's color, as its game was started with: its countdown, its readout, its OUT banner and
  // its GameOverDialog card's zone and Retry.
  const color1 = snakeOf(1)?.color ?? fgMuted
  const color2 = snakeOf(2)?.color ?? fgMuted
  const seatColors = usePartySeats([snakeOf(3)?.color, snakeOf(4)?.color], [color1, color2])
  // Each snake's own points, in its own corner (the CPU's too).
  const readoutContent = (seat: SnakeId) => ({ score: String(scores[seat] ?? 0) })

  // One 2 Player seat's own card on GameOverDialog: its own result, its score against the other
  // seat's, and its own bucket's best (see seatStats above).
  const gameOverSeatResult = (seat: 1 | 2): GameOverSeatResult => {
    const score = snakeOf(seat)?.score ?? 0
    return {
      outcome: resultFor(winner, seat),
      score,
      opponentScore: state.snakes.find((s) => s.id !== seat)?.score ?? 0,
      highScore: Math.max(seatStats(seat).byMode.twoPlayer.bestScore, score),
      isNewHighScore: newHighScoreSeats[seat] ?? false,
      color: seatColors[seat]
    }
  }

  // A party's cards: each person's place and score.
  const partyResults = party && outcome?.places ? (Object.fromEntries(humanPlayers.map((seat): [SnakeId, PartySeatResult] => [seat, { place: outcome.places![seat]!, shared: outcome.type === 'draw', score: scores[seat]!, color: seatColors[seat]! }])) as PlayerMap<PartySeatResult>) : undefined
  // The one card's, in Solo and Vs CPU.
  const bestScore = mode === 'party' ? 0 : seatStats(1).byMode[mode].bestScore

  // state.grid is already the round's own frozen design resolution - createInitialSnakeState only
  // ever runs again on retry (see useSnakeState.ts), so every snake body/food coordinate laid down
  // this round is already committed to state.grid's own cols/rows and can't safely be rederived from
  // a live resize without invalidating them, exactly like Trap's analogous grid. Unlike
  // Trap, though, nothing here used to freeze the PRESENTATION to match: SnakeBoardCanvas's
  // <Canvas> is a bare StyleSheet.absoluteFill, so it (and TouchInputLayer, also absoluteFill)
  // stretched to whatever styles.root's live size happened to be on every render, while the actual
  // drawn cells stayed pinned to state.grid's own frozen pixel footprint - on a resize after a round
  // already started, the board would silently stop filling (or overflow) its own canvas instead of
  // visibly growing/shrinking with the window. designWidth/designHeight below are that frozen
  // footprint made explicit; boardStyle - the same live-size-over-design-size transform every game's
  // round uses, and safe for the identical reason: TouchInputLayer's own zones are
  // percentage-of-parent/pan-translation based, not absolute-pixel - scales the board+touch subtree
  // below as one rigid unit to fit the live window, so it now visibly tracks a resize without state
  // (or state.grid's own cols/rows) ever needing to change. Compared against availableWidth/
  // availableHeight, not the raw window width/height, on purpose: both are already gutter/inset-
  // capped when fullScreen is off (see their own comment above), and designWidth/designHeight were
  // themselves computed from whatever availableWidth/availableHeight were at round start - comparing
  // against the SAME live, equally-capped quantities is what keeps a live resize honoring that cap
  // instead of scaling straight back up to the raw window and erasing it. Comparing against raw
  // `width`/`height` here would do exactly that: undo the gutter/inset the instant the window
  // resized (or a rotation changed the insets) even slightly, since scale-to-fit doesn't know a
  // gutter or inset was ever applied.
  const designWidth = state.grid.cols * cellPx
  const designHeight = state.grid.rows * cellPx
  const fit = { size: { width: designWidth, height: designHeight }, room: { width: availableWidth, height: availableHeight }, grid: state.grid, cellPx, fills }
  const drawn = drawnSize(fit)
  // The back and settings chips sit in the window's top corners: beside the board at a computer where there's a
  // band or a gutter as wide as them down each side, so a top readout needn't drop below them.
  const chipsBeside = atComputer && (chipBand > 0 || (!fullScreen && gutterWidth >= DESKTOP_CHIP_BAND))

  const playing = phase === 'playing'
  // The chips and the dialogs, rendered only when something in them changes: the screen renders on
  // every step, and a hidden dialog's hooks would run each time (the other games' MatchOverlays is
  // memoized for the same reason).
  const overlays = useMemo(() => {
    // The Quit Match? and Paused dialogs' shared message. Solo gets its own score-only message (no
    // opponent to show a "-" pairing against); every other mode shows all the scores in each snake's own
    // color, same colored-segment convention the other apps use.
    const progressMessage =
      mode === 'solo' ? (
        <Text style={{ color: seatColors[1] }}>Score: {scores[1]}</Text>
      ) : (
        seats.map((seat, i) => (
          <Fragment key={seat}>
            {i > 0 && <Text style={{ color: fgMuted }}> - </Text>}
            <Text style={{ color: seatColors[seat] }}>{scores[seat]}</Text>
          </Fragment>
        ))
      )
    return (
      <>
        {/* A party's snakes that are out, while the rest play on. Under everything else here. */}

        {/* Kept as its own sibling of the board/gesture tree above, mirroring Trap's/BoxHockey's
        identically-motivated MatchOverlays split - its live window read's re-renders should never
        cascade into the board/touch-input subtree. showBack now matches showSettings' own
        gameOver gating (previously back-only during onboarding) - matches BoxHockey's/AirHockey's/
        Pong's identical always-available back button, so there's a consistent way out of a finished
        round beyond GameOverDialog's own Home button. Three or four people sit round their screen,
        whatever its shape, but at a computer. */}
        <MatchChips playing={!controlsVisible} faceToFace={faceToFace} onBack={requestBack} onSettings={openSettings} />
        <SettingsDialog visible={settingsOpen} onDismiss={closeSettings} />

        {/* 2 Player's and a party's unlock toasts, a Toaster per person turned to face them (see the
        gameOver effects above); every other toast stays on the app's main Toaster (@tastic/shell's
        Providers.tsx). */}
        {seatSpots && <SeatToasters spots={seatSpots} />}

        {/* Fleet-shared @tastic/hud ConfirmDialog, matching BoxHockey's/AirHockey's/Trap's/
        Pong's identical "Quit Match?" prompt - see onBackPress's own comment above for why it's
        gated on there being an actual score to lose. Its message is progressMessage above. */}
        <ConfirmDialog visible={confirmVisible} title='Quit Match?' message={progressMessage} confirmLabel='Quit' cancelLabel='Cancel' icon='alert-circle-outline' destructive={false} onConfirm={handleQuit} onCancel={cancelBack} />
        {/* Shown when the app comes back from the background mid-match (see useBackgroundPause above):
        play stays frozen until Resume, so a match never restarts before the player is back and ready. */}
        <ConfirmDialog visible={backgroundPaused} title='Paused' message={progressMessage} confirmLabel='Resume' cancelLabel='Quit' icon='pause-circle-outline' destructive={false} onConfirm={resume} onCancel={handleQuit} />
      </>
    )
  }, [mode, seats, seatColors, scores, fgMuted, controlsVisible, requestBack, openSettings, settingsOpen, closeSettings, seatSpots, faceToFace, confirmVisible, handleQuit, cancelBack, backgroundPaused, resume])
  // Two or more people on one screen, each with their own part of it.
  const shared = humanPlayers.length > 1
  const gameOverDialog = <GameOverDialog score={humanScore} highScore={Math.max(bestScore, humanScore)} isNewHighScore={newHighScoreSeats[1] ?? false} onRetry={handleRetry} onHome={safeBack} outcome={gameOverOutcome} opponentScore={mode !== 'solo' ? opponentScore : undefined} seatResults={mode === 'twoPlayer' && outcome ? { 1: gameOverSeatResult(1), 2: gameOverSeatResult(2) } : undefined} partyResults={partyResults} retryReady={retryReady} onRequestRetry={handleRequestRetry} seatSpots={seatSpots} />
  const safeEdges = { top: insets.top, bottom: insets.bottom, left: insets.left + gutterWidth, right: insets.right + gutterWidth }
  return (
    <View style={[styles.root, { backgroundColor: bg }]}>
      <GameMotion />
      {/* The OS status bar is hidden on this screen only (the shell's RootLayout PLAY_OPTIONS), not on
      the loadout or Home: for the whole time a round is in progress, for full-screen
      immersion during actual play. */}
      {/* Explicit top/bottom/left/right edges from insets (not a flex-centered shrink within a
      full-bleed parent) so an asymmetric inset - a landscape notch/Dynamic Island sitting on just
      one side, for instance - still produces a genuinely safe rectangle instead of one that's
      merely the right SIZE but mis-centered relative to it. fullScreen swaps in boardAreaFullBleed,
      bleeding the board all the way to the physical screen edge instead. Mirrors Trap's
      identical boardArea/boardAreaFullBleed split. */}
      <View testID='board-area' style={[styles.boardArea, fullScreen ? styles.boardAreaFullBleed : safeEdges, { paddingHorizontal: chipBand }]} onLayout={handleBoardLayout}>
        <View style={boardStyle(fit)}>
          <SnakeBoard snakes={state.snakes} food={state.food} colors={seatColors} obstacles={state.obstacles} portals={state.portals} tunnels={state.tunnels} pickups={state.pickups} phase={state.phase} cellPx={cellPx} grid={state.grid} tick={state.tick} tickIntervalMs={tickIntervalMs} wrapEdges={wrapEdges} onboarding={phase === 'onboarding'} edgeHidden={edgeHidden} />
          <TouchInputLayer humanPlayers={humanPlayers} enabled={playing && !paused} onTurn={handleTurn} onActivate={handleActivate} controlInverted={controlInverted} currentDirections={currentDirections} out={out} />
        </View>
        {/* Outside the scaled View: a readout is the same size however the board is scaled. */}
        <Readouts
          shown={phase !== 'onboarding'}
          fit={fit}
          heads={state.snakes.filter(({ alive }) => alive).map(({ body }) => headAt(body[0], cellPx))}
          seats={seats}
          humanPlayers={humanPlayers}
          orientationMode={orientationMode}
          p1OnRight={p1OnRight}
          faceToFace={faceToFace}
          chipsBeside={chipsBeside}
          insets={safeAreaInsetsPx}
          colors={seatColors}
          out={out}
          powerupsOn={enabledPowerups.length > 0}
          heldIcon={(seat) => {
            const held = snakeOf(seat as SnakeId)?.heldPowerup
            return held ? SNAKE_POWERUP_ICONS[held] : null
          }}
          content={readoutContent}
        />
        {/* Each person's dashed area (the countdown's, more than one person's game over cards) and a party's OUT
        banners keep to the board's outline, where its colored edge is. Unmounted (rather than merely hidden)
        while settings, the quit confirmation, the Paused dialog or How to Play is open: OnboardingOverlay's
        countdown timers are scheduled once on mount with no pause hook of their own, so unmounting is what stops
        them ticking underneath any of those dialogs, and remounting on close restarts the count from '3'. */}
        <BoardFrame width={drawn.width} height={drawn.height} testID='board-frame'>
          {phase === 'onboarding' && !paused && state.snakes[0] && <OnboardingOverlay onComplete={handleBeginPlaying} humanPlayers={humanPlayers} seatSpots={seatSpots} colors={seatColors} />}
          {party && playing && seatSpots && <OutBanners out={out} seatSpots={seatSpots} colors={seatColors} />}
          {shared && phase === 'gameOver' && showGameOverDialog && gameOverDialog}
        </BoardFrame>
      </View>
      <KeyboardInputLayer enabled={playing && !paused} humanPlayers={humanPlayers} controlScheme={controlScheme} onTurn={handleTurn} onActivate={handleActivate} controlInverted={controlInverted} currentDirections={currentDirections} out={out} />

      {/* One person's game over is a plain card, centered on the screen; more than one person's are in the board
      frame above. */}
      {!shared && phase === 'gameOver' && showGameOverDialog && (
        <View style={StyleSheet.absoluteFill} pointerEvents='box-none'>
          {gameOverDialog}
        </View>
      )}

      {overlays}
    </View>
  )
}

const styles = StyleSheet.create({
  // See the boardArea View's own comment at its call site for what these two are switching between.
  boardArea: { alignItems: 'center', justifyContent: 'center', overflow: 'hidden', position: 'absolute' },
  boardAreaFullBleed: { bottom: 0, left: 0, right: 0, top: 0 },
  // alignItems/justifyContent center the design-resolution board+touch View (see designWidth's own
  // comment) inside root's live bounds. Every other direct child here (KeyboardInputLayer,
  // OnboardingOverlay, GameOverDialog, MatchChips, SettingsDialog) positions itself via
  // StyleSheet.absoluteFill or explicit position:'absolute' styles of its own, so centering root
  // has no effect on any of them - only the board's normal-flow scaled View actually gets centered.
  root: { alignItems: 'center', flex: 1, justifyContent: 'center' }
})
