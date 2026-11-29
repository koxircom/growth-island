# Local Homecraft Customization Notes (`v1.5.0` / upstream `v0.3.0`, MIT License)

- Upstream base & reused MIT modules from `terryHu7/homecraft`:
  - `world/terry-outer.js`: Reused `examples/terry-home/world/outer.js` (walkable west shore pier & animated sailboat).
  - `world/terry-mountain.js`: Reused `examples/terry-home/world/mountain.js` (switchback stairs, waterfall stream, summit platform, glass skywalk, birds).
  - `world/terry-car.js`: Reused `examples/terry-home/world/car.js` (merged mesh parked vehicle).
  - `world/terry-plants.js`: Reused `examples/terry-home/world/plants.js` (batch floor/courtyard plants).
  - `world/terry-court.js`: Extracted outdoor basketball half-court floor, stanchion hoop, and radar map painter from `terry-home`.
  - `world/terry-pool.js`: Extracted swimmable pool basin, stainless ladder, underwater lights, and terrace table from `terry-home`.
- Engine fixes for Growth Island (`engine/`):
  - `engine/style.css` & `engine/main.js`: Added `.body.page` scroll containment for long station dialogs (`tasks`, `studio`, `badges`, `tower`), high-contrast panel header framing, expanded `keepsOpen` selectors, immediate intro cancellation on first-person toggle (`rig.js` + `main.js`), and responsive `#minimap` / `#hotbar` / `#corner` / `#portalButton` layout across Desktop, Tablet, and Mobile.
  - `engine/portal.js`: Skip mounting `#portalButton` when no portal directory or incoming origin is configured.
  - `engine/ui/minimap.js`: Toggle `body.map-open` while fullscreen map is open and clamp mobile station label offsets.
  - `engine/hud.js` & `engine/ui/photo.js`: Replaced photo studio watermark text with `"成长小岛"`.
- Progressive Territory Expansion (`world/layout.js`, `world/build.js`, `world/plugins/growth-island/index.js`):
  - Replaced altitude tower beacon sticks with cumulative lifetime-star territory expansion (Lv.1 Camp -> Lv.2 West Pier -> Lv.3 Pool Terrace -> Lv.4 Court & Carport -> Lv.5 Back Mountain -> Lv.6 Coastal Estate Pavilion) and a playable Territory Sandtable station (`版图扩张`).
  - All external cross-origin fetches remain disabled (`weather: null`, `badge: false`, empty `mailbox`, empty `portal.directory`).
