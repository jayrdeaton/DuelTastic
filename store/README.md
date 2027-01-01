# App Store

Everything the iOS listing needs. Google Play's checklist is `store/google-play.md`. The text lives in `store.config.json` (repo root), which `eas metadata:push` sends to App Store Connect. The rest is set by hand in App Store Connect once and carries over to later versions.

## Pushed by EAS Metadata (`store.config.json`)

Title, subtitle, promotional text, description, keywords, marketing/support/privacy URLs, copyright and categories (Games > Action, Casual). Not the age rating: see Age rating under "Set by hand" (removed from `store.config.json` 2026-11-11).

```bash
eas metadata:lint
```

```bash
eas metadata:push
```

`push` needs the app record to exist in App Store Connect and edits its editable version, setting its number to `store.config.json`'s `apple.version`. Keep that equal to `app.json`'s `expo.version` and bump both together: without it, push sends no version number and Apple refuses the version step (copyright, promo text, description, keywords, support and marketing URLs) while the rest goes through.

**DuelTastic is a new app record (2026-10-25), bundle ID `com.infinitetoken.DuelTastic`, not created yet.** `eas submit` creates it on the first upload (it asks for the name: DuelTastic, which has to be unique on the App Store), or create it by hand first. LightCycles' record (bundle ID `com.infinitetoken.LightCycles`, created as LightCyclesTastic, its 1.1.3 turned down by App Review with Snake and Solitaire as too many similar apps) is left as it was: DuelTastic replaces it, and LightCycles and Snake are two of its games. Everything under "Set by hand" below lives on a record, so it all has to be filled in again for DuelTastic's. The listing says "over 120 achievements", in the description and 07-stats' caption, not the exact count (128 on 2026-12-01: Trap, Turf and Tag 30 each, Snake 33, the party's five), so achievements added in an over-the-air update don't need a store update (Jay, 2026-12-01). Only a catalog falling under 120 would make it untrue.

Limits: title 30, subtitle 30, promotional text 170 (editable any time without review), description 4000, keywords 100 in total with the commas. Keywords don't repeat words already in the title or subtitle ("four", "duel", "games", "ads" are indexed from the subtitle; "DuelTastic" is one word, so it does NOT match a search for "duel" on its own, which is why the subtitle says it).

`releaseNotes` (What's New) is left out for the first version, which has none. Add it to `info.en-US` for every later version.

**What's New for 1.5.1** (in `store.config.json`, 362 characters). It covers everything since 1.3.0, the version live in the stores on 2026-12-31 (1.4.0 and 1.5.0 never went there). The keyboard on a Mac or an iPad isn't in it, since nobody has tried it on either yet:

> • Settings has its own full page
> • Pale player colors, like yellow, are easy to read in light mode
> • In 2 Player Snake, Play Again waits for both of you
> • Scores fade out of a snake's way
> • Achievements show below the top buttons, not over them
> • Quieter button sounds
> • Color achievements count only your own wins
> • Deleting a player takes their stats with them

**What's New for 1.3.0** (413 characters; Jay, 2026-12-09: ship the new UI as 1.3.0; 2026-12-14: the Players button, Remove, the corner scores and Stats added, and the phone's profile pick in the opponent menu dropped, since the Players button replaced that menu):

> • Pick who's playing from the new Players button: people, CPUs and their level
> • Remove a player from their own seat's menu
> • Every player's score in their own corner of the board
> • Playing alone, each game's options are one simple list
> • Stats opens on player 1's profile
> • Cleaner menus and result cards
> • How to Play from Settings, even in the middle of a match
> • The warp arena is called Portals in every game

**What's New for 1.2.0** (326 characters):

> • Three and four riders in every game: up to four people on an iPad, and CPUs to fill the seats on any device
> • Five party achievements
> • Smoother play and quicker starts, most of all on older phones
> • How to Play opens over the board the first time you play each game
> • Favorite a player to keep them at the top of every list

## Screenshots (uploaded by hand)

DuelTastic's set (2026-11-11), eight captioned shots on the iPhone and the iPad and seven on Android (Tag and Snake joined the iPad set on 2026-11-12, captured at the Large grid: their riders and snakes are small on the 13" board, and Jay kept them) (`store/google-play.md`), the same captions on every device but the party's (`store/screenshots.json`, Orbitron Bold over a dark background, LightCycles' look): 01-duel (Trap face to face), 02-home, 03-turf, 04-tag and 05-snake (each against the CPU), 06-party (Turf with four riders: "Up to Four Riders" with Maya against three CPUs on the phones, "Four Players, One iPad" with four people on the iPad), 07-cpu (Trap against Mainframe on Portals) and 08-stats. Play's alt text for each is in the captions file too.

**Recaptured 2026-12-03 for 1.2.0** (Jay: add a party shot rather than redo the set): 02-home and 08-stats on every device, since Home lost its player button and both took the Orbitron titles in late November, and the new 06-party. The five gameplay shots are still the 2026-11-11 and 11-12 captures, which match the app as it plays now. 06-cpu and 07-stats became 07-cpu and 08-stats.

**Recaptured 2026-12-15 for 1.3.0:** 02-home (the blurbs say "your opponent") and every gameplay shot (the corner pills carry each player's score), on every device; 08-stats is the 2026-12-03 capture. Search art rebuilt from the new iPhone shots. On the iPad, 01-duel is Maya against Leo at the Large grid (the `twoPlayer` scene with `--grid large`, People 2 picked from the Players button) and 06-party four people (`partyFour`, People 4). Android's are frames from `adb shell screenrecord` (it cut off or wrote a broken file on two of seven tries), since `screencap` bursts managed about one still a second on the loaded emulator; on Android the twoPlayer and party rounds ran slow, so 06-party is from 1:42 on the clock, where each ground is still in its corner. **Retaken the same day after the top pill fix** (`shared/match/Readout.tsx`): the top score pill had sat 56pt below its corner wherever one person plays, so every shot with that pill was taken again: 03-turf, 04-tag, 05-snake and 07-cpu on the iPhone and iPad, 06-party on the iPhone, and 03-turf, 04-tag, 06-party and 07-cpu on Android. 01-duel and the iPad's 06-party (people at both ends, whose top pills face them and were already in the corner), 02-home and 08-stats (no pills) stand. The search art was rebuilt from the retaken shots.

**Recaptured 2027-01-01 for 1.5.0:** 02-home on every device, since Home's rows lost their info buttons, and the iPad's 08-stats, since Stats is a centered column there now (from the `vsCpu` scene, Player set to Everyone). Home shows no player's data, so Android's came from a fresh install, not the seed. The rest are the 2026-12-15 captures, and the other 08-stats the 2026-12-03 ones: none of them shows anything that has changed. Nothing is uploaded yet.

`store/screenshots/iphone-medium/` (1206x2622) goes in the "iPhone 6.1" or 6.3" displays" slot, which App Store Connect requires (a 1320x2868 file there fails with "File dimensions are invalid"). `store/screenshots/iphone/` (1320x2868) is for the optional 6.9" slot, and `store/screenshots/ipad/` (2064x2752) for the 13" iPad slot, which is required because `ios.supportsTablet` is on. `store/screenshots/android/` (1440x2560) is Google Play's phone set (`store/google-play.md`). The order in the folder is the upload order; the first three are what search results show. The PNGs and the raw captures (`store/screenshots/raw/<device>/`) are build output, gitignored.

How they're made, on the shared `AppStore iPhone 6.9` and `AppStore iPad 13` simulators (the app-store-prep skill's `sim-setup.sh`: 9:41, full battery, dark) and the shared `Pixel_9` emulator, one at a time (other apps' sessions use them too):

1. **Seed:** `npx jest store/seed/generate.test.ts --roots='<rootDir>/src' --roots='<rootDir>/store/seed'` writes `store/seed/seed.json` (gitignored): three weeks of rounds in all four games by Maya, Leo and Priya, recorded through each game's own stats engine and achievement catalog, sound off and every How to Play seen. It then launches the pack's real store from each scene and fails if any key comes back different. Since 2026-12-03 it also plays 14 party rounds over the last ten days, so 08-stats opens on the Party achievements (they sit above every game's on the Achievements tab: four unlocked, Life of the Party partway) rather than five locked ones. Scenes: `twoPlayer` (Leo in seat 2), `vsCpu` (the CPU at its hardest, Trap on Portals), `party` (Maya against three CPUs at Normal) and `partyFour` (Maya, Leo, Priya and a guest in seat 4, the iPad only); every game has Pillars (Trap on Portals for vsCpu) and every powerup on. A person in seat 2 isn't kept across a launch (since @tastic/shell 0.29 the app opens on the CPU), so `twoPlayer` and `partyFour` save the CPU there with the people's profiles and count kept: in the loadout, pick People 2 (or 4) from the Players button and they're seated again (2026-12-15).
2. **Build with the autopilot** for the gameplay shots: `git apply store/seed/autopilot.patch` (env-gated: with `EXPO_PUBLIC_STORE_AUTOPILOT=1` at build time, each game hands every seat, the people's too, to its own CPU call, `playCpus`, `playTurfCpus`, `playTagCpus` or `playSnakeCpus`, at seat 1's level; redone 2026-12-03 for the party code, since the old patch no longer applied. Unlike the old one it doesn't wall off the cells beside the other head, and a CPU keeps clear of other heads only in a party, so a two-rider round with it may end in a head-on sooner), build (iOS: the skill's `sim-build.sh` with that variable set; Android: `npx expo prebuild -p android`, `debuggable true` on the release build type in `android/app/build.gradle` so the seed can be written, `./gradlew app:assembleRelease -PreactNativeArchitectures=arm64-v8a` with the variable set; run `npx expo prebuild --clean` first when `ios/` or `android/` is older than the app's last version bump or dependency pass), then `git apply -R store/seed/autopilot.patch`. No shipped build has it.
3. **Reseed and launch:** `store/seed/reseed.sh <udid> --scene vsCpu|twoPlayer|party|partyFour` (add `--grid large` on the iPad), or `store/seed/reseed-android.sh --scene ...` on the emulator.
4. **Capture** into `store/screenshots/raw/<iphone|ipad|android>/<name>.png`: 01-duel from the `twoPlayer` scene, 06-party from `party` (`partyFour` on the iPad), the rest from `vsCpu` (the iPad with `--grid large`; Tag on the iPhone came out a little bigger there too, but stayed on medium). Gameplay shots are frames from screen recordings (the skill's `frames.mjs`), well into a round with long trails or claimed ground; 06-party is about 30 seconds in (1:30 left), while each ground is still its own region in its corner with trails out, since later the four mix in the middle. Don't take a still or touch either simulator while one records: a still on the other simulator stalled a recording for 40 seconds. iOS 27's simulators show the pinned full battery as charging: `xcrun simctl status_bar <udid> override --batteryState discharging --batteryLevel 100` after `sim-setup.sh` gives the plain white one the set has. 08-stats is the Achievements tab, since the Stats tab's Everyone totals count both seats of every two-player round (51 wins and 30 losses from 61 played) and read as a mistake out of context.
   - **Snake on the iPhone** (medium grid) mostly ends in a head-on within 10 seconds under the autopilot, so play games without recording and start a recording only once one has passed 25 seconds (2026-12-15: about one game in six; 05-snake is 62 seconds into a 75-second one).
   - **A JS-only change after the simulator build** needs no Xcode rebuild: export a Hermes bundle with the autopilot on (`EXPO_PUBLIC_STORE_AUTOPILOT=1 npx expo export:embed`, then `hermesc -emit-binary -O`) and swap it in for the installed app's `main.jsbundle` (2026-12-15, the top pill fix).
5. **Compose:** the skill's `compose.mjs store/screenshots.json`.

## Header and search results art (uploaded by hand, optional, iOS 27+)

`store/screenshots/header.png` (3840 x 1646) and `store/screenshots/search.png` (3840 x 2560), gitignored like the screenshots, with Google Play's feature graphic beside them. `node store/creative/build.mjs` makes all three:

- **Header:** a real Trap round on a 21:9 board, played by the app's own engine with the CPU's AI riding both seats, drawn the way the board draws trails and heads (the classic skin's white ring and black line) in the seats' blue and red, at the tick where both heads are inside Apple's safe area with the most trail on the board. No words: the app's name sits right under it. The round is played on a board inside what every device shows of the header in App Store Connect's Device Preview (x 384-3456, y 260-1220, within the iPhone's x 330-3510 and iPad landscape's y 190-1290), the best of 200 seeds by trail times how evenly it covers both halves (2026-11-12: the first header's round filled the whole 21:9, and its trails ran off the bottom on iPad landscape and off the sides on the iPhone).
- **Search results:** "Four Duel Games" at 250px in Orbitron across the top over "Trap, Turf, Tag and Snake. Two players, one phone.", and under it the four games fanned out in phones running off the bottom, in Home's order (`store/screenshots/raw/iphone/01-duel.png`, `03-turf.png`, `04-tag.png`, `05-snake.png`, so take the screenshots first), on the app's black lit blue and red. **Redrawn 2026-11-13** to fill the card: the store shows the whole 3:2 on iPhone, not the top strip App Store Connect's preview showed, and the 2026-11-11 version, kept to that strip and the template's middle, read as mostly empty in the store.
- **Play's feature graphic** (`google-play/feature-graphic.png`, 1024 x 500): the first header's full-bleed round (Play shows all of its graphic), cropped to Play's shape.

Each comes with `-safe.png` (the safe area in yellow: for search, the card's 200px margin) and `-384.png` previews, rendered through the app-store-prep skill's `creative.mjs`. Upload the header and search art in the version's Product Page Information > Header and Search Results, then check both with Preview. The header has no words, so it can go on every localization; the search image's words are English, so it goes on English only.

## Set by hand in App Store Connect

**App Privacy** (Jay, 2026-11-11, following Expo's store privacy guide, https://docs.expo.dev/eas-update/store-privacy-declarations/, and matching Google Play's Data safety in `store/google-play.md`): "Yes, we collect data from this app", two types, both from the over-the-air update check (expo-updates to Expo's EAS Update), and nothing the player makes (profiles, settings, stats) ever leaves the device:

| Data type | Purposes | Linked to the user | Tracking |
| --- | --- | --- | --- |
| Identifiers, Device ID | App Functionality, Analytics | No | No |
| Diagnostics, Crash Data | App Functionality | No | No |

The Device ID is the random client ID expo-updates makes at install and sends with every update check; the crash data is the IDs of updates that failed to launch and the launch error, sent back with the next check. The privacy policy at https://games.infinitetoken.com/privacy already describes the check and its random installation ID. There's no tracking, so no App Tracking Transparency prompt. Revisit it if analytics, crash reporting, ads or accounts are ever added.

**Age rating** (by hand until eas-cli can send it): Apple has required an answer to its Social Media question since September 2026, and eas-cli 27.7.2's metadata schema has no `socialMedia` field, so a push with `advisory` updates everything else and then fails ("You must provide a value for the attribute 'socialMedia'"). It's out of `store.config.json`; answer it in App Store Connect (App Information, Age Rating). Every content question None: no cartoon, fantasy or realistic violence (riders crash into walls and trails; nothing is hurt), no horror, mature themes, profanity, substances, sexual content, medical or wellness topics, contests or simulated gambling. No gambling, loot boxes, ads, messaging or chat, user-generated content, social media, unrestricted web access, parental controls or age assurance. Not made for kids (no Kids category). The result is 4+. Put `advisory` back once eas-cli's schema has `socialMedia`.

**App Review Information:** sign-in not required. Contact: name, email and phone (the phone stays out of `store.config.json`, which is public). The same notes go in TestFlight's Test Information (Beta App Review Information) for the first build tested outside the team. Notes (rewritten 2026-11-08 for the OS turning tablets and the opponent button; the setup screen, the iPad and How to Play updated 2026-12-04 for 1.2.0's parties and How to Play over the board):

> No account or sign-in is needed, and there are no in-app purchases or ads.
>
> DuelTastic replaces two apps submitted earlier, LightCyclesTastic and SnakeTastic, which App Review declined under guideline 4.3 as too similar to our other apps. Following that feedback, both are now games in this one app (LightCycles is now Trap), alongside two new games, Turf and Tag.
>
> DuelTastic is four games in one app (Trap, Turf, Tag and Snake): pick one from the Home screen. Each game opens on a setup screen, where the button beside player 1's own picks who plays: how many people, how many CPUs and the CPUs' level (in Snake, one person and no CPUs plays alone).
>
> Two Player is played face to face: each player swipes in their own half of the screen to steer, so the top half's buttons and text are upside down on purpose.
>
> Three or four riders can play too: CPUs take the extra seats on any device, and on an iPad up to four people play, each in their own area of the screen, with the buttons and text on the far side upside down on purpose.
>
> The iPhone stays in portrait. The iPad turns with the device. On an iPad held sideways, a game for two in Trap, Turf and Tag keeps its tall face-to-face board in the middle of the screen, the same board as on a phone, and Snake's board fills the screen, with two players side by side. A game for three or four fills the screen in every game.
>
> Player profiles are shared through an App Group with other Tastic games by the same developer, if any are installed. No profile, progress or other game data leaves the device.
>
> Each game shows its How to Play cards over the board the first time a match starts, and the match waits until they're closed. Tap Skip to go straight to it. The button at the end of each game's row on the Home screen shows them again.

**Content Rights:** the app contains third-party content, and the rights are covered: the Orbitron font (SIL Open Font License) and Material Design Icons (Apache 2.0, via @expo/vector-icons). The sound effects in `assets/sounds/` are Jay's own: he generated them himself (confirmed 2026-10-21). Snake's in `src/games/snake/sounds/` are his too: the six files are byte-identical to the retro set in `~/Developer/Sounds/soft/`, the set he generated for the Tastic games (checked 2026-11-12).

**Pricing and Availability:** Free, all territories except China mainland (needs a government game approval number) and Vietnam (needs a game license from a local company), the same as SolitaireTastic. Apple Silicon Mac unticked for now: not yet run on a Mac. Mac goes on once Jay has run the app on his own Mac (decided 2026-12-30: app by app, starting with How Big?): same build, same version number, only the tick changes. Apple Vision Pro stays unticked: never run on it.

**Export compliance:** already answered by `ITSAppUsesNonExemptEncryption: false` in `app.json`, so App Store Connect doesn't ask.

**Accessibility (optional):** Dark Interface could be claimed (the app is dark by default and follows Settings' appearance). Nothing else until each feature has been checked on a device. Apple asks per feature (VoiceOver, Larger Text, Dark Interface, Reduced Motion and so on), and a claim that doesn't hold up is worse than none.

**Version release:** automatic after approval (Jay, 2026-11-12: nothing to wait for; 1.0.0 submitted that day with PuckTastic and CardTastic).

## Shipping a version

1. `npm run verify`
2. `jrd ship build production`
3. `eas submit -p ios --profile production` (uploads the build to TestFlight)
4. `eas metadata:push`
5. Upload the screenshots, and the header and search art, if they changed
6. In App Store Connect: pick the build, fill in anything new above, and Add for Review
