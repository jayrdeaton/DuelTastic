# Seat buttons, 2 Player's halves, control schemes

Detail and history behind `.claude/CLAUDE.md`, moved here word for word on 2026-12-29. When two entries disagree, the later date wins.

## The seat button (2026-10-17)

Solitaire's player button is now the fleet's seat control (Jay), the same change Snake made on 2026-10-16. Each lobby seat is ONE button opening ONE dropdown: a chip in the seat's color (the profile's tag, the guest icon, or the CPU's robot), the name or difficulty, and a chevron. The dropdown's top row is Color, captioned "LightCycles only" while a profile is selected (none for a guest or the CPU), and it opens a page of swatches; under it are Player, the profiles and Manage (seat 1 only) for a human seat, or Drone/Bot/Mainframe for the CPU. It replaced the profile (or difficulty) dropdown with a separate swatch button beside it. The key-scheme picker (desktop web) still sits under the button, through `secondPicker`.

- **Where it lives:** `@tastic/hud`'s `PlayerSetupPanel` draws `@tastic/profile`'s `ProfilePicker` (human seat) or its new `OptionPicker` (CPU seat), both with a `colorSection`, and places the dropdown itself with `useZoneClampedAlign`, so it stays in that player's half in 2 Player. `lobby.tsx` only passes `colorCaption='LightCycles only'` to both seats. Its own `p1ColorAlign`/`p2ColorAlign`/`p2CpuDifficultyAlign` placement code is gone, with the imports only it used (`useWindowDimensions`, `useZoneClampedAlign`, `getInlineColorPickerContentSize`, `getColorPopoverId`, `getCpuDifficultyPopoverId`, `LABELED_DROPDOWN_POPOVER_WIDTH`, `getLabeledDropdownContentHeight`).
- **The CPU seat always has a Color row:** every LightCycles difficulty is a real opponent (there is no "None" like Snake's), so `showColor` keeps its default.
- **The other seat's color** is faded with an X on the swatch page (2 Player), or marked with a swap icon and pickable in Vs CPU, where picking the CPU's color swaps the two (the same `handleSeatColorChange` swap as before). LightCycles' default colors (`#2196f3`, `#f44336`) are in the 20-color palette, unlike Snake's.
- **A color pick follows the profile, not the seat:** `seatColors.profileColors`, by profile id, read through `@tastic/profile`'s `profileSeatColor` and written with `setProfileColor({ profile, color })` (`persistSeatColor`). A pick is kept through a switch to another profile and back, a move to the other seat and a relaunch. Picking the profile's own color, giving the profile a new color of its own (any game's Profiles screen) or deleting it drops the pick; a rename keeps it. The swatch page dots the profile's own color while a pick is in effect. The old per-seat `profileOverride` is dropped on rehydrate, so every profile starts on its own color once, and `handleP1ProfileSelect`/`handleP2ProfileSelect` no longer clear anything (they still pre-fill the key scheme). The mount/reapply effect still isn't keyed on `profileColors`: the reducer only drops a pick alongside something that effect already tracks (the profile's own color, or the seat's selection when the profile is deleted). This app's widened `Profile` (with `keyScheme`) passes straight in, since both only read `id` and `color`.
- **Checked on web only** (2026-10-18, the production `/lightcycles` export at 1280x800, Vs CPU): seat 1's dropdown shows Color, Player and Manage, the color page marks the CPU's color with the swap icon, and picking it swaps the two seats' colors. Not checked on a device, in 2 Player or with a profile selected. No new tests (`lobby.tsx` has none); `npm run verify` passes.
- **On the released packages (2026-10-17):** `@tastic/profile` ^0.15.0 (`OptionPicker`, `colorSection.takenValue`/`allowSwapTaken`, the per-profile seat-colors slice; a breaking change to the slice's shape) and `@tastic/hud` ^0.21.0 (the new `PlayerSetupPanel`; `cpuDifficultyAlignOverride` is gone). Both are published, and `package.json` has the ranges, so a fresh `npm install` gets them (until 2026-10-17 this ran on packed local builds installed with `npm install --no-save`). `@tastic/profile` ships native code, so this needs a new native build; an OTA update can't carry it.

## 2 Player seats keep their half (2026-10-19)

**Since 2026-11-06 nothing follows the tilt** (see "The OS turns tablets"): the loadout reads the window's shape, so phones are always face to face. The rest is history.

The lobby's 2 Player panels ignore the tilt and stay face-to-face (P1 in the bottom half, P2 in the top half), the same fixed split /game always plays on, so each player keeps the same half of the phone from the lobby into the match (`fixedSeats` in `lobby.tsx`, fed to `useDualZoneLayout`). Following the tilt used to put P1 at the phone's top end in landscape or upside down, then move them on Ready. Vs CPU still follows the tilt. AirHockey, BoxHockey, Pong and Snake got the same fix the same day, each matched to its own board. Checked on a simulator with a faked tilt in those four, not here, and not on a device.

## Control schemes match Snake's (2026-10-20)

Jay: the lobby's control picker (desktop web) offers the same five schemes as Snake, each naming its powerup key: Mouse+Click, WASD+Q, Arrows+Space, IJKL+U, Numpad+Enter. Every game gets every scheme; removing one players already use is a regression (Jay). `KeyScheme` is `'mouse' | 'wasd' | 'arrows' | 'ijkl' | 'numpad'` (`KeyboardScheme` excludes `'mouse'`); `ACTIVATE_KEYS` is in `constants/game.ts`, and Numpad's NumpadEnter is matched by code, like its direction keys (a numpad key's `.key` flips with NumLock). The mouse drags and clicks on every seat whatever its scheme (`TouchInputLayer.web.tsx`'s pointer listeners are always on, and in 2 Player each seat's drags only count in its own half), so picking Mouse only turns that seat's keys off. `utils/keyControls.ts`'s `resolveKeyAction` is the keydown lookup (which human seat owns a key, and whether it steers or uses the powerup; a Mouse seat owns none), tested in `keyControls.test.ts`. Checked live on web (the 2 Player lobby at 1280x800: the picker's labels, and picking Mouse saves it); a match with a Mouse or Numpad seat was not played.

## Captions stay on one line (2026-12-31)

With one person the settings are a list, and the row shows the picked option's `description` under its name, beside the value. At 375 wide seven of them took two lines, so every row under them moved, and Turf's Rules caption was cut to "The first ...". Every option of every game was picked at 375 and 360 wide, on the web, and measured:

- **Shorter now:** the arenas ("Scattered blocks", "Walls with gaps", "Safe crossing", "Over or under", "Linked warps") and Tag's rules ("Last It loses", "Last It is out" in a party, "Least wins").
- **Gone:** the captions of Turf's Crash Ends Round and Crash Sends Home. Their names fill the row and say it already.
- **Round lengths are "1 Min", "1½ Min" and "30 Sec",** not Minutes and Seconds: at 360 the value left no room for the row's own title, "Round length".
- **Still cut by a letter at 360:** "Trail speed" beside "Slow (Off)" (Trap). The wording is Jay's. "Control scheme" is cut beside the longer schemes in a narrow window at a computer, the only place that row shows.

## A pale color reads as text (2026-12-31)

With a yellow player 1 in light mode, READY?, a card's score and title and Tag's "IT" were close to white on white (about 1.3 to 1). Wired the way PuckTastic and Tastic-Starter are:

- **`paletteTone: readableTone`** (`@rific/auto-paper`) in `src/pack.ts`: the theme's colors, which are its text, come out dark enough to read.
- **`seatTheme` beside it,** or the shell takes the seats' colors from the theme and saves the darker shade as the player's pick.
- **`src/shared/playerColors.ts`** has the colors as picked for everything that's filled, and the shades that go on and around them. The boards, icons, guide pictures, cards and pills read from it, so a trail stays the yellow that was picked.
- **`src/providers.tsx`:** `DialogAccentProvider` with player 1's color as picked, for the dialogs' main buttons.
- **"IT" in Tag's pill** takes the color that reads on the player's own, dark on yellow.
- **Stats still record the color as picked,** and Colors names it as the picker does (`colorName` in `playerColors.ts`). It used to show the code, like #2196F3. A color that isn't on the picker still shows its code.
- **Checked** on the web in light and dark with a yellow player 1: every page, each game's cards, countdown, board, results and match card with one, two and four people.
