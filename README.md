# RTS Command MVP

Dark RTS command-center browser MVP using Next.js, TypeScript, Tailwind, and Supabase SQL/Auth for production.

## Local Demo Login

This workspace has local demo mode enabled in `.env.local`:

```bash
NEXT_PUBLIC_ENABLE_DEMO_MODE=true
```

Demo login is username/password only:

```text
pavel / admin123
ussr / ussr123
serbia / serbia123
rome / rome123
israel / israel123
```

Pavel goes to `/admin`. Nation users go to `/dashboard`. Non-admin users are blocked from `/admin`.

## Production Auth Setup

Production users still see a username/password login. Supabase Auth stays behind the scenes; commanders do not see a separate mail-style login form.

```bash
NEXT_PUBLIC_USERNAME_EMAIL_DOMAIN=example.test
```

Use username accounts such as `pavel`, `ussr`, `serbia`, `rome`, and `israel`. Store production passwords securely in Supabase Auth and never in the repository.

Required `.env.local` values for production/Supabase:

```bash
NEXT_PUBLIC_SUPABASE_URL=https://your-project.supabase.co
NEXT_PUBLIC_SUPABASE_ANON_KEY=your-anon-key
SUPABASE_SERVICE_ROLE_KEY=your-service-role-key
NEXT_PUBLIC_USERNAME_EMAIL_DOMAIN=example.test

DEV_ADMIN_EMAIL=pavel@example.test
DEV_ADMIN_PASSWORD=admin123
DEV_PLAYER_PASSWORD=Nation-dev-password-ChangeMe1!
DEV_PLAYER_EMAIL_DOMAIN=example.test
NEXT_PUBLIC_ENABLE_DEMO_MODE=false
```

Run the schema:

```text
supabase/schema.sql
```

Seed dev auth users:

```bash
npm run seed:dev
```

## Render Persistence Setup

This repository is a Node.js/Next.js application. The app is not located at the
repository root, so a manually configured Render Web Service must use:

```text
Runtime: Node
Root Directory: work/RTS 2
Build Command: npm ci && npm run build
Start Command: npm start
Health Check Path: /login
```

The repository-root `render.yaml` contains the same configuration for Render
Blueprint deployments. Do not use `cargo build` or the Rust runtime. Render must
also be given every production environment variable from `.env.example`; secrets
must be entered in the Render dashboard and must not be committed.

Render free-tier services spin down after inactivity. Any in-process memory is discarded on restart. If `NEXT_PUBLIC_ENABLE_DEMO_MODE=true` is used in a hosted deployment, configure MongoDB snapshot persistence:

```bash
MONGODB_URI=mongodb+srv://user:password@cluster.example.mongodb.net/?retryWrites=true&w=majority
MONGODB_DB=rts_command
MONGODB_GAME_STATE_COLLECTION=game_state
MONGODB_GAME_STATE_ID=default
```

On cold start, the API loads the saved demo game snapshot before serving player/admin requests. Runtime mutations are queued for immediate MongoDB snapshot saves, saves are serialized so older writes cannot overwrite newer state, and pending state is flushed on `SIGTERM`, `SIGINT`, and `beforeExit`. Server logs are prefixed with:

```text
[persistence:mongo]
[persistence:demo]
```

RTS campaign data is treated as persistent campaign state, not throwaway demo state. If MongoDB is not configured while demo mode is enabled, local preview/dev writes to `.rts-data/demo-game-state.json` instead of volatile memory. Configure MongoDB on Render/production because Render's free-tier filesystem is not a durable replacement for MongoDB across redeploys.

## Stat Import Template

Pavel can open `/admin/import-stats` and paste text, upload CSV/JSON, preview parsed values, then confirm.

Sample paste template:

```text
bp: 12
rp: 8
gold: 30
fuel: 25
currency: 100
morale: 55
tile_count: 14
cities: 3
capitals: 1
warehouses: 2
fortifications: 4
researched_tech: light-tank, medium-gun
vehicle_inventory: light tanks 12; heavy tanks 1
unit_inventory: 1st Armored Division
hidden_artillery: 2 fixed guns
hidden_superweapons: none
admin_private_notes: watch northern front
```

Players can only view their own stats. If no import has happened, their dashboard shows `No stats imported yet`.

## Movement Fuel Rules

Units store `vehicle_composition`. Movement cost is estimated from the heaviest vehicle class plus mixed-composition weight:

- Wheeled / Tankette: `0.5 F`
- Light: `1 F`
- Medium: `2 F`
- Heavy: `3 F`
- Super heavy: `3.5 F`

Example: light + heavy composition costs `4 F` per tile. Fuel is deducted from private nation stats, not directly from the unit.

## Map Editing And Play

Pavel can open `/map`, toggle `Map Edit Mode`, click the MapChart background to create tile nodes, edit owner/type/resource/icons, connect neighboring tiles, reposition tiles, and delete tiles. Ownership color appears as a glowing overlay on the map. Demo mode starts with a playable sample map and connected units.

Players select their own division/unit icon, valid neighboring tiles glow green, and clicking a valid tile attempts movement. Enemy contact adds an active battle marker and locks both divisions.

## Tech Extraction And Editing

The four uploaded tech tree images are references only. Extracted items are seeded as editable database/demo cards covering vehicles, guns, howitzers, armor, engines, economy, movement, artillery, superweapons, and special features. Hard-to-read entries are created as:

```text
Unidentified Tech - needs admin review
```

Pavel can review extraction at `/admin/reference-extraction` or the `Reference Images` tab on `/tech`, then edit names, costs, stats, origin/inspiration, prerequisites, and layout positions. Players can view all trees but only research their assigned tree.

## Construction And Divisions

Players can request structures at `/construction` on owned tiles:

- warehouse
- city
- fortification
- capital
- harbour

Players can create divisions at `/divisions` from vehicle composition. Requests go to Pavel’s `/approval-queue`; approved structures appear as map icons, and approved divisions become movable map units.

## Commands

```bash
npm install
npm run dev
npm run build
npm run seed:dev
```

## Main Pages

- `/login` username/password command login
- `/dashboard` nation stats and units
- `/map` tactical map editor/player movement
- `/tech` editable tech card trees
- `/tank-building` player build requests
- `/construction` player structure requests
- `/divisions` player division creation
- `/approval-queue` Pavel approvals
- `/admin/reference-extraction` tech image extraction review
- `/artillery` artillery fire orders
- `/admin/import-stats` Pavel stat imports and audit
- `/admin/battles` battle resolver

## RTS Command Center - Test Run 2 Fixes

### Tech Tree Progression

- Techs are not sorted from earliest to latest.
- Latest era tech can currently be researched without previous required tech.
- Add strict tech progression requirements.
- Later techs must require earlier techs before they can be researched.
- Sort tech tree visually by era/tier:
  - early tech
  - mid tech
  - late tech
  - advanced tech

### Admin Resource Import Panel

- Tungsten and uranium are missing from the admin resource import panel.
- Add both resources to admin import/edit tools.
- Make sure they save properly and display in stats.

### Fuel Number Formatting

- Fuel values in stats display too many decimals.
- Example current issue:
  - `0.10124085315315101`
- Format fuel to readable values:
  - `0.1`
  - or maximum 2 decimal places.
- Apply rounding to all resource/stat displays.

### Admin Loss Registration Dropdowns

- When admin registers battle losses, vehicles should not be typed manually.
- Add dropdown selectors using vehicles from the faction's actual stats/inventory.
- Similar to the production window.
- Admin should select:
  - vehicle type
  - amount lost
- Prevent entering losses for vehicles the faction does not own.

### Region Auto Tile Generator

- Add a feature to the region maker:
  - after placing a region, show a "Create Tiles" button.
- When clicked, generate random square-ish tiles inside that region.
- Before generation, allow admin to choose tile count:
  - 6
  - 12
  - 18
  - 24
  - 32
- Generated tiles should:
  - stay inside the region boundary
  - have editable ownership/resources/stats
  - appear immediately on the map
- This is meant to greatly speed up tile creation.

### Smooth Unit Movement

- Unit movement is still too choppy/hacky.
- Make movement smooth and realistic.
- Use interpolation / delta-time movement.
- Avoid sudden position jumps.
- Movement should visually follow the planned route.

### Map Window Layout

- Half of the map window is black.
- When scrolling down, the map disappears from view.
- Expand the map window downward so more of the page is usable.
- Increase field of view.
- Player should be able to view the map while assigning divisions and using controls.

### Foldable Map Options

- Options like:
  - artillery
  - map edit
  - division controls
  - other map tools
- should be foldable/collapsible.
- They should be folded by default.
- User clicks a section to reveal its controls.
- This keeps the map UI cleaner.

### Paid / Free Turns Bug

- Paid and free turns do not currently work.
- Their values do not change no matter how much movement happens.
- Fix turn counting.
- Count should decrease when:
  - moving through non-owned tiles
  - entering battles
  - moving through tiles without free passage
- Owned tile movement should follow the intended free/paid rules.

### Unauthorized Tile Passage Bug

- Units can travel through foreign or blocked tiles if those tiles are in the path.
- No permission request window appears.
- Fix path validation so every tile along the route is checked, not just the final destination.
- If path crosses a non-owned tile:
  - check military access
  - check alliance rules
  - check war status
  - check blank tile rules
- If passage is not allowed:
  - stop path creation or pause movement
  - open request/declare war popup
  - do not allow free passage.

### Icon Scale Bug

- Icon scale size option does not work.
- Fix icon scaling so changes are visible on the map.
- Icons should resize properly with both:
  - zoom level
  - icon scale setting.

### Move Division Button

- "Move Division" button currently does nothing.
- Either:
  - implement its function properly
  - or remove/disable it if right-click movement is the intended system.
- If kept, it should activate movement/path planning mode.

### Enemy / Blank Unit Visibility Bug

- While moving on the map, all units suddenly become visible.
- Other players' units and Blank Tile Faction enemies should not become visible unless allowed by visibility rules.
- Fix visibility filtering during movement.
- Movement updates should not reveal hidden enemy/blank units globally.
- Only show units that the player is allowed to see.
