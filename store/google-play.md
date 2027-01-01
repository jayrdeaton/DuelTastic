# Google Play

DuelTastic for Android ships through Google Play, from the Infinite Token organization developer account (the one Lumber opened, 2026-11-11). The Android app is this repo's Expo app, package `com.infinitetoken.dueltastic`, built by EAS as an app bundle (`.aab`); Google signs it for the store with the Play App Signing key, and EAS keeps the upload key. It's a new app on Play: no Tastic game has been there before.

Checked 2026-11-11 against Play Console Help, the Developer Program Policies and Expo's store privacy declarations for EAS Update.

## What Google asks of DuelTastic

- **Target API level:** 36 (Android 16), Expo SDK 58's default, so nothing is set.
- **Selling:** nothing is sold, in the app or anywhere else, and there are no ads.
- **Account deletion:** no accounts. Player profiles are names and colors kept on the device.
- **Permissions:** `app.json`'s `android.blockedPermissions` takes out what Expo's template asks for and DuelTastic never uses (`READ_EXTERNAL_STORAGE`, `WRITE_EXTERNAL_STORAGE`, `SYSTEM_ALERT_WINDOW`). What's left is the network (the update check), vibration (haptics) and `MODIFY_AUDIO_SETTINGS` (expo-audio's sound effects). None needs a declaration form. No `AD_ID`.
- **Shared profiles are iOS and web only:** `@tastic/profile` has no Android store (its App Group bridge is Apple's), so on Android each Tastic game keeps its own profiles. The Android description leaves out the iOS line about sharing them.
- **The icon:** Android draws `app.json`'s adaptive icon (`android-icon-foreground.png` and `android-icon-monochrome.png` over `#050505`, made by `store/creative/android-icons.py` from the iOS icon), so the trails run off the edge as on iOS, a launcher's mask never cuts the folds or heads, and themed icons work.
- **Tablets and Chromebooks:** Android 16 ignores the portrait lock on screens 600dp and wider, so a tablet turns with the OS, as the iPad does (CLAUDE.md, "The OS turns tablets").
- **Portrait screen optional (2026-11-21, in `app.json` since 2026-11-25):** `app.json`'s `"orientation": "portrait"` puts `android:screenOrientation="portrait"` on the main activity, and Google Play reads that as a required `android.hardware.screen.portrait`: devices without a portrait screen (some Chromebooks and desktops, Google Play Games on PC, Android XR) can't install the app, and Play Console flags it before review ("Required hardware feature declarations are restricting your app's availability"; "Proceed anyway" still sends it, as it did for HexFleet's first Android build). `plugins/withOptionalFeatures.js` (Lumber's, with only the portrait screen) declares it `android:required="false"`, and the activity still asks for portrait. It's the last entry in `app.json`'s `plugins` (`"./plugins/withOptionalFeatures"`, added 2026-11-25 right before a build of both platforms, since the line moves both fingerprints; the file alone moves neither). Builds from then on declare the portrait screen not required.
- **ARM only (2026-11-12):** `eas.json`'s production profile builds Android for `armeabi-v7a` and `arm64-v8a` only (`android.env.ORG_GRADLE_PROJECT_reactNativeArchitectures`). With all four architectures, Skia's native libraries ran EAS's free Android machine (4 CPUs, 16 GB) out of memory and Gradle was killed ("Gradle build daemon disappeared unexpectedly"). Every Android phone is ARM, so only x86 emulators and some Intel Chromebooks lose out. CardTastic has no Skia and builds all four. The iOS fingerprint doesn't read `eas.json`, so the iOS builds are unaffected.
- **Native compile kept in memory (2026-12-01):** ARM only and two Gradle workers weren't enough: no cloud Android build of a Skia app had finished (DuelTastic's last was canceled at 45 minutes on 2026-11-12), and the Android releases so far were built on the Mac (`jrd ship build production --local`). Three of Skia's 19 C++ files take 2.4, 2.4 and 3.9 GB each to compile (measured in PuckTastic, armeabi-v7a), and ninja starts them together whatever `--max-workers` says, for both architectures at once. `gradle/eas.init.gradle`, loaded by `eas.json`'s `gradleCommand` and byte-identical in PuckTastic and HexFleet, compiles one native library and architecture at a time, Skia one file at a time, and Skia without debug info (the biggest file then takes 3.1 GB). Neither fingerprint changes. HexFleet's session reported a whole local Gradle release of HexFleet passing with it (8 min 26 s, 10.1 GB at the peak). DuelTastic itself hasn't been built with it yet, and no cloud build has been tried.

## Jay's steps, in order

1. **Finish the developer account** if it isn't yet (Lumber's `store/google-play.md`, steps 1 and 2: the payments profile, the $25 fee, then identity, organization and website verification).
2. **Create the app** (Play Console, Create app): name DuelTastic, default language English (United States), Game, Free, and the declarations.
3. **Fill in App content** (the answers below), the **store listing** and **store settings**.
4. **Build:** `jrd ship build production`, picking All. The first Android build makes the upload keystore on EAS.
5. **Upload the first bundle by hand** in Play Console (Production, Create new release): Google's API can't create an app's first release, so `eas submit -p android` only works from the second one on, with a service account key.
6. **Send for review** (Publishing overview). A new account's first app can take several days.
7. **After it's live:** add `googlePlay: 'https://play.google.com/store/apps/details?id=com.infinitetoken.dueltastic'` to DuelTastic's entry in Games-Web's `src/constants/site.ts`, and the same link to InfiniteToken-WWW's and JayDeaton-Web's cards (the site-alignment skill checks them).

Every later version: `jrd ship build production`, `eas submit -p android --profile production`, the release notes, then send for review.

## Store listing (main store listing)

**App name** (30 at most): `DuelTastic`

**Short description** (80 at most, 76 used):

> Four duel games in one: Trap, Turf, Tag and Snake. Play a friend or the CPU.

**Full description** (4000 at most; the iPhone text with two Android changes: "phones and tablets", and no line about profiles shared between Tastic games):

```
Four arcade duel games in one app: Trap, Turf, Tag and Snake. Play your friends on one device, or the CPU. No ads, no accounts.

• Trap: the classic light-trail duel. Every rider leaves a solid trail, so box your opponent in and be the last one riding. Five arenas and six optional powerups
• Turf: loop out from your ground to claim more of the board, and cut your opponent's trail before they get home. Most ground at the buzzer wins
• Tag: the playground classic. Catch your opponent, then run before they catch you back
• Snake: the arcade classic. Eat, grow, and keep off the walls. Play alone for a high score, or against up to three more snakes
• Two Player face to face on one device, up to four people on a tablet, or One Player against up to three CPUs at three difficulties
• Set each game's speed, grid size, rules and optional powerups
• Player profiles, stats, and over 120 achievements
• A match pauses when you leave the app
• Light and dark mode, on phones and tablets
• Plays offline

Part of the Tastic family of games.

Open source on GitHub: https://github.com/jayrdeaton/DuelTastic
```

**Release notes** for the first release (500 at most): `DuelTastic's first release on Android.` Every later version: the App Store's What's New (`store/README.md`), with "a tablet" for "an iPad" where it says one (1.2.0's did, 1.3.0's and 1.5.0's don't).

**Graphics** (in `store/screenshots/google-play/`, gitignored):

- **App icon:** `icon-512.png`, 512 x 512, 32-bit PNG with alpha, from `assets/images/icon-dark.png`. Google rounds its corners itself.
- **Feature graphic:** `feature-graphic.png`, 1024 x 500, no alpha: a real Trap round on the App Store header's whole 21:9 (`store/creative/build.mjs`, the app's own engine with the CPU's AI riding both seats; the App Store header itself plays its round on a smaller board since 2026-11-12, so no device cuts it), cropped to Play's shape around the middle, where both heads are. No words.
- **Phone screenshots:** `store/screenshots/android/`, 1440x2560, seven shots, with alt text (from `store/screenshots.json`):
  1. Two Players, One Phone: "Trap played face to face: two riders' light trails filling the board, one player at each end of the phone"
  2. Four Duel Games: "DuelTastic's Home screen listing its four games: Trap, Turf, Tag and Snake"
  3. Claim the Most Ground: "Turf against the CPU: each rider's colored ground spreading over the board, a trail looping out from it"
  4. Tag, You're It: "Tag against the CPU: the rider who is It glowing as it chases the other between pillars"
  5. Up to Four Riders: "Turf with four riders, one player against three CPUs, each rider's colored ground spreading over the board"
  6. Take On the CPU: "Trap against the hardest CPU, Mainframe, on the Portals arena"
  7. Over 120 Achievements: "The Achievements tab: the party achievements, four unlocked and one partway, above each game's list"

  Snake is left out for now: on the emulator, which was thrashing for memory at the time, its heads were drawn apart from their bodies or not at all. That was the slow JS thread fixed since (CLAUDE.md, "Android performance on the LG Stylo 6"), and Jay played 1.2.0 on his Stylo on 2026-12-03 and found it worked well, so Snake can join the Android set at the next reshoot (Play takes eight). Home was recaptured on 2026-11-12 with `@tastic/shell` 0.8.1, which lets its blurbs wrap to three lines (two cut them off on this 411dp phone).

**Recaptured 2026-12-03 for 1.2.0:** Home and the stats screen again (Home lost its player button and both took the Orbitron titles in late November), and the new Up to Four Riders (06-party: Turf, Maya against three CPUs, from the seed's `party` scene, a still from a burst of `screencap`s about 25 seconds in). The other four are the 2026-11-11 captures. Jay's LG Stylo was plugged in at the time, so every adb command named the emulator (`ANDROID_SERIAL=emulator-5554`; `reseed-android.sh` goes through it too). The emulator showed a notification icon by the clock in demo mode until each notification was snoozed (`adb shell dumpsys notification --noredact`, then `cmd notification snooze --for 86400000 '<key>'` for each key).

**Recaptured 2026-12-15 for 1.3.0:** Home and the five gameplay shots, so all seven but the stats screen are new (Home's blurbs say "your opponent", the corner pills carry the scores). Frames from `adb shell screenrecord`, not `screencap` bursts, which the loaded emulator gave about one a second. The time zone was set first (`adb shell service call alarm 3 s16 America/Chicago`), and the demo status bar shows Wi-Fi and the battery only (`network -e mobile hide`), as the earlier set did. Snake still isn't in the set: two recordings of it failed, so it waits for Jay's call and another try. After the top pill fix the same day, 03-turf, 04-tag, 06-party and 07-cpu were taken again with the pills in their corners (01-duel's top pill faces player 2 and was already in its corner; Home and the stats screen have none).

**Recaptured 2027-01-01 for 1.5.0:** Home only, since its rows lost their info buttons. A plain release build, freshly installed on the read-only emulator, with the demo status bar above and the "Set a screen lock" notice snoozed. Not uploaded yet.

How the screenshots were made (2026-11-11): the shared `Pixel_9` emulator (Android 16, dark, demo mode at 9:41), a local release build made `debuggable` (in the generated `android/`) so `store/seed/reseed-android.sh` could write the seed into AsyncStorage, built with the autopilot (`store/seed/autopilot.patch`, `EXPO_PUBLIC_STORE_AUTOPILOT=1`, reverted after). Taps went in as `adb shell input swipe x y x y 150` (a bare tap often didn't register on the loaded emulator), and the rounds were caught as bursts of `adb exec-out screencap` stills (`screenrecord` failed about half the time). Composed with the app-store-prep skill's `compose.mjs`, Orbitron Bold, the same captions as the iPhone.

## Store settings

- **App category:** Game, Arcade.
- **Tags:** up to five from Play's list, picked in the console (Arcade, Local Multiplayer, Casual, Offline and Snake fit, if offered).
- **Contact details:** email support@infinitetoken.com (public, as PuckTastic's; 2026-11-12), website https://games.infinitetoken.com/dueltastic, no phone.
- **Countries and regions** (Production, 2026-12-04): every one but Vietnam, as on the App Store (`store/README.md`, Pricing and Availability: Vietnam needs a game license from a local company). China mainland isn't on Play's list at all.

## App content

- **Privacy policy:** https://games.infinitetoken.com/privacy
- **App access:** All functionality is available without special access.
- **Ads:** No, the app doesn't contain ads.
- **Content rating** (IARC questionnaire): category Game. No violence (riders crash into walls and trails, nothing is hurt), no fear, sexuality, language, controlled substances, crude humor or gambling. Users don't interact or share content with each other online (two players share one device), no location is shared, nothing is bought in the app, and there's no unrestricted internet access. They match the App Store's answers (`store/README.md`, Age rating).
- **Target audience:** 13 to 15, 16 to 17, and 18 and over (Jay, 2026-11-11), so the Families policy doesn't apply. Play then asks whether the app could unintentionally appeal to children: the listing has no characters, mascots or child-directed words, so the answer is no unless Jay sees it differently. The IARC rating still says it suits everyone.
- **News app, government app, financial features, health:** no, no, none, none.
- **Advertising ID:** the app doesn't use one.
- **Data safety:** below.

## Data safety

Nothing the player makes (profiles, settings, stats, achievements) leaves the device. The only thing that does is the over-the-air update check (expo-updates, to Expo's EAS Update). Expo's store privacy guide (https://docs.expo.dev/eas-update/store-privacy-declarations/) gives Play's answers for it:

| Data type | Collected or shared | Required | Purposes | Why |
| --- | --- | --- | --- | --- |
| Device or other IDs | Collected (Expo is a service provider, so not shared); not ephemeral | Required | App functionality, Analytics | expo-updates sends a random client ID made at install with every update check |
| App info and performance, Crash logs | Collected; not ephemeral | Required | Analytics | IDs of updates that failed to launch, and the launch error, sent back with the next check |

- **Does the app collect or share user data?** Yes (the two above).
- **Encrypted in transit?** Yes (HTTPS).
- **Can users request deletion?** No: there are no accounts, and nothing ties the client ID to a person. Deleting the app deletes its data.
- **Delete account URL:** none (no accounts).

**The App Store declares the same** (Jay, 2026-11-11; `store/README.md`, App Privacy): the client ID and the failed-update reports, neither linked to the player nor used for tracking.
