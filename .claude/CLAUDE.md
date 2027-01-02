# CLAUDE.md

This file provides guidance to Claude Code when working in this repository.

# DuelTastic

A pack of four arcade duel games for iPhone, iPad, Android and the web (`games.infinitetoken.com/dueltastic/`): **Trap** (a light-cycle duel, the pack's first game), **Turf** (claim ground), **Tag** and **Snake**. One person against the CPU, two on one screen, or a party of three or four.

It's a `@tastic/shell` pack, like PuckTastic and CardTastic. Most of what every pack does (Home, the setup screen, Settings, Stats, profiles, the store) is the shell's, in `~/Developer/React-Native-Game-Shell`. Fix it there, not here.

This repo was LightCycles, and Snake was a repo of its own. Older notes say LightCycles for Trap, and `src/app/game.tsx` for what is now `src/shared/match/`.

**Expo has changed.** This app is on SDK 58. Read https://docs.expo.dev/versions/v58.0.0/ before writing any code.

## How these notes work

This file holds the rules as they stand now. Why each rule exists, what was measured, what was tried and what was never checked is in `.claude/notes/`, one file per topic, and is **not** loaded by itself.

- **Before you change an area, read its notes file.** Each section below names it. Most rules here look arbitrary until you know which bug they fixed.
- **To add something new:** put the rule here in a line or two, and the story (what Jay said, the cause, the numbers, what was checked) in the notes file. If a rule changes, rewrite it here and leave the old story in the notes. Don't add dated sections to this file: that is how it reached 330 KB.
- **Citations:** code comments, `FOUR_PLAYER.md`, `TODO.md`, `store/` and other repos cite this file by section title (CLAUDE.md, Smooth riders in Turf and Tag). The titles are in the index at the end.

## Commands

```bash
npm start                    # Expo dev server
npm run lint                 # expo lint .
npm run fix                  # expo lint . --fix
npm test                     # Jest
npm run typecheck            # tsc
npm run verify               # lint + test + typecheck
npm run doctor               # expo install --fix && expo-doctor
npm run build:web            # verify, then the web export under /dueltastic
npm run fingerprint:compare  # does this still match the installed builds?
```

`build`, `update` and `submit` are plain EAS commands. **`build` and `update` don't check anything first**, so run `npm run verify` before either. The web dev server is `dueltastic-web` in `.claude/launch.json` (port 8093).

**Before an over-the-air update,** raise `otaVersion` in `src/constants/release.ts` and commit it. An update only reaches builds with the same fingerprint, which covers native packages, `package.json`'s scripts and the root `.gitignore`.

## Layout (`notes/pack-structure.md`)

- `src/app/`: thin routes, each drawing one of the shell's screens. **A game's id comes second in a route, never first** (`loadout/trap`): expo-router strips the web's base path off the front of a link.
- **Keep `src/app/+not-found.tsx`**: without it a wrong address shows Expo Router's own plain page.
- `src/pack.ts`: the pack itself (name, colors, the games in Home's order) and its one store.
- `src/games/<id>/`: `trap`, `turf`, `tag`, `snake`. Each exports one `GameDefinition` from its `index.ts`.
- `src/shared/`: code two or more games use. `match/` is the play screen Trap, Turf and Tag run in, and `duelStats/` their stats. Snake has its own play screen (`games/snake/PlayScreen.tsx`) and its own engine and stats.
- **Shared code never imports a game, and no game imports another.** ESLint enforces it.
- **Snake is separate, so a change to the match screen usually has to be made there too.** Check both.

**A change in a package** (`@tastic/shell`, `@tastic/hud` and so on) goes in the package's own repo and is released from there. To try it here first, use yalc (`yalc publish` there, `yalc link` here), never a packed tarball (Jay, 2026-12-18). Never `yalc push`: it rewrites every project yalc knows about.

## Saved data (`notes/pack-structure.md`)

- Everything is one Redux store under `dueltastic:root`. Each game has `<id>Settings`, `<id>Controls`, `<id>Achievements` and `<id>Guide`; party rounds are under `partyAchievements`. `liveplay` is never saved.
- **Never change the prefix or a key.** The pack has shipped, and `store.test.ts` pins them. Ask Jay before changing the shape of anything saved.
- **Stats that fail `isValidStats` are replaced with zeros.** It requires every field, so adding a required one would wipe everyone's stats and is a question for Jay.
- Settings are safer: a missing one starts at its default.
- Some saved ids don't match what players read: difficulty `hard` reads Mainframe, and arena `underpass` is Trap's Overpass and Snake's Tunnels. Leave the ids alone.
- Settings and controls follow the player, not the seat.

## The rest of the pack

- **The name stays DuelTastic, and new games are head to head** (Jay). Don't reopen it.
- Names and copy stay clear of Tron.
- Home has no player button (`homePlayerPicker: false`), since every game opens a setup screen.
- The game icons are SVG, in the seats' colors: art in each game's `art/`, drawn by its `GameIcon.tsx`. Never put a stroke inside a stretched group; bake it with `bakeStroke`.
- **Icons and splash** are `icon-light`, `icon-dark`, `splash-light` and `splash-dark`, plus Android's own from `store/creative/android-icons.py`. Rider heads have a white ring and a black line, never the rider's color (Jay). A new app icon also changes `trap/art/icon.svg` and Trap's `GameIcon.tsx`, and needs a native build. (`notes/icons-and-stores.md`)

## Seats and setup (`notes/setup-and-controls.md`, `notes/pack-structure.md`)

- Player 1 picks who else plays. A person in seat 2 lasts until the app closes, so a launch opens on the CPU. Snake can be played alone, saved as `'nobody'`.
- CPU levels are Drone, Bot and Mainframe. Snake's are Garter, Rattler and King Cobra.
- **At a computer two players always sit side by side in setup** (the shell's `useAtComputer`), whatever the window's shape. Snake also does on a wide tablet.
- **A Mac running the iOS app is a computer like any other** (`useAtComputer`), with the web's keys, controls picker, key hints and chips.
- Five controls: Mouse, WASD, Arrows, IJKL and Numpad, each with its own key to use a powerup. Removing one is a regression (Jay). The mouse always steers, whichever is picked.
- A dial whose label shows its setting gives its menu a fixed title. `loadoutMenuTitles.test.ts` checks.
- **A setting's value and caption share one line of a phone.** On the one-person list the picked option's `description` is the row's caption, beside its value, so a long one wraps or is cut. At 360 wide there's room for about 25 letters between the two, and none for a caption beside a value as long as Crash Ends Round. Nothing checks this, so pick the option on a phone 360 wide and look.

## Player colors (`notes/setup-and-controls.md`)

- **What's filled with a player's color takes it as picked; words take the theme's shade.** `usePickedColors` and `useRoundColors` (`src/shared/playerColors.ts`) are the fills: a rider, a trail, ground, a pill's dot, a button. `useColorShades` gives the rest: `text` for words, `onFill` for what's written on a fill, `header` for a card's title. Jay turned down a "mustard" yellow, so never fill anything with `text` or the theme's `colors.primary`.
- **Keep `seatTheme` beside `paletteTone` in `src/pack.ts`.** Without it the shell reads the seats' colors back from the theme and saves the darker shade as the player's pick. `playerColors.test.tsx` checks both.
- `PackProviders` (`src/providers.tsx`) gives every dialog's main button player 1's color as picked.

## The match screen (`notes/match-screen.md`)

- **One pause.** `paused` in `useMatchFlow.ts` covers Settings, Quit Match?, leaving the app and the How to Play cards. Coming back to the app doesn't unpause; only Resume does. Add any new reason to stop play there, and in Snake.
- **Quit goes through the shell's `useBackBlock`.** Never call `safeBack` from a screen it's holding: it opens the question again. Back asks only when there's a score to lose, and never on a result card.
- Play Again waits for every person, not just one (Jay). It builds the next round on the window's size; a board never changes its grid mid-round, only its scale.
- Cards are `@rific/dialogs`' `OverlayCard` and `OverlayBackdrop`, never hand-made, with no literal colors. On a result card Quit is on the left, outlined, and Play Again on the right, filled.
- **Dialogs are never rotated.** Result cards, countdowns and toasts turn to face their seat, by 0 or 180 degrees only.
- The back and settings chips are the shell's `MatchChips`. At a computer they stay up all match, in `DESKTOP_CHIP_BAND` beside the board, which fills the rest of the window (Jay). Only a tablet's board has the 1000pt cap. Elsewhere they show only before and after a round.
- **Every unlock is a toast**, in every mode, and no result card lists them. With more than one person, each seat's go to its own `SeatToasters`. Keep the result cards in the screen's own tree: a Modal or Portal would cover the toasts.
- **One score pill for all four games** (`Readout.tsx`): each seat's own score, in its own corner. It fades while a head is under it, and the top ones make way for the chips.
- Powerup and How to Play copy says "opponent", never "the other rider" (Jay).
- What each player owns on screen (dashed areas, pills, banners) is laid out in `BoardFrame`, so it stays on the board and never runs out to the window's edges.

## The device (`notes/screen-and-device.md`)

- **Phones stay portrait, and the OS turns tablets.** Nothing here reads the accelerometer or draws anything turned. Don't add `ios.requireFullScreen`, an iPad orientation list, a games `appCategory` or `expo-screen-orientation`.
- Trap, Turf and Tag use one tall face-to-face board in any window. Snake's board and halves follow the window's shape.
- **The status bar is set by screen options, never by a `StatusBar` component.** `statusBar.test.tsx` scans for one. Whether it hides shows only in a Release build, not the dev client.
- Full Screen (`extendIntoSafeArea`, Snake's `fullScreen`) is off by default. Nothing a player has to reach may sit under a cutout. A party on a tablet or computer has its own (`partyFullScreen`), on by default. Reset puts both back to their defaults in every game, and Randomize leaves them alone.
- The board is measured again until play begins, since hiding the status bar gives an iPad more room.
- The shell's `PlayRoute` holds the screen on during a match. A play screen never calls `useKeepAwake` itself.
- Movement in a match ignores Reduce Motion (`GameMotion`), since it is the game. How to Play follows the phone's setting.

## Input (`notes/input.md`)

- **Never hand a component's callback straight to `scheduleOnRN`.** That kept whole screens in memory. Use `useWorkletCallback` and `callWorkletCallback`, as `TouchInputLayer.tsx` does.
- A turn goes into a two-slot queue (`turnQueue.ts`), so two quick swipes both count. Tag has its own rule. A CPU clears its queue first.
- Swipes go to a ref and the next step reads them, so a swipe never renders anything.

- **Keys go through `useKeyControls`, in all four games and on every platform.** `keyControls.ts` is the one key map. `@tastic/input/keys` brings the keys: the browser's, or its own native module's in the iOS app.
- **`@tastic/input/keys` has to load as the app starts,** since loading it is what makes an iOS app on a Mac read as a computer. It does because each game's `index.ts` brings in its play screen. `macAtLaunch.test.ts` checks.

## Riders and boards (`notes/riders-and-glide.md`, `notes/boards-and-arenas.md`)

- **Every game draws the same pieces from `src/shared/`:** `RiderHead`, `ArenaBlocks`, `Gates`, `PickupGlyph`, `EffectRings`, `DazeStars`, `trailPath`. `sharedBoardPieces.test.ts` checks. Snake's box is the same shape at its own size.
- Heads glide with `useRiderGlide`, on the frame clock. Never restart a `withTiming` on each step: that made every step jump. The lag adapts between 24 and 80 ms.
- Rounds step by elapsed time, catching up at most four steps. The speeds are tuned at the medium grid.
- **Arena walls and blocks are `boardStructureColor`**, a neutral gray from the theme. Never a literal color, and never a player's.
- Portals are in every game. A head jumps through one, with no flight between (Jay). Gate colors come from `useGateColors`, which keeps clear of the seats. Call it outside the `<Canvas>`: context doesn't reach inside.
- The Overpass (Trap) has two levels, so cells there are keyed with `stepKey`. Nobody turns on it and no box lands on it. Turf and Tag have no crossing at all.
- Trap's Shield, Snake's Scales and Turf's Fence last their whole time and ride through trails and walls. The board's edge still crashes the rider.
- A mystery box looks the same whatever is in it.

## The games

**Trap:** the trail never stops growing. Trail Speed only slows it, so the board always fills in the end. In a party, a crashed rider's cells are freed at once.

**Turf** (`notes/turf.md`):
- You start with a 7 by 7 patch. Closing a loop claims the trail and what's inside it. The board's edge doesn't count as a side.
- Two crash rules: Crash Ends Round (the default) and Crash Sends Home, where the rider loses the trail and flies back to the middle of their biggest patch.
- Ground is the solid seat color and trails are 40% (`TURF_TRAIL_OPACITY`).
- The easy CPU never attacks.

**Tag** (`notes/tag.md`):
- **Every rule is in points and milliseconds, never cells**, so it plays the same at every grid size. `measuresFor` turns them into cells.
- Nothing crashes in Tag. It rides 15% faster, a tag freezes the new It for 1.5 s, and there are no tag-backs. The glow around It is its reach.
- Hot Potato (the default) or Least Time It. In a party, Hot Potato runs in 30 second heats.
- There's no Gust in Tag.
- `useTagState` renders only on a change you can see.

**Snake** (`notes/boards-and-arenas.md`, `notes/android-performance.md`):
- A snake that dies never moves, so its tail still blocks (Jay).
- A party has two pieces of food out.
- Each component opens only the sounds it plays, one `useGameSound` each. One hook that opened them all froze a slow phone for seconds.

## Parties (`notes/parties.md`, `FOUR_PLAYER.md`)

- CPUs can fill seats on any device, but three or four people need a tablet or a computer (the shell's `useRoomForParty`).
- **`PlayerMap`'s 3 and 4 exist only in a party.** Loop over the round's `seats`, and never fall back to seat 1 or 2.
- `playerZones.ts` is the one place that says where a seat is. Touch areas go by how many people play; starts, walls and score pills by how many riders.
- **Never check for `vsCpu` to find out who's steering.** Ask `cpuSeats`.
- A round ends once the last person is out, even with CPUs left. Riders who go out together share a place (`places.ts`).
- Seats 3 and 4 are green and yellow. A CPU's color is worked out from the people's, so there's no picker for it.
- A powerup aimed at an opponent hits the nearest one still in. In Tag a runner's hits It.
- Party rounds count only in the pack's own party stats, never in a game's.

## Stats (`notes/fleet-audits.md`)

- The CPU never counts: not its color, and not a profile left in seat 2.
- A device-wide unlock goes to the round's winner in 2 Player, and to everyone on a draw.
- Deleting a profile takes its stats and achievements with it.

## Speed on a budget phone (`notes/android-performance.md`, `notes/parties.md`)

Measured on an LG Stylo 6, where most of these games' slowness was found.

- **Nothing that a step changes may render.** Steps reach the board through shared values, and each board memoizes its whole `<Canvas>`.
- The round is played outside React's render, from a ref.
- Touch layers, overlays and pills are memoized, with props made from values, never from the players' state. `roundRenders.test.tsx` and each game's `boardRenders.test.tsx` check.
- The CPUs search on number arrays (`searchBoard.ts`), not sets of strings.
- Each snake is one picture. With three or four snakes on a slow phone, bodies are drawn with fewer segments (`drawPace.ts`).
- Wake the phone before measuring. A sleeping screen gives wrong numbers.

## How to Play (`notes/how-to-play.md`)

- The cards open over the board the first time a match starts, and the round waits. "Onboarding" in the code is the countdown, not these.
- Titles are Title Case, and a body is at most 90 characters. The cards follow what the setup screen has picked. `packGuides.test.tsx` checks.
- Raise a game's `GUIDE_VERSION` only when its rules or controls change, since everyone sees the cards again.

## Web (`notes/web.md`)

- `build:web` sets `WEB_BASE_URL`, and only then does `app.config.ts` set a base URL. Never put it in `app.json`, where it would reach native builds and updates.
- **Import a board's Host, never the board.** On the web Skia breaks if it loads before CanvasKit, so each `.web.tsx` host goes through `@rific/skia`'s `lazySkia`.
- **Every route exports `generateMetadata`**, made with `homeMetadata`, `gameMetadata` or `screenMetadata` from `@tastic/shell`. The copy is `seo` in `src/pack.ts`. Stats, Profiles and Edit Profile stay out of search results.
- Expo's `Head` is for the web only. On iOS it put up a system alert.
- Every page carries Safari's App Store banner. `APP_STORE_ID` is this app's own.
- A `v*` tag deploys the site to the `dueltastic` Vercel project. To redo the site at the version it's at, run that workflow by hand on `main` (`gh workflow run deploy.yml`), when Jay asks.

## Tooling and tests (`notes/project-and-tooling.md`, `notes/dependencies.md`)

- ESLint, Jest and TypeScript configs come from `@infinitetoken`. No local overrides.
- TypeScript 7, ESLint 10 and Babel 8 wait until their plugins allow them. Expo's SDK sets React, React Native and Jest.
- `metro.config.js` sets `cacheVersion` (`withAppCache`), so another app's cached config can't be served here. Don't delete it.
- **The web draws its icons from `assets/fonts/icons.woff2`,** a font of just the ones in use, in place of the full 573 KB one (2027-01-01). `metro.config.js` swaps it in with `withIconFont` from `@infinitetoken/metro-config`. A new icon, or a package update that brings one, fails `iconFont.test.ts` until you run `npm run icon-font` and keep both files it writes. Write icon names out whole: one put together as the app runs is found only as `` `arrow-${way}-bold` `` or `` `${name}-outline` ``. iPhone and Android have the full font.
- `plugins/withOptionalFeatures` stops Google Play hiding the app from devices without some hardware. Keep it last in the plugins list.
- `UIViewControllerBasedStatusBarAppearance` in `app.json` is there on purpose.
- Module mocks go in `src/__mocks__/`, one per module. `jest.setup.cjs` holds only setup.
- CI runs `npm run verify` through `infinitetoken/Workflows`.
- Commits are Jay's alone: no Claude lines in the message.
- `ios/` and `android/` are generated.
- `TODO.md` ("Code review") lists known bugs and the code to share with other packs. Read it before a cleanup.

## Stores (`notes/icons-and-stores.md`, `notes/release-1-3-0.md`, `store/README.md`, `store/google-play.md`)

- `store/README.md` says how the screenshots and art are made. `store/seed/autopilot.patch` is applied for them and never committed to `src`.
- Google Play builds are ARM only (`eas.json`), and `gradle/eas.init.gradle` keeps Skia's compile within EAS's memory.
- The age rating is answered by hand in App Store Connect, since EAS can't send it yet.

## Sounds

- **The match sounds are DuelTastic's own set** (Jay, 2027-01-01, picked by ear): soft synth pulses, "Neon", 12 dB quieter than what they replaced, which Jay called "overly loud". HexFleet's lighter touch is the reference. PuckTastic has its own set, so the two no longer share a win or a tap.
- The level is in the files, and nothing in the code turns them up or down. Draw a new one as quiet: about -45 LUFS for a turn or a tap, -38 for GO or a tag, -34 for a win (the loudest 400 ms).
- They're drawn in code, with nothing to license, by `~/Developer/Sounds/audition-2027-01/generate.mjs` (only on Jay's Mac, not in git).
- Snake's files keep their old `retro` names but hold the new set. `retroPowerup.wav` is the one old clip left, and nothing plays it.
- Button presses aren't these: they're `@tastic/shell`'s.

## Asking for a rating

`@rific/review-prompt` asks for a store rating after three good moments, three days after the first launch, once a version and 120 days apart. Not in a store build yet. It was in the simulator and emulator builds of 2027-01-01, which opened and played, but the prompt itself has never been seen here: it waits three days.

- **What counts here:** a match a person won (`MatchOverDialog`, so never between rounds), and in Snake a win, or a new high score playing alone (`GameOverDialog`).
- **`useGoodMoment` (`src/shared/reviewPrompt.ts`) waits a beat first,** and leaving or playing again before then drops it, so the prompt can't come up over the next game.
- **Never from a button, and never a question first** ("Do you like this game?"): Google Play doesn't allow the question, and the system may show nothing.
- **The root layout imports `src/shared/reviewPrompt.ts`,** since creating the prompt is what notes the day the app was first opened. On the web it does nothing.
- **`expo-store-review` is native,** so this needs a new build: an over-the-air update made after it doesn't reach the builds before it.

## Index of the notes

Every section title this file had before 2026-12-29, by the file in `.claude/notes/` that has it now.

- **`android-performance.md`:** Android performance on the LG Stylo 6; Findings 1 to 9 (in Android performance on the LG Stylo 6)
- **`boards-and-arenas.md`:** Arenas you can see, in every game; Shared board pieces; Quit, Tunnels and Turf's CPU; Copilot's 2026-10-26 changes; The Overpass; Gates are portals
- **`dependencies.md`:** Expo SDK 58; `@tastic/profile` 0.14 and the scroll fade; The 2026-11-17 `@tastic` releases; The 2026-11-25 `@tastic` releases; The rest brought current; Shell 0.29 and hud 0.44; Shell 0.30 and the 2026-12-09 updates; Shell 0.31; On the 2026-12-13 package releases; Shell 0.45.1; Shell 0.46.0; The 2026-12-31 package round
- **`fleet-audits.md`:** Drift audit and shared-package extraction; Fleet-wide drift audit round 2; Fleet-wide drift audit round 3; Fleet package extraction round 2; Audit fixes; Mainframe label and achievement toasts; Audit fixes and `@tastic/profile` 0.12; Rules decided in the fleet review
- **`how-to-play.md`:** How-to-play guide; How to Play over the board
- **`icons-and-stores.md`:** Icons and splash; Release prep; Portrait screen optional on Google Play
- **`input.md`:** Gesture worklets leaked the screen through runOnJS; Swipes that land; Keys in the iOS app on a Mac
- **`match-screen.md`:** Overlay cards and Blur; In-game back/settings on desktop web; Unlock toasts; Result card buttons side by side; In-match chips: the shell's MatchChips; The back block moved to the shell
- **`pack-structure.md`:** Overview as it stood; Pack structure; Snake in the pack; Architecture; LightCycles is Trap; Home (in Pack structure); Identity (in Pack structure); Saved data (in Pack structure); Seat 2 (in Pack structure); The name stays DuelTastic (in Pack structure)
- **`parties.md`:** Parties: three and four players; Four riders on the LG Stylo 6
- **`project-and-tooling.md`:** Commands; Commits; Tooling; Testing; CI; Web dev server memory; Metro cache key
- **`release-1-3-0.md`:** Decided for 1.3.0; Review for 1.3.0
- **`riders-and-glide.md`:** Smooth riders in Turf and Tag; Rider heads: white ring, thin black line, over the trail; Crash daze; LightCycles' head on the shared glide; Glides on the frame clock; Late steps on slower phones; Timed Shield
- **`screen-and-device.md`:** Settings and Lock Orientation; The OS turns tablets; OS portrait lock; Keep Awake; Status bar: per-screen options; Full Screen in Turf and Tag
- **`setup-and-controls.md`:** The seat button; 2 Player seats keep their half; Control schemes match Snake's; Captions stay on one line; A pale color reads as text
- **`tag.md`:** Tag
- **`turf.md`:** Turf; Crash Sends Home flies the rider home
- **`web.md`:** Web on games.infinitetoken.com; Skia on web; `@tastic/profile` 0.16 and the web release check; Search and link previews
