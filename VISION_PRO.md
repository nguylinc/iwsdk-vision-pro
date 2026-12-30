# IWSDK on the Apple Vision Pro

A fork of [facebook/immersive-web-sdk][upstream] whose examples run in visionOS Safari, as a reference of WebXR
design patterns. They run on the headset in [Isokai's Lab][lab] (see "Where the examples run").

## What visionOS Safari gives a page

Measured on the headset (Safari 27.2), December 2026:

- `immersive-vr` only: no `immersive-ar`, so no passthrough, hit-test, anchors, planes or depth.
- Features `viewer`, `local`, `local-floor`, `hand-tracking`; not `layers` or `bounded-floor`.
- No controllers. The hands are `tracked-pointer` sources with only the `generic-hand` profile, and they never
  send select; Safari doesn't draw them, so the page does.
- Every select comes from a `transient-pointer` (`generic-button`, handedness `none`) that exists only while the
  user pinches. Its ray at `selectstart` is where the eyes were looking.
- The user agent is the same as Safari on a Mac.

## Who it's for

Used seated, on a Vision Pro, by someone who can't walk around: the starting camera is where they sit. Whatever an
example asks them to touch is within a seated arm's reach (about half a metre) or works from the seat by look and
pinch; never a step that needs walking up to something, standing, a thumbstick or teleport.

A panel that should be in front of the seat (`examples/locomotion/src/lap-panel.ts`):

- **Place it once from the first tracked head position** (a viewer pose that isn't `emulatedPosition`), as a child of
  `world.player`: the eyes came up 1.0 to 1.3 m high and up to 11 cm off the origin (headset log, December 2026).
- **Take straight ahead from the session (the player's own -z), never from the head**: visionOS points it where the
  person faced on entering, while the head may be turned to the button just pinched, which opened Settings off to the
  side.
- **Place it again on the reference space's `reset`** (recentering with the Digital Crown).
- **The player is back at the start when VR ends** (`LocomotionSystem`), or the next entry would begin wherever the
  last one stopped.

## What this fork changes

- **A World holds 10,000 entities, or `entityCapacity`** (`packages/core/src/ecs/world.ts`): upstream's is elics'
  default, 1,000, sized up front for every component and never grown, so the 1,001st entity throws a RangeError
  (the bench's 1,600 floor tiles, 2026-12-08).
- **A World is its container's size** (`packages/core/src/init/world-initializer.ts`): upstream sizes the canvas
  and camera to the window, so a World in a page (Isokai's 3D view, under its header) overflowed it. A
  ResizeObserver keeps it the container's size; while the container has none, the window's.
- **Isokai builds it from source** (its `iwsdk-vision-pro` submodule, Vite aliases to `packages/*/src`, on Isokai's
  own three.js r187 rather than perf3, upstream's r187 fork: core needs none of perf3's additions, and r187 ignores
  `multiviewStereo`, so there it draws each eye in turn. Whether visionOS Safari offers `OCULUS_multiview` at all
  is unchecked). So the files the packages' prebuilds generate (each `src/version.ts`, xr-input's
  `generated-profiles.ts`) are committed. One World per page at a time: elics keeps component data on the
  component objects, so a second live World stalls the first's level load. One after another is fine: a new World
  clears the registrations the last one left (`packages/core/src/ecs/world.ts`), which had grabbing and locomotion
  share type ids with other components on an example opened after another (2026-12-14).
- **The pinch selects where you look** (`packages/xr-input/src/transient-pointer.ts`): upstream drops select
  events from anything but a left or right hand. `TransientPointerBridge` binds the transient pointer to the hand
  whose thumb and index tips touch, aims that side's ray with it and feeds that side its select edges, so IWSDK's
  ray, grab and UI pointers work unchanged. Once pressed, the ray starts at the hand and aims through where the
  press landed, as IWSDK's own gaze pointer does: a distance grab comes to the hand, and a click releases on what
  it pressed. Hands that can't select get no far ray of their own. Each pinch drives its own hand (visionOS adds
  one input per pinch, its `gripSpace` at the pinching fingers), so both hands can hold at once.
- **Look at the ground and pinch to teleport** (`packages/core/src/locomotion/pinch-teleport.ts`): upstream's teleport
  needs a thumbstick. It acts only on a pinch whose gaze hit nothing the pointers act on, and lands only where a body
  fits (a red ring under or against furniture). Off unless an example sets `LocomotionSystem`'s `pinchTeleport`, as
  locomotion's does: in one used from the seat, a pinch that misses its thing would move the player (physics put the
  user under its table, 2026-12-14).
- **Grabs work from the seat** (`packages/core/src/grab/grab-system.ts` `isTransientRay`): upstream's one- and
  two-hand grabs refuse rays, so they need a hand at the object. Here they take a ray a visionOS pinch drives: look
  and pinch to move a thing, pinch with both hands and spread them to scale it, as visionOS's own apps do. Quest's
  rays are still refused. A held thing turns with the wrist (`transient-pointer.ts`: the held ray takes the wrist
  joint's turn since the press; visionOS's own pinch ray turns two to three times as far, so it isn't used).
- **The emulator stays off on the headset** (`packages/vite-plugin-dev/src/injection-template.ts`): built examples
  inject IWER everywhere but in Quest Browser; a Safari that has `navigator.xr` is visionOS's, so it keeps its
  own WebXR.
- **An Enter VR button** (`packages/core/src/init/enter-xr-button.ts`): IWSDK's offer flow uses Quest Browser's
  `navigator.xr.offerSession`, which Safari doesn't have; where it's missing, an HTML button starts the session on
  a tap. An example asks for hands as optional (`"handTracking": true`): the visionOS simulator grants none, and a
  required `hand-tracking` fails its request there before any prompt.
- **An emulated Vision Pro** (`"device": "appleVisionPro"` in an example's `iwsdk.config.json`): IWER comes from
  our fork, [nguylinc/vision-xr-emulator][emulator], as the `vision-xr-emulator` submodule (`pnpm.overrides` in
  `package.json`). It has no controllers, so IWER's DevUI is left out; drive it from the page through
  `window.IWER_DEVICE` (`grantOfferedSession()` to enter, `transientPointer.begin(origin, quaternion)` and
  `.end()` to pinch, `hands.right.position.set(...)` to move a hand). When upstream raises `iwer` in
  `packages/vite-plugin-dev/package.json`, move the submodule to a commit with that version in the same merge: the
  override hides the mismatch from the install.
- `IWSDK_DEV_HTTPS=false` serves an example's dev server over plain HTTP, for a tunnel that terminates TLS.
- `packages/core/agent-guidance/claude/CLAUDE.md`: missing from upstream's repo, which the CLI's build needs; copied
  from the published `@iwsdk/cli` 1.2.0.

## Build

```bash
git submodule update --init
(cd vision-xr-emulator && bunx pnpm@10.33.4 install --frozen-lockfile && bunx pnpm@10.33.4 --filter iwer run build)
bunx pnpm@10.18.3 install
PATH=<a folder with a pnpm shim>:$PATH bash scripts/build-tgz.sh   # it needs pnpm or corepack on PATH
(cd examples/grab && npm install)
```

## Where the examples run

Isokai has this fork as its `iwsdk-vision-pro` submodule and runs each example with an `iwsdk.config.json` in its
[Lab][lab] (`/lab/<id>`), built from source on Isokai's own three.js. An example counts as ported to the Vision Pro
once `scripts/vision-pro/index.html` has a card linking `./<id>/`; the Lab marks it so after Isokai's submodule bump.
Isokai's `frontend/vite/labExamples.ts` stands in for IWSDK's Vite plugin, so an example keeps one
`virtual:iwsdk-project` import in `src/index.ts`, `World.create` on `#scene-container`, and its files fetched through
`BASE_URL`.

The examples were first hosted on their own Cloudflare Pages site, iwsdk-vision-pro.pages.dev, published by
`scripts/vision-pro/deploy.sh`; both were removed on 2026-12-08 once the Lab ran them (the script is in git at
5d2d1e6).

## Headset debugging

`scripts/vision-pro/headset-debug/`'s logger and recorder record a headset run, off unless their server answers; a
page loads them before IWSDK (Isokai's 3D view and Lab import them). To see what a headset run did:

1. Start the server on hetzner, on the dev tunnel's spare (https://tunnel.rinkagu.com, port 5173):
   `bgrun headset-debug bun scripts/vision-pro/headset-debug/server.ts`.
2. The user enters VR on any example (a page loaded before the server started picks it up within 10 s).
3. Read the run:
   - `/tmp/vp-input.log`: JSON lines of the session's input sources, select and squeeze events (grip, ray and
     fingertips), and every pinch's poses ten times a second while it's held.
   - `/tmp/vp-frames/<session>.mp4`: the left eye at 640 px wide, five frames a second, made when the session ends;
     its frames are JPEGs in `/tmp/vp-frames/<session>/`.

A page can send them to a server of its own instead: set `window.__headsetDebug = { server, headers: async () => ({...})
}` before the scripts load. Isokai's 3D view and Lab do, to its API (`/api/headset/*`, kept for the owner in the
stage's `headset/` folder), so no server on the tunnel is needed for them.

With the server stopped, a page asks its `/ping` once and does nothing more: no frame reads, no uploads. The recorder
finds the eye's drawn area once per session: visionOS's viewports (4493 × 3604 an eye) are larger than what can be
read back, and the framebuffer is multisampled, so it copies 1:1 before scaling down.

## The bench

`examples/bench` draws one scene three ways, plain three.js, React Three Fiber and IWSDK's ECS, on the same three.js
and renderer settings, and times every frame the same way. It ran from a Pages preview, removed with the site on
2026-12-08 (it has no `iwsdk.config.json`, so the Lab doesn't list it): a rerun needs it built and served again. Then
open `?kit=three|r3f|ecs` with `&n=` chairs, `&tiles=` a side, `&anim=0`
and `&sprites=` (a Studio character, `&set=`, default `polka192`):

- It measures the page on load, and a VR session for 15 s after Enter VR, then ends the session by itself. Results
  show in the page's table and go to the debug server's log as `kind: "bench"`; the recorder skips the page.
- The sprites' atlas comes from the headset debug server (`/sprites/<set>.png`, built by `headset-debug/sprites.ts`
  from `~/.local/share/isokai/sets/<set>/`), so the character's art stays off the public site and the repo: start
  the server before a run with sprites.
- The ECS kit makes every tile, chair and sprite an entity, which needs the fork's entity capacity (10,000; 900
  chairs, 600 sprites and the floor are about 3,100).
- Results so far (Vision Pro, 900 chairs): all three at 90 fps; JS time a frame 2.97 ms three.js, 3.50 ms R3F,
  4.05 ms IWSDK (2026-12-07).

[upstream]: https://github.com/facebook/immersive-web-sdk
[lab]: https://isokai.com/lab
[emulator]: https://github.com/nguylinc/vision-xr-emulator
