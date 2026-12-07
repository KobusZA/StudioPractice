# Brief: sheet views per trade

A sheet like the reference A103 "Bedroom Level" holds a 1:100 plan, two 1:50 sections and a 3D view. Its section heads read "2/A103" and "3/A103". We already have several views per sheet. What we lack is choosing what each view shows, so the aluminium fitter's sheet leaves out the water and the plumber's sheet has it. We also lack dragging views onto the sheet and heads that name the sheet they point to.

The work is in four parts, built in this order. Each part is usable on its own.

1. Services on sheet plans, and the per-view setting that turns them on.
2. The Show list and presets: what each view on a sheet shows (Show, Grey, Hide).
3. Drag views onto the sheet.
4. View numbers, and section and callout heads with sheet references.

## Do not change

- One view can still sit on any number of sheets. That is how the plumbing and aluminium sheets both use the same Level 1 plan with different Show lists. Do not copy Revit's one-sheet-per-view rule.
- The working plan's service show/hide row (`hiddenServiceSystems` in `ui.js`). It is a screen choice for drawing, not saved, and it never affects a sheet. A sheet uses its own Show list only.
- How a saved sheet looks when it is opened after this change. Existing viewports print exactly as before until someone changes their Show list (see defaults below).
- The document fields for sections, callouts and services. Nothing here moves or renames them.
- `server/ui_served.js`. The live UI is `web/v2`.

## Part 1: services on sheet plans

Today `drawViewport()` in `ui.js` draws walls, rooms, openings, fixtures, lines, regions, dimensions, notes and revision clouds on a plan or callout viewport. It never draws `serviceNetworks` / `serviceNodes` / `serviceEdges`. So a plumbing sheet cannot be made at all, and a Show list for water would have nothing to show. Part 1 fixes that first, and lands the per-view setting at the same time so architectural sheets do not suddenly fill with pipes.

### Where services go on the viewport

- Plan and callout viewports only. Sections and elevations do not draw services in this brief (see Later).
- A plan viewport set to one floor (`vp.level`) draws that floor's services from `serviceLevelView(doc, pack, levelId)` in `services.js`: runs on that floor, transitions as faint dashed stubs, joints, and riser markers. These are the same rules the working plan uses.
- A plan viewport set to "all levels" (`vp.level` null) draws every floor's runs, bottom floor first, and each riser marker once per plan point. Transitions are not drawn on an all-levels plan, because both ends are already shown.
- A callout draws the same as its floor's plan, clipped to its box like everything else in that viewport.
- Draw order: after fixtures and furniture, before dimensions, notes and room tags. Pipes stay readable over the furniture, and tags and dimensions stay readable over the pipes.

### Reuse `drawServiceLevel()`, do not write a second renderer

`service-render.js` `drawServiceLevel(ctx, o)` already takes a context and a `worldToScreen` function. The sheet passes its own `project` and `pxPerM`. Add one option, `paper: { pxPerMm }`. When it is set:

- Run width is the pipe's true outside diameter at the viewport's scale. It is never thinner than 0.25 mm on paper. The screen-pixel minimum (`RUN_MIN_PX`) is not used.
- Joints, riser discs and label text are sized in paper mm, not screen pixels. Joint radius is up to 0.6 mm, the riser disc radius is 1.2 mm, and labels are 2.0 mm text. Then an A1 at 1:100 and an A3 at 1:50 print the same symbol sizes.
- No wall-clash halos (`wallFlags`), no selection, no hover, no ghost floor. Those are editor chrome.
- `visible(obj)` is the viewport's Show list for that object's system (below).

The working plan calls `drawServiceLevel` without `paper` and draws exactly as today.

### What a plumber needs to read off the sheet

A coloured line alone is not a plumbing drawing. On a sheet, with the system set to Show, also print:

- A run label at the midpoint of each run longer than 15 mm on paper: the route tag and size, e.g. `CW-01 Ø22`. The tag is the network's name (`CW-01` by default, from `nextNetworkName()`; a renamed network prints its own name). The size is the SKU's stated diameter in mm. A run with no SKU or no stated diameter prints the tag only, never a guessed size. Labels follow the run's direction, turned so they never read upside down. A label that would overlap an earlier one is left out (the same label-space rule the route profile uses).
- Drainage runs: the fall as `1:60` and a small arrow pointing downhill, from `runGradient()` / `edgeMeasure().slope`. A run whose heights are unresolved prints `fall unresolved`.
- Riser marker labels as on the working plan (`↑ to Level 1`, `↓ from Roof`).
- Existing networks dashed and schematic runs dotted, the same `dashFor()` rule as the plan.

### Colour and black-and-white printing

Services print in their system colour (`SERVICE_SYSTEM_INFO`). A trade sheet is read in colour, and the colours are already the firm's convention. Each system also keeps a distinct line pattern, so a mono print still separates them:

| System | Line |
|---|---|
| Cold water | solid |
| Hot water | long dash, short dash |
| Drainage | solid, heavier, with fall arrows |
| Electrical conduit | short dash |
| Gas | dash, dot, dot |

Existing and schematic status still override the pattern as above.

### Legend

When a viewport shows at least one service system, the sheet prints a small legend: one row per system shown, with its colour, line sample and name. It goes above the title block strip, or at the bottom-left of the drawable area if that space is taken. A legend is per sheet, not per viewport: it lists every system any viewport on the sheet shows, once. It is drawn by the sheet and is not a sheet annotation, so it updates itself.

### The per-view setting that lands with Part 1

Part 1 adds the data for the Show list (Part 2) but only uses its service rows:

- `vp.show` holds per-category states, `{ [categoryKey]: "show" | "grey" | "hide" }`. Missing means "use the default".
- Default for every service system is `hide`. Existing sheets therefore print exactly as before, and an architectural sheet never picks up pipes by accident.
- In the Sheets panel, each view row gets a **Services** button. It opens a small list with one row per system present on the document (`serviceSystemsPresent(doc)`), each with Show / Grey / Hide. One undo step per change ("Changed what a view shows").

Grey for a service means drawn at 30 % opacity, with no labels and no legend row.

## Part 2: the Show list and presets

### Categories

One key per thing the sheet already draws. The list is fixed in code (`sheet-show.js`), in this order:

| Key | Covers | Default |
|---|---|---|
| `site` | property and building lines | show |
| `rooms` | room fill | show |
| `roomTags` | room name, subtitle, area, spot level | show |
| `walls` | walls | show |
| `openings` | windows, doors, openings and their mark tags | show |
| `fixtures` | sanitary and kitchen fixtures (placed items that are not furniture or joinery) | show |
| `joinery` | BIC and kitchen runs | show |
| `furniture` | loose furniture | show |
| `regions` | finish regions and their labels | show |
| `lines` | drafting lines and separations | show |
| `dimensions` | placed dimensions and the overall dimension string | show |
| `notes` | printable notes | show |
| `heads` | section and callout heads (Part 4) | show |
| `service.coldWater` … `service.gas` | one per system in `SERVICE_SYSTEMS` | hide |

Revision clouds, the north point and scale bar are not on the list. They always print, because they are part of issuing the sheet, not part of a trade's content.

Each object is put into exactly one category by one function, `showCategoryOf(obj, kind)`. Do not decide this inside `drawViewport()`.

### The three states

- **Show:** drawn as today.
- **Grey:** drawn in `#a39a8e` (ink and fills), lines at most 0.18 mm, no text. Walls keep their thickness, so the building still reads. This is for context, e.g. walls behind the aluminium fitter's windows.
- **Hide:** not drawn.

Grey removes text because a greyed category exists to give context, not to be read. A greyed room has its outline and no tag, and greyed dimensions are left out entirely.

### Presets

A preset is a saved Show list with a name, so a trade's sheets stay consistent. Changing the preset changes every view that uses it.

```
doc.viewPresets = [{ id, name, show: { [categoryKey]: "show" | "grey" | "hide" } }]
vp.presetId = id | null
vp.show = { [categoryKey]: state }   // this view's own changes, on top of the preset
```

What a view shows for a category is `vp.show[key]`, else the preset's `show[key]`, else the default in the table above. This is `effectiveShow(doc, vp, key)` in `sheet-show.js`, and it is the only place that rule lives.

A new document gets four presets, which the user can edit, rename or delete:

| Preset | Show | Grey | Hide |
|---|---|---|---|
| Architectural | everything except services | | all services |
| Aluminium & glazing | `openings`, `dimensions`, `notes`, `heads` | `walls`, `rooms`, `roomTags`, `site` | the rest |
| Plumbing & drainage | cold water, hot water, drainage, `fixtures`, `notes`, `heads` | `walls`, `openings`, `rooms`, `roomTags`, `joinery` | the rest |
| Electrical | electrical, `fixtures`, `joinery`, `notes`, `heads` | `walls`, `openings`, `rooms`, `roomTags`, `furniture` | the rest |

These defaults are a starting point the firm edits. They are not a compliance fact.

A view with no preset (`presetId` null) uses the table defaults plus its own `vp.show`. Deleting a preset sets `presetId` to null on every view that used it and copies the preset's states into each of those views' `vp.show`, so nothing on a sheet changes appearance.

### Panel

Part 1's **Services** button becomes **Show**. For the picked view it opens:

- A preset dropdown: "None" plus every preset.
- One row per category with a three-way Show / Grey / Hide control. A row that differs from the preset has a copper dot and a reset control ("Back to preset").
- **Save as preset…** (asks for a name) and **Update "Plumbing & drainage"** (writes this view's changes into the preset and clears them from the view; asks first, because other views change too, and names how many).

The view row in the Sheets panel shows the preset name next to the view name, so a sheet's trade can be read without opening anything.

Service system rows only list systems present on the document. A category with nothing in it on that floor still shows, so the preset is complete.

### Sections and elevations

In this brief the Show list applies to plan and callout viewports. For a section or elevation, the **Show** button is disabled with the title "Sections and elevations show everything for now". Their faces do not carry a category yet (see Later).

## Part 3: drag views onto the sheet

The sheet overlay covers the Levels panel, so the drag source is inside the Sheets panel. Replace the view dropdown and **Place** button with a **Views** list grouped like the Levels panel: Floors, Sections, Elevations, Callouts.

- Each row is draggable onto the sheet canvas. It lands centred on the drop point, in paper mm, clamped inside the drawable area.
- Click or Enter on a row still places it at the first free spot (`freeSpotMm`), for keyboard use and for users who don't drag.
- Each row shows where the view is already placed: `A103, A201`, or nothing. A view already on this sheet is marked "on this sheet" but can still be placed again (e.g. two Level 1 plans with different Show lists).
- One undo step per drop ("Placed Section 5 on A103").

### Scale on placement

`placeViewOnSheet` currently gives a new view the first view's scale. That puts a section next to a 1:100 plan at 1:100. Change the rule:

- A floor plan takes the scale of the first floor plan on the sheet, else auto-fit.
- A section or elevation takes the scale of the first section or elevation on the sheet, else 1:50.
- A callout keeps its own blow-up scale, else auto-fit, as today.

Existing viewports keep the scale they have.

## Part 4: view numbers and heads with sheet references

### View numbers

- Each viewport gets `vp.number`, a short string unique on its sheet. It is assigned on placement as the lowest unused whole number from 1, and the user can edit it in the view row.
- The viewport title becomes a circle with the number, then the name, then the scale: `(2) Section 5 1:50`, like the reference sheet.
- Removing a viewport does not renumber the others. A sheet that was issued keeps its references.

### Which placement a head points to

A view can be on several sheets, so a head needs one sheet to name. Each view has one **main** placement:

- `vp.main = true` on at most one viewport per view, across all sheets.
- The first placement of a view becomes main. If the main viewport is removed, the earliest remaining placement (by sheet number, then view number) becomes main.
- The view row has a **Main** toggle. Making one viewport main clears the flag everywhere else for that view.

`mainPlacement(doc, view)` in `sheets.js` returns `{ sheet, vp }` or null. This is the only place that rule lives.

### Heads on sheet plans

Plan and callout viewports draw, when `heads` is Show:

- **Section heads:** the cut line and both heads, from `sectionMarkerGeometry()`, sized in paper mm (head circle 8 mm across). The head is split: view number on top, sheet number below (`2` over `A103`). A section that is not on any sheet prints its own number (`sectionHeadLabel`) on top and `—` below.
- **Callout boxes:** the box as a dashed rounded rectangle and the head from `calloutMarkerGeometry()`, split the same way. Only callouts on that viewport's floor (or with no floor) are drawn, as on the working plan.
- A head whose main placement is on the same sheet still prints the sheet number. The reference sheet does this, and it keeps a cut-out detail readable.
- A head is never drawn inside its own viewport (a callout viewport does not draw its own box).

Grey heads draw the line and circle in grey without text. That is rarely useful, but it keeps the three states consistent.

The working plan's section and callout heads are unchanged. The sheet's heads are drawn by the sheet.

## Later (not this brief)

- Callouts cut from a section or elevation (sill and head details for aluminium and waterproofing).
- A 3D viewport (view 4 on the reference sheet).
- Services drawn in sections and elevations, from `serviceMassingRoutes()`.
- A category on section and elevation faces, so the Show list applies to them.
- Note callouts (text with a leader) that belong to a category, so a glazing note only prints on sheets that show `openings`.

## Files

- `service-render.js`: the `paper` option on `drawServiceLevel`, run labels, drainage fall arrows, system line patterns.
- `sheet-show.js` (new): category list, defaults, `showCategoryOf`, `effectiveShow`, starter presets, preset create, rename, update, delete.
- `sheets.js`: `vp.show`, `vp.presetId`, `vp.number`, `vp.main` on `newViewport`; normalising old viewports; `mainPlacement`; numbering.
- `model.js`: normalise `doc.viewPresets`. A malformed preset is dropped. An unknown category key or state is dropped from `show`. A `presetId` that no longer exists is cleared.
- `ui.js`: `drawViewport` asks `effectiveShow` before each category, draws services and heads, draws the legend; Sheets panel Show popover, Views list with drag, view number and Main controls; new scale-on-placement rule.
- `v2.css`: Show popover, Views list, drag-over state on the sheet canvas.
- `SCHEMA.md`: the new fields under "Week 3: sheets".

## Tests

`web/v2/tests/sheet-show.test.js`:

- `effectiveShow` resolves in the order view, then preset, then default, for a show, a grey and a hide case.
- Services default to `hide`; every other category defaults to `show`.
- Deleting a preset clears `presetId` and copies its states into each view that used it, so `effectiveShow` returns the same for every category before and after.
- `showCategoryOf` puts a sanitary fixture in `fixtures`, a sofa in `furniture`, a BIC run in `joinery`, and a cold-water edge in `service.coldWater`.

`web/v2/tests/sheets.test.js`:

- A viewport saved before this change reads with an empty `show`, no preset, a number assigned in placement order, and `main` set on the first placement of each view.
- `mainPlacement` moves to the earliest remaining placement when the main viewport is removed.
- View numbers are not reused after a removal.
- Placing a section on a sheet whose only view is a 1:100 plan gives the section 1:50.

`web/v2/tests/services.test.js` (or a new `service-render` test using a recording context):

- With `paper`, a 22 mm pipe at 1:50 is drawn 0.44 mm wide, and a run with no stated diameter is drawn 0.25 mm wide.
- A run with no stated diameter is labelled with its tag and no size.
- An all-levels plan draws a riser marker once, not once per floor.
- `visible` returning false for drainage draws no drainage runs, joints or markers.

`model.js`: a document with a preset holding an unknown key and a view pointing at a missing preset normalises to the preset without that key and the view with `presetId` null.

## Acceptance

1. Open a job with services and an existing sheet. The sheet looks exactly as it did before.
2. On a Level 1 plan view, set cold water, hot water and drainage to Show. The runs print in their colours with `CW-01 Ø22`-style labels, drainage has fall arrows, risers show `↑ to Level 1`, and a legend lists the three systems.
3. Put the same Level 1 plan on a second sheet and pick **Aluminium & glazing**. Windows and doors with their marks print in black, walls and rooms in grey, and no pipes or furniture. The first sheet is unchanged.
4. Edit the Aluminium preset to hide `site`. Every view using it updates. A view with its own change to `site` keeps that change.
5. Drag Section 5 from the Views list onto the sheet beside a 1:100 plan. It lands where it was dropped, at 1:50, titled `(2) Section 5 1:50`.
6. The plan on that sheet shows the Section 5 head reading `2` over `A103`. Place Section 5 on another sheet as well. The head still names A103 until that other placement is made main.
7. Remove a view from a sheet. The other views keep their numbers.
8. A section or elevation viewport's Show button is disabled with its reason.
9. Every change above is one undo step and survives a reload.
10. `node --test web/v2/tests/` passes.
