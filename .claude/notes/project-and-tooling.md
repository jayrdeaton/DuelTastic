# Commands, commits, config packages, tests, CI, the dev server's memory, Metro

Detail and history behind `.claude/CLAUDE.md`, moved here word for word on 2026-12-29. When two entries disagree, the later date wins.

## Commands

```bash
npm run lint          # expo lint .
npm run fix            # expo lint . --fix
npm test               # Jest (111 suites, 2077 tests)
npm run test:watch     # Jest --watchAll
npm run typecheck      # tsc
npm run verify         # lint + test + typecheck
npm run doctor         # expo install --fix && expo-doctor
npm start              # Expo dev server
npm run client          # Expo dev server (dev client build)
npm run build:web       # verify, then the web export for games.infinitetoken.com/dueltastic/
```

Always run `npm run lint` before finishing any task. This is an app (`"private": true`, no publish scripts) - `verify` doesn't include a build step.

**Builds and OTA updates:** the `build` and `update` scripts are plain `eas build` and `eas update`, with profiles in `eas.json` (`development`, `preview`, `production`). Pass the profile through, e.g. `npm run build -- --profile preview` or `npm run update -- --branch production --environment production --message "..."`. Nothing in them runs `verify`, so run `npm run verify` first. An OTA update also bumps `otaVersion` in `src/constants/release.ts` (the version label players see), committed before publishing. They used to be `@rific/updater`'s `rific-updater-build`/`rific-updater-update` bins, which @rific/updater 0.7.0 removed; the package stays for its OTA update hook. `build:web` is the one exception: it chains `npm run verify &&` before the web export (see "Web on games.infinitetoken.com" below).

## Commits

Commits carry no `Co-Authored-By` or `Claude-Session` lines, and are authored and committed as Jay Deaton, with the same email as main's commits (`git log -1 origin/main --format='%an <%ae>'`), never as Claude (Jay, 2026-10-25). In a fresh cloud checkout, set `git config user.name` and `user.email` to those before the first commit.

## Tooling

Onboarded onto the shared `@infinitetoken` config packages (`eslint-config`, `jest-config`, `tsconfig`) - previously hand-rolled its own `eslint-config-expo`-based config, `jest-expo`-preset-direct config, and `expo/tsconfig.base`-extending tsconfig (the same pattern documented in [Swirlio](../Swirlio/.claude/CLAUDE.md)'s CLAUDE.md, which this migration followed).

`npx expo install --fix` + `npm update` were run as part of this pass too - confirmed clean: `npx expo install --check` reports up to date, `npm outdated` shows `Current === Wanted` for every dependency (remaining `Latest` values are all major bumps outside declared ranges, a deliberate-upgrade decision, not routine maintenance).

- `eslint.config.cjs` - `@infinitetoken/eslint-config/expo`, no local override
- `tsconfig.json` - `extends: "@infinitetoken/tsconfig/expo"`, keeps only the path-valued local bits (`paths`, `include`)
- `jest.config.cjs` - `@infinitetoken/jest-config/expo` with a `maxWorkers: '50%'` override (capping Jest's own CPU-count-minus-one default, which reliably triggers a "worker process has failed to exit gracefully" warning on this machine under multiple concurrent dev sessions) - `jest.setup.cjs` and `roots` are both auto-detected/defaulted (see below)

**`jest.config.ts` became `jest.config.cjs`, matching every non-Expo project in the fleet - no more `ts-node` gotchas.** This app (like every other Expo app) originally had `jest.config.ts` while every library/kit package used `.cjs` - a real divergence, not a justified one. `.ts` needed `import type {Config} from 'jest'` + a typed `const config: Config = ...` (a bare `export default createExpoJestConfig(...)` fails `tsc`'s declaration-emit check), plus a separate non-extending `tsconfig.jest.json` wired in via `TS_NODE_PROJECT=./tsconfig.jest.json` on `test`/`test:watch` (`ts-node`, Jest's `.ts`-config loader, can't resolve a tsconfig `extends` through a package's `exports` map at all). None of that exists for `.cjs` - plain `require()`, no transpilation, nothing to typecheck. Converting removed `tsconfig.jest.json`, the `TS_NODE_PROJECT` prefix on both scripts, and the `ts-node` devDependency entirely - see `@infinitetoken/jest-config`'s own README ("Why `.cjs`, not `.ts`") for the full history.

**`prettier.config.js` was deleted - `package.json` now has `"prettier": "@infinitetoken/eslint-config/prettier"` instead**, same as every library/kit package. The local file was a byte-for-byte duplicate of the shared package's own `prettier.cjs`; every Expo app had independently copy-pasted it rather than referencing the shared one.

**`metro.config.js` was deleted - it was unmodified `getDefaultConfig(__dirname)` boilerplate doing nothing.** (It's back since 2026-11-16 with a real job, see "Metro cache key"; don't delete it again.) Confirmed by removing it and running `npx expo export -p web`: builds cleanly, `canvaskit.wasm` still lands in `dist/` (copied into `public/` by the `setup-skia-web` postinstall script and served as a static file, fetched at runtime by `canvaskit-wasm`'s own init code - never `require()`d through Metro's bundler, so `resolver.assetExts` is irrelevant to it regardless). Swirlio never had this file at all and works the same way - this file's presence elsewhere in the fleet is boilerplate carried over from `expo customize`, not a requirement.

**Native/Expo module mocks moved from inline `jest.mock()` calls in `jest.setup.cjs` into individual `src/__mocks__/*.ts` files** - `react-native-reanimated`, `react-native-worklets`, `@expo/vector-icons` (+ its `createIconSet` deep import), `expo-splash-screen`, `expo-sensors`, `react-native-gesture-handler`, `react-native-safe-area-context`, `expo-router`. This is a fleet-wide convention change, not LightCycles-specific - see `@infinitetoken/jest-config`'s own CLAUDE.md for the full reasoning. `jest.setup.cjs` now holds only genuine setup-file content (the `IS_REACT_ACT_ENVIRONMENT` flag and `unhandledRejection`/`uncaughtException` handlers; the RAF/cancelAnimationFrame polyfills and no-factory `NativeAnimatedHelper` automock also carried over at the time were removed on 2026-10-02 as no-ops, see Testing) and is auto-detected by `@infinitetoken/jest-config/expo` - no `setupFilesAfterEnv` option needed at all. Also renamed from `.ts` to `.cjs` - a later, separate cleanup: auto-detection genuinely supports either (a `.ts` setup file goes through Jest's own test transform same as any other `setupFilesAfterEnv` entry, unlike `jest.config.cjs` itself, which Jest loads directly before any transform exists), but once its content shrank to thin boilerplate with the mock factories gone, there was no remaining reason for this one hand-authored config file to use a different extension than every other one in the app - see `@infinitetoken/jest-config`'s README, "Why `.cjs`, not `.ts`." With the mock factories' `any` usage gone, `jest.setup.cjs` no longer needs its own `no-explicit-any` eslint override - `eslint.config.cjs` is back to the plain one-liner. The one `any` this paragraph used to mention (bridging `requestAnimationFrame`'s polyfilled `NodeJS.Timeout` return type into `cancelAnimationFrame`'s DOM-lib `number` signature, under a targeted `eslint-disable-next-line`) lived in the RAF polyfill, which has since been removed as a no-op (see Testing) - `jest.setup.cjs` has no `any` left.

**One standing exception to "no `jest.mock()` call needed" (see Testing below): a *subpath* import.** Jest's manual `__mocks__` auto-pickup only ever matches a bare package specifier, never a deep import - confirmed empirically, not just in this repo (see Hangman's own `jest.setup.cjs`). `jest.setup.cjs` currently registers two: `@expo/vector-icons/createIconSet` (factory-less, delegating to `src/__mocks__/@expo/vector-icons/createIconSet.ts` - the mock content did move out as described above, but Jest still needs the explicit call to know to use it) and `@rific/feedback-press/audio` (inline factory, no adjacent `src/__mocks__/` file at all, since the stub is one line). Both are commented in place with the same reasoning; add a new one the same way if another subpath import ever needs mocking, rather than trying to force it through the bare-specifier auto-pickup path.

**The `modulePathIgnorePatterns: ['<rootDir>/.claude/worktrees/']` `overrides` entry this app previously needed is gone too, and not because it was removed by hand.** `@infinitetoken/jest-config/expo` now defaults `roots: ['<rootDir>/src']` (see its own CLAUDE.md - added specifically to make `src/__mocks__/` the manual-mock pickup location instead of the repo root). Since `.claude/worktrees/` lives outside `src/`, Jest's haste map scan never reaches it anymore either - confirmed directly: removing the override entirely and running the full suite produces no `jest-haste-map: Haste module naming collision` warning, with an active worktree still checked out in this repo. The `roots` default fixed this as a side effect, not the motivation for adding it.

**RESOLVED.** Migrating onto `@infinitetoken/tsconfig/expo` originally surfaced a pre-existing, unrelated typecheck failure: `src/hooks/useProfiles.tsx` imported `isSharedProfileStoreAvailable`, `loadSharedProfiles`, and `saveSharedProfiles` from `@tastic/profile`, but the then-installed `@tastic/profile@0.1.3` exported none of them - confirmed by reverting to the pre-migration `tsconfig.json` and re-running `tsc`, which failed identically, so not caused by this migration. It was in-progress work on a shared cross-app profile roster (the file's own comments reference a `group.com.infinitetoken.tastic` App Group shared with BoxHockey), blocked on an unpublished `@tastic/profile` version. Fixed at the time by bumping `@tastic/profile` to `^0.3.4` (confirmed to actually export the needed members) - `npm run typecheck`/`npm run verify` passed clean. That import shape is gone now, though: `useProfiles.tsx` was later rewritten to consume `@tastic/profile`'s higher-level `createProfileRecord`, `profilesActions`, `resolveInitialProfiles`, and `useSharedProfilesSync` instead of calling `isSharedProfileStoreAvailable`/`loadSharedProfiles`/`saveSharedProfiles` directly, and the package is currently yalc-linked (`"@tastic/profile": "file:.yalc/@tastic/profile"` in `package.json`) to an unpublished `@tastic/profile@0.4.0` per `yalc.lock`, rather than the published `^0.3.4` this paragraph originally described.

`@infinitetoken/jest-config` and `@infinitetoken/tsconfig` were briefly on real published versions but are yalc-linked again now - `package.json` lists both as `file:.yalc/...`, and `yalc.lock` resolves them to file version `0.3.1` (replacing a `^0.3.0` range) and file version `0.4.1` (replacing a `^0.4.1` range) respectively. The jest-config link is pending publication of the `knownSubpathMocks` fix below (see "Now on `@infinitetoken/jest-config@0.3.1`" in the 2026-09-17 drift-audit section).

**`tsconfig.json`'s `types` array was removed - `@infinitetoken/tsconfig/expo` now defaults `types: ["jest", "node", "react-native"]` itself.** Every real Expo app had been restating an identical `types` array locally; that used to look unavoidable (TypeScript's `types` option is fully replaced, not merged, by whatever the most-derived config sets), until checking the actual devDependencies across the first three migrated apps showed the "different arrays" were mostly drift, not real differing need. See `@infinitetoken/tsconfig`'s own CLAUDE.md for the full correction.

## Testing

- Framework: Jest (`@infinitetoken/jest-config/expo`, `jest-expo` preset)
- Tests live in `__tests__/` folders: `src/__tests__/` (the pack: store, every game's How to Play, the status bar's source scan), `src/shared/__tests__/`, and each game's own `src/games/<id>/__tests__/`. The shell's own tests (profiles, player settings, the store, the shell's Theme) are `@tastic/shell`'s
- Native/Expo module mocks live in `src/__mocks__/`, one file per module, picked up automatically for a bare package specifier (no `jest.mock()` call needed) - a *subpath* import still needs an explicit `jest.mock()` registration in `jest.setup.cjs` (see Tooling above's `createIconSet`/`@rific/feedback-press/audio` exception)
- `jest.setup.cjs` holds only genuine setup-file concerns: process-level error handlers and the `IS_REACT_ACT_ENVIRONMENT` flag. The RAF polyfills and no-factory `NativeAnimatedHelper` automock it used to carry were removed on 2026-10-02 as no-ops: `@react-native/jest-preset`'s own setup (pulled in by `jest-expo`, and run before this file) already defines `requestAnimationFrame`/`cancelAnimationFrame`, so the `typeof ... === 'undefined'` guards never fired, and `react-native/Libraries/Animated/NativeAnimatedHelper` doesn't exist in RN 0.86 (it moved to `src/private/animated/`), so that `jest.mock()` call always threw into a bare `catch` and never applied

## CI

`.github/workflows/ci.yml` uses the shared reusable workflow (`infinitetoken/Workflows/.github/workflows/npm-ci.yml@v1`, defaults to `npm run verify`) - previously a hand-rolled workflow running `npm ci && npm run ci`. The `ci` npm script was renamed to `verify` to match.

## Web dev server memory (2026-11-16)

The web dev server (`npx expo start --web`) ran out of memory after a couple dozen page loads, the leak HexFleet found (its CLAUDE.md, "Web dev server memory", has the cause and how it was measured). With `"output": "static"`, Expo 58's dev server runs the whole server bundle again for every page request, and `@rific/updater` before 0.9.1 loaded expo-updates on web, which tied each run to the next, so none were freed. 0.9.1 never loads expo-updates on web, and on `^0.9.1` the server holds.

- **Measured** (20 loads a page with `curl`, memory as `top -l 1 -pid <pid> -stats mem` reports it, since resident memory swings with macOS's compression and says little): on 0.9.1, `/` and `/play/snake` stayed under 3.5 GB and were back to 1.5 and 1.0 GB idle (not measured on 0.9.0; PuckTastic, set up the same way, died on its 26th load).
- **No Metro shims:** HexFleet also needed a `resolveRequest` in its `metro.config.js` for Skia, whose renderer HexFleet loads during the server render. This app holds without them; if its dev server starts growing again after a change that draws Skia during the server render, that's where to look.
- **Checked in a browser:** the menu loads with no console errors.
- **A cold start can still run out** (2027-01-01): its first bundle was building while the tests and other sessions had the Mac busy, the Browser pane kept asking for the page, and the server died with code 134 before it ever answered. Started again, with the bundle cached, it held. So start it on its own, not beside the tests.

## Metro cache key (2026-11-16)

`metro.config.js` sets Metro's `cacheVersion` to a hash of this app's public config (`getConfig(__dirname, { isPublicConfig: true })`). The file was deleted as boilerplate in the tooling migration and is back for this alone. On the web, Expo writes the app config into expo-constants as it bundles (what `Constants.expoConfig` reads, the web tab title included), but Metro's cache key leaves the config out, and every app on this Mac shares one cache folder (`$TMPDIR/metro-cache`). So an app on the same package versions as another was served the other's config: Swirlio's dev server showed `<title>Labyrinth</title>` on 2026-11-16, and on 2026-10-14 every exported title read "LightCycles". The key keeps this app's cache apart from the others and refreshes it whenever the config changes (a version bump included), at the cost of one cold bundle after each change.

- Since 2027-01-01 the lines are `withAppCache` from `@infinitetoken/metro-config/app-cache` (`~/Developer/Metro-Config`), which gives the same `cacheVersion`. Drop it once Expo puts the app config in its own cache key.
- Expo's fingerprint doesn't read Metro config, so this changes no runtime version and needs no native build.
- Checked in Swirlio: with Labyrinth's entries in the cache, its dev server got a key of its own and served its own title and config. In the other apps only loading the config was checked.
