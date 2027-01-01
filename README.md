# DuelTastic

Four arcade duel games in one app: Trap, Turf, Tag and Snake. Play a friend face to face on one device, or the CPU.

DuelTastic is a pack of grid duel games for iOS, Android, and web, grown out of LightCycles. Built with Expo, React Native, and React Native Skia, it's part of a family of games built on my open-source `@tastic` game-engine and `@rific` Expo utility packages. App Store and Google Play release in progress.

<p align="center"><img src="docs/gameplay.gif" alt="Trap gameplay: a round against the CPU on the Slow speed" width="300"></p>

## The games

- **Trap** (LightCycles until 2026-11-07): the classic light-trail duel. Every rider leaves a solid trail, walls and every trail are deadly (your own included), and the last rider still riding wins the round.
  - Five arenas: Open, Pillars, Gauntlet, Portals (paired teleporters) and Underpass (a tunnel riders can cross over and under).
  - Six optional powerups: Overdrive, Stasis, Shield, Prune, Hack and Overclock.
  - Match options: three grid sizes, three speeds, a trail speed setting, Wrap Edges, and Full Screen (the board extends into the safe area).
- **Turf:** each rider starts on a square of its own ground. Leave it to lay a trail, and get back to claim the trail and everything it loops, your opponent's ground included. Cut their trail before they get home. Most ground at the buzzer wins.
  - Rules: a crash ends the round or sends the rider home, and an option to cross your own trail. Rounds of 1, 2 or 3 minutes.
  - Seven optional powerups: Dash, Frost, Mud, Fence, Tangle, Gust and Sod.
- **Tag:** the playground classic. One rider is It: catch the other to make them It, then run.
  - Rules: Hot Potato (whoever's It at the buzzer loses) or Least Time It. A Pillars or Open arena, and rounds of 30 seconds to a minute and a half.
  - Five optional powerups: Dash, Freeze, Mud, Safe and Tangle.
- **Snake:** the arcade classic. Eat, grow, and keep off the walls and every snake. Play alone for a high score, or against the CPU or a friend's snake.
  - Five arenas, Wrap Edges, Full Screen, three grid sizes and three speeds.
  - Six optional powerups: Sidewind, Coldblood, Scales, Constrict, Mesmerize and Frenzy.

## Features

- **One app, one Home:** pick a game from the list, and its loadout opens on who's playing (seat 1). Alone, its settings are a list, each with its name and what's picked; when players share the screen they fold into a row of dials. Each game shows its How to Play cards over the board the first time it's played, and its rules button replays them.
- **Who's playing, kept across games:** each loadout's Players button picks how many people, how many CPUs and their level (three per game: Drone, Bot and Mainframe, or Snake's Garter, Rattler and King Cobra; Snake can be played alone). It's kept for the whole pack, so the same people stay set up from one game to the next; a person in seat 2 goes back to the CPU when the app is next opened. Each person has their own seat button, for their profile or Guest (a guest reads P1, P2 and so on) and their color, and Remove in its menu takes that seat out. CPUs take colors that stand apart from everyone's. In 2 Player on a phone, players sit face to face, each steering in their own half of the screen.
- **Three and four riders:** on an iPad, a 10-inch Android tablet or at a computer, every game's Players button goes up to 3 and 4 people, and on any device CPUs can fill the seats left: one person against two or three of them, or two people beside one or two. Everyone steers in their own area (or on their own keys): the whole screen for one, a half for two, a quarter for four. A round goes on until one is left: last one riding in Trap, most ground in Turf, heats of Hot Potato in Tag, last snake alive in Snake. Each player reads their own countdown, place and Play Again the right way up.
- **A readout for every player:** each player's own pill sits in their corner of the board with their score (rounds won, ground taken, It or running, the clock) and the powerup they hold, and fades while a rider passes under it.
- **Controls:** swipe to steer on touch devices. At a computer (a browser, or the iOS app on a Mac) each player picks the mouse, WASD, the arrow keys, IJKL or the numpad, each with its own powerup key.
- **Player profiles:** saved names, colors and tags, each edited on its own Edit Profile screen (from Profiles, or Settings' Profile row for whoever is in seat 1). A profile made from seat 1's Manage is picked for seat 1. On iOS the roster is shared with my other games through an App Group, and on games.infinitetoken.com through the browser's storage. A profile's color pick for a seat is kept for this pack only.
- **Stats and achievements:** each game keeps its own stats and its own achievements (123 in all: Trap, Turf and Tag 30 each, Snake 33), and five more are for rounds of three and four. One stats screen, opening on player 1's profile, filters by player and by game, with per-profile and device-wide records, player rankings and day streaks. Unlocks show as toasts; in 2 Player each player's toasts face them in their own half.
- **Settings:** your profile (or Profiles for a guest), sound, haptics, appearance, blur, Keep Awake, Edge Guard (an iOS option that makes system edge gestures need a second swipe during play), and Check for Updates. A match pauses when the app goes to the background and stays Paused until a player taps Resume.

## Under the hood

- **One pack, four games.** `src/pack.ts` lists the games. Each is one `GameDefinition` (`src/games/<id>/index.ts`) that hands the shared shell ([`@tastic/shell`](https://www.npmjs.com/package/@tastic/shell): Home, the loadout, stats, profiles, settings and the store) its settings, loadout menus, play screen, stats and How to Play cards. The shell and shared code never import a game, and no game imports another; ESLint enforces it.
- **Pure, deterministic engines.** Each game's rules are plain TypeScript (`gameEngine.ts` for Trap, `engine.ts` for Turf and Tag, `snakeEngine.ts` for Snake): a tick takes a state and returns the next one, with randomness injected so tests can seed it. Rounds run on `requestAnimationFrame` loops that stop cleanly on pause.
- **CPU opponents.** Trap's CPU flood-fills ahead of each legal turn to measure how much open space it leaves, understanding portals, tunnels and wrap-around edges; Snake's measures the same room and how near each turn brings it to the food. Turf's plans loops out from its ground and heads home when its trail is threatened. Tag's chases by the shortest way around the pillars and, when running, heads for the cell the chaser would take longest to reach. Difficulty changes how well each CPU plays and how it uses powerups, not how fast it reacts.
- **Skia rendering.** Boards, trails, snakes, death animations and powerup effects are drawn with React Native Skia and Reanimated. On web each board's host lazy-loads it only after CanvasKit (Skia's WASM build) has loaded, because Skia binds to it at module evaluation.
- **Split-screen input.** In 2 Player each player gets their own gesture zone (`@tastic/split-screen`), and popovers stay in their own player's half. On web, pointer and keyboard input replace the gesture zones.
- **Redux Toolkit + redux-persist.** One store, saved under `dueltastic:root`. Each game keeps its own keys (its settings per player, controls, achievements and How to Play progress), and the pack keeps seat 2, profiles, seat colors and app settings. Per-match state is never persisted.
- **App lifecycle.** Leaving the app mid-match pauses it. The splash screen is held until the theme, fonts and profiles are ready (`@rific/splash-gate`). Over-the-air updates ship through `@rific/updater`, with failures shown as a toast.
- **Tests.** 2077 Jest tests across 111 suites cover each game's engine and CPU, input resolution, stats and achievements, the store's saved keys, every game's How to Play copy, the pause flow, and profile syncing.

## Built on

| Package | Used for |
| --- | --- |
| [`@tastic/core`](https://github.com/jayrdeaton/React-Native-Game-Core) | Seat mode from the window's shape, background pause, content bounds, themed root background |
| [`@tastic/grid`](https://www.npmjs.com/package/@tastic/grid) | Grid coordinate math, stepping, edge wrap |
| [`@tastic/input`](https://www.npmjs.com/package/@tastic/input) | Swipe/key direction resolution, key schemes, the keyboard in a browser and in the iOS app, control inversion, conflict-free seat scheme assignment |
| [`@tastic/split-screen`](https://www.npmjs.com/package/@tastic/split-screen) | Two-player zone layout and seat placement |
| [`@tastic/hud`](https://www.npmjs.com/package/@tastic/hud) | Player setup panels, dropdowns, settings, stats screen sections, How to Play guide, the pack's title lettering |
| [`@tastic/sprites`](https://www.npmjs.com/package/@tastic/sprites) | Skia board shapes (obstacles, the mystery powerup box) |
| [`@tastic/shell`](https://www.npmjs.com/package/@tastic/shell) | Home, the loadouts, the stats, Profiles and Edit Profile screens, Settings, the store and every root provider |
| [`@tastic/profile`](https://www.npmjs.com/package/@tastic/profile) | Player profiles, the seat button, roster and Edit Profile screens, per-profile seat colors, shared App Group sync |
| [`@tastic/achievements`](https://www.npmjs.com/package/@tastic/achievements) | Tiered achievement catalog, streak tracking, Redux-backed persistence |
| [`@tastic/edge-guard`](https://www.npmjs.com/package/@tastic/edge-guard) | Optional guard against iOS edge system gestures during play |
| [`@rific/core`](https://www.npmjs.com/package/@rific/core) | Redux settings slice factory, safe back navigation, Keep Awake, settled window sizing for the web canvas, whether the device is a touch screen or a computer |
| [`@rific/auto-paper`](https://www.npmjs.com/package/@rific/auto-paper) | React Native Paper theming from seed colors, light/dark appearance, and a shade of each player's color that reads as text |
| [`@rific/dialogs`](https://www.npmjs.com/package/@rific/dialogs) | The quit and pause dialogs, and the card, header and buttons the result cards are built from |
| [`@rific/skia`](https://www.npmjs.com/package/@rific/skia) | Loads CanvasKit on the web before a board draws |
| [`@rific/feedback-press`](https://www.npmjs.com/package/@rific/feedback-press) | Buttons with haptic and sound feedback, vibration, game sounds |
| [`@rific/toaster`](https://www.npmjs.com/package/@rific/toaster) | Toast notifications (achievement unlocks, update errors) |
| [`@rific/splash-gate`](https://www.npmjs.com/package/@rific/splash-gate) | Keeps the splash screen up until the theme, fonts, and profiles are ready |
| [`@rific/updater`](https://www.npmjs.com/package/@rific/updater) | OTA update checks |
| [`@rific/review-prompt`](https://www.npmjs.com/package/@rific/review-prompt) | Asks for a store rating after a few wins |
| [`@rific/focus-chain`](https://www.npmjs.com/package/@rific/focus-chain) | Peer dependency of `@tastic/profile` for form focus |
| [`@rific/scroll-view`](https://www.npmjs.com/package/@rific/scroll-view) | Peer dependency of `@rific/dialogs` and the `@tastic` screens, for their scrolling pages |

## Getting started

```bash
npm install
npm run ios        # or: npm run android / npm start (web)
```

The app uses native code that Expo Go doesn't include (the `@tastic/core` and `@tastic/edge-guard` config plugins and `@tastic/profile`'s native iOS shared-roster module), so iOS and Android run as a development build (`expo-dev-client`). `npm run ios` and `npm run android` build it locally (`expo run:*`), and `npm run client` starts the dev server for an already-installed build. `npm install` also runs `setup-skia-web` (the `postinstall` script), which copies Skia's CanvasKit WASM into `public/` for the web target.

### Checks

```bash
npm run verify     # lint (expo lint) + Jest + typecheck (tsc)
```

CI runs the same command on pushes and pull requests to `main`. `npm run build` and `npm run update` are plain `eas build` and `eas update`, so run `npm run verify` first.

## Project layout

```
src/
  app/          thin expo-router routes, each one of @tastic/shell's screens: Home, profiles, profile/[id], stats, loadout/[game], play/[game]
  pack.ts       DuelTastic: its games, its look and its store
  hero/         the light-trail wordmark and its Orbitron face, which the pack's titles share
  shared/       code two or more games use: the match flow, duel stats, powerups, player settings
  games/        trap/, turf/, tag/, snake/: one GameDefinition each
  testUtils/    shared test helpers
  __tests__/    the pack's own Jest suites (each game has its own __tests__ folder too)
  __mocks__/    manual mocks for native and Expo modules
```

## License

The code is released under the MIT License, see [LICENSE](LICENSE).

The games' names, the logo and icons, and the original artwork and audio in this repository, are not covered by that license and remain all rights reserved. If you fork it, please give your version its own name and look.
