# Levels, the Active cut and sections: review and suggestions

Prepared 1 December 2026, in response to the architect's notes in
`t037notes on BOS levels.docx`.

## Summary

BOS already has most of the pieces the architect needs: real levels with
elevations, renaming, inserting levels, offsets, walls that top out at the
level above, saved sections, and a "Show only this cut" switch. Where it goes
wrong is how those pieces are framed and joined up:

1. **The Active cut lists views as if they were levels.** The rail shows
   "Ground floor · floor", "Ground floor · ceiling", "First floor · floor",
   "First floor · ceiling" and "Roof · eaves" as five stops with heights. An
   architect reads that as five levels. In Revit, and in architectural
   practice, there are two levels there (L0 and L1). Ceiling plans and roof
   plans are *views of* a level, not levels.
2. **The level line means something different from what the architect
   means.** He wants every level line to be the top of the bare structural
   slab, with the slab hanging below it. BOS treats the ground level as
   finished floor level, with the slab top dropped below it by the build-up.
   On upper floors it treats the level as the slab top, but builds the slab
   *upward* from it. That's backwards from both Revit and his rule.
3. **Sections are saved, but you can't see or find them after they close.**
   No marker stays on the plan, there's no list to reopen them from (except
   the sheet viewport dropdown), they can't be deleted, and they don't show
   level lines. In Revit, the section is the place where levels are made and
   adjusted. In BOS it can't be.
4. **Several real bugs** turned up while tracing his examples (listed below).
   The first one in his notes, the slab landing on the wrong level, is one of
   them.

My recommendation is to **keep the Active cut idea but reframe it as a
level list**, and to **make saved sections the main place for working with
levels**. That gives the architect the workflow he already knows and keeps
the quick overview that makes the current panel useful.

---

## 1. How levels work in architecture

A **level** is a named horizontal datum: a height everything else is measured
from. On a South African house drawing you will usually see:

| Datum | Meaning |
|---|---|
| NGL | Natural ground level. A reference, not a storey. |
| UFL / SSL | Unfinished floor level, or structural slab level. The top of the bare slab. |
| FFL | Finished floor level. UFL plus screed and finish. |
| U/S wallplate, eaves, ridge | Roof references, measured from the levels. |

The architect's own east elevation (image 7 in his notes) labels its levels
**"0 - GROUND FLOOR UFL"** and **"1 - FIRST FLOOR UFL"**. That matches his
written rule: the level line is the unfinished slab top, and finishes go on
top later, when they're known. That's the normal convention at the
measure-and-cost stage. Screed thickness varies by finish (tiles and carpet
step differently), so a level that depends on finishes would keep moving.

The other things practice relies on:

- **Levels are set in section or elevation**, because that's the only view
  where height is visible. You draw a section through the building first,
  then add L0, L1, L2 in it and type their heights. The plan then follows the
  level you pick.
- **Heights are cumulative from L0.** L0 is 0, L1 is +3 000, L2 is +6 000,
  and a basement or step down is −650. Students are taught to set L0 first and
  build the stack from there.
- **Each element belongs to a level, with an offset.** A slab sits at L1. A
  sunken bathroom sits at L1 −50. A wall starts at L0 and runs up to L1.
- **A wall can span levels.** A double-volume wall starts at L0 and runs to
  L2. It's one wall, not two.
- **Ceiling and roof are views, not levels.** A reflected ceiling plan of L1
  is a drawing of L1 looking up. It isn't a new datum.

## 2. How Revit does it

Revit is the model the architect expects, and `PHILOSOPHY.md` already says
"we copy Revit's behaviours". The relevant ones:

**Levels**
- A level is a datum line. You can only create one in a **section or
  elevation view**, with the Level tool or by copying an existing level line
  and typing its height. Each level head shows its name and height (his image
  5: "L1 0", "L2 3600").
- Creating a level automatically creates its **floor plan** and **ceiling
  plan** views in the Project Browser.
- Moving a level moves everything hosted on it.
- A new project starts with two levels (Level 1 and Level 2). That's why
  "draw a wall, then sort out levels" works in Revit: there's always a level
  to draw on, and walls have an "unconnected height" until you tie them to a
  level above.

**Elements on levels**
- **Floor:** level plus "Height offset from level". The thickness goes
  **down** from the level. A 255 mm slab at L2 runs from L2 to L2 −255. This
  is exactly the architect's note.
- **Wall:** a base constraint (level and offset) and a top constraint ("Up to
  level: L2" plus offset, or a fixed height). One wall can span several
  levels.
- **Ceiling:** level plus height offset. It belongs to the level, and shows
  in that level's ceiling plan.

**The plan "cut"**
- Every plan view has a **view range**: a cut plane (1 200 mm above the
  level by default), a top, a bottom and a view depth. It's a property of the
  view, set once and rarely touched. Users don't move a cut up and down the
  building. They open a different view.
- **Underlay** shows another level faded beneath the current one (BOS's
  ghost). It's set per view, and can be off.
- **Visibility/Graphics** turns categories on and off per view.

**Sections and elevations**
- A section is drawn on the plan as a line with a head, a tail, a flip arrow
  and a **far clip** (view depth). It's a permanent view: it's listed in the
  Project Browser, and its marker stays on every plan it crosses. You
  double-click the marker head to open it.
- Sections are numbered as they are created, and **numbers are not reused**.
- Once a section is placed on a sheet, its head shows **detail number / sheet
  number** (for example 2 / A-201), and updates automatically.
- An elevation marker can be placed anywhere, pointed in any direction, and
  given a width (crop) and depth (far clip). The N/S/E/W elevations are just
  four markers the template places for you.
- Levels, annotation, text and dimensions can all be added in sections and
  elevations.

## 3. What BOS does today

| Area | Current behaviour | Where |
|---|---|---|
| Level data | Template levels (`00 FOUNDATION` −600, `01 GFL` 0, `02 L1` 3 000, `03 L2` 6 000), plus inserted levels on the document, plus per-job elevation and name overrides. | `web/samples/tsp-pack.json`, `web/v2/level-view.js` |
| Showing levels | "Add level" reveals template storeys one at a time, **capped at two above ground** (`MAX_FLOORS_TO_ADD`). "Insert level" adds a storey the template doesn't have. These are two commands for one idea. | `level-view.js` 79–152, `ribbon.js` 44–53 |
| Active cut rail | One station per level floor, one per level ceiling (from `floorToCeiling`), plus a synthetic "Roof · eaves" at top floor + floor-to-floor + 120 mm. | `buildHouseStations`, `level-view.js` 614–671 |
| Level datum | The ground storey's level is FFL. Its slab top is FFL minus `floorBuildUp`. Every other storey's level is its slab top. | `floor-levels.js` 64–73 |
| Slab geometry | A floor slab is extruded **upward** from its elevation (`z0` to `z0 + depth`). | `compile.js` 507–526, `massing.js` 683–712 |
| Walls | Base at the level (or attached base). Top is the type height, or "Up to [level above]". There's no "up to any level", and no top offset. | `level-view.js` 455–482, `ui.js` `syncWallTop` |
| Show one level | A "Show only this cut in the plan" checkbox on the Active cut panel. With it off, the level below is ghosted. | `index.html` 386–391, `isolateShows` |
| Sections | Two clicks plus a look side. Saved to `doc.sections` and opened in a window, overlay or float. **No plan marker afterwards, no list, no delete UI, no level lines.** | `section.js`, `ui.js` 14649–14672 |
| Section names | `Section ${sections.length + 1}` | `section.js` 182–184 |
| Elevations | Compass direction only (N, S, E, W), whole building, origin fixed at 0,0, no depth or extent. | `elevation.js` |
| PDF pages | Each page belongs to **one** level. | `sheet-set.js` `pagesForLevel` |

## 4. Each note traced to its cause

### "I selected the first-floor ceiling, drew a slab, and it went to the wrong level"

This is a bug. The floor tool records only `level: activeLevel`. The only stop
it handles specially is the roof. On a ceiling stop the slab is saved on the
storey (`02 L1`) with offset 0, so it lands at 3 000 (L1's floor), not 5 902.
In the 3D view, that's roughly where the ground-floor ceiling is, which is
what he saw.

```text
web/v2/ui.js  commitLinkedOutline / commitSlab
  level: activeLevel,
  ...
  if (activeStationKind() === "roof") row.atEaves = true;   // ceiling stop: nothing
```

The deeper cause is that he wanted a slab at about 6 000 (L2), but only two
storeys had been revealed, so the nearest thing on the rail was "First floor
· ceiling". With a plain list of levels he'd have picked L2.

### "Drawing and approving floor slabs" (confirm before creating)

Pressing Enter or clicking the first corner commits the slab immediately.
There's no sketch mode with a confirm (green tick) and cancel (red cross).
Revit shows the boundary in magenta and waits. The start point isn't
highlighted, and nothing warns about a nearly-but-not-quite-orthogonal edge.

### "I couldn't edit the triangle or move it to another level"

Both exist, but he couldn't find them. Corner editing ("Editing the floor:
Line / Corner") and a level dropdown are both in the inspector (his image 11
shows the editor). The dropdown lists **stations**, not levels, and only
appears when there are two or more. The triangle case needs reproducing with
him, to see whether it's a separate bug.

### Sections: markers, depth, fixed numbering, sheet reference

- **Markers:** the line is drawn only while placing it. Nothing draws saved
  sections on the plan afterwards.
- **Depth:** `far` is stored (default 20 m), but there's no handle or field
  to change it.
- **Numbering: fixed (1 December).** Each section stores its number, and
  the document keeps a counter that only goes up. Deleting Section 5 of 124
  leaves the others alone and never hands out 5 again. Files saved earlier
  carry on from their highest "Section N". Elevations still number by count.
- **Sheet reference:** not implemented.
- **Reopening: built (1 December).** Document > Views > **Sections window**
  opens the section second screen with every saved section listed down the
  left:
  - Click a section to open it.
  - **Beside** shows another next to it, up to four at once, each with its
    own pan, zoom and Fit.
  - ✕ deletes a section (Undo brings it back).
  
  Existing / Proposed and Services apply to every pane. Drawing a new section
  still opens it straight away, and it joins the list.

### "Use the section to establish and add levels" / "Insert Level in the section"

Not possible today. Sections draw no level lines, and levels can only be
inserted from the ribbon dialog or edited on the Active cut rail.

### "Level line = top of structural slab, slab hangs below it"

Two mismatches:
1. The ground level is FFL, and the slab top sits below it by the build-up.
   He wants the level to *be* the slab top, with finishes added above it
   later.
2. Every slab is built upward from its level, so a 255 mm slab at L2 sits on
   top of the L2 line instead of below it.

### "L0 = 0, L1 +3 000, L2 +6 000, −650 below"

The data supports this already, since elevations are relative to ground.
Three things get in the way:
- The template names (`01 GFL`, `02 L1`) and the two-storey reveal cap.
- Two separate commands for adding a level.
- **A real bug:** the Insert level field turns only the first comma into a
  decimal point, so `3,000` (the way he writes heights) is stored as **3 mm**
  (`ui.js` 3656–3658). The validation message also says "elevation in
  metres, e.g. 6", although the field takes mm (`level-view.js` 402).

### "Elevations: more than N/S/E/W, with position, depth and name"

Elevations are compass-only and always show the whole building. A placed
elevation is a section whose near plane sits outside the building and draws
no cut faces, so the section code can be reused.

### "See only one level, with a box to tick what I need"

**Built (1 December).** The checkbox is now called "Show only this level". A
**Levels on the plan** list under it shows every storey, with a tick for
each:
- The level being edited is always ticked and marked "editing".
- Tick any other level to see it faded underneath. Faded levels can't be
  picked, so nothing on them is changed by accident.
- Untick everything to see the edited level alone.
- Until the user ticks something, the plan behaves as before (the
  neighbouring level faded). "Back to automatic" returns to that.
- The choice is a view setting saved in the browser, not in the drawing.

Faded levels are drawn the same way the neighbour ghost always was
(`fadedPlanLevels` in `level-view.js`). The 3D view doesn't use the list yet.

### "There could be multiple levels per drawing"

He means **output sheets**: one printed drawing can carry several views (the
ground floor plan, the first floor plan, Section 2 and the east elevation),
and you choose what goes on each sheet depending on who it's for. The
municipality gets a different set from the electrician.

BOS today:
- A sheet has **one fixed viewport** that fills the page. It shows the plan
  (one level, or all levels at once), one section, one elevation or one
  callout (`sheets.js`: "One fixed viewport per sheet").
- Nothing on the view controls what's shown for each audience. Services and
  finishes visibility is a global screen setting, not saved with a sheet.
- Sheet numbers are `A-${100 + sheets.length}`, so deleting a sheet reuses a
  number (the same bug as sections).

How Revit does it:
- A **view** (a plan of one level, a section, an elevation, a 3D view, a
  schedule) is the unit. Each view has its own visibility settings: which
  categories show, at what detail, and with what underlay.
- **View templates** save those settings under a name ("Electrical plan",
  "Municipal submission") and apply them to many views at once.
- **Duplicate view** makes a second copy of "L0 plan" for the electrician,
  with lighting and plugs on and furniture off.
- A **sheet holds many viewports**, each a view at its own scale, dragged into
  position. A view can sit on only one sheet. That's why you duplicate it for
  a second audience.
- **Sheet sets** (Print > selected views/sheets) group sheets for printing:
  "Council set", "Electrical set".

Design for BOS. The client wants **no named presets**: who gets what changes
from job to job (a builder may do the plumbing too), so the user picks views
for each sheet instead.
1. **Several viewports per sheet.** On a sheet, "Add view" lists every view:
   the plan of each level, every section, every elevation, every callout.
   Tick the ones this sheet needs. Each lands as its own viewport with its
   own scale and title ("1 Ground floor plan 1:100"), and can be dragged.
2. **What each viewport shows is ticked on the viewport itself**, from the
   same switches the screen already has: existing / proposed, each service
   system (cold water, hot water, drainage, electrical, gas), finishes,
   furniture, dimensions and text. No saved audience names. The ticks stay
   with that viewport.
3. **The same view can go on more than one sheet**, each copy with its own
   ticks. One ground floor plan can then appear on the council sheet with
   services off and on the plumber's sheet with water and drainage on. This
   is simpler than Revit, where a view can sit on only one sheet and has to
   be duplicated first.
4. **Printing:** tick the sheets to print or export together. Nothing has to
   be named.
5. **Fixed sheet numbers** (a counter that only goes up), and section heads
   showing detail number / sheet number once placed.

This also settles the earlier "one PDF page with several levels" question for
imports: it's no longer needed.

### "Begin with a wall at a level, then add levels"

Mostly supported. A wall drawn on L0 takes its type height, and a wall set to
"Up to level above" follows when a level is inserted. What's missing is that
walls drawn before L1 exists stay at a fixed height, with nothing offering to
tie them to the new level.

### Wall heights: start level, end level, override, change many at once

The architect wants every wall to start at a level, to pick the level it ends
at (or override with a height), and to change the height of one or more walls
quickly. From the developer's side, it should be easy to see where each wall
ends.

What BOS has today:

| Need | Today |
|---|---|
| Start at a level | Yes: the active level. A base offset exists only as a side effect of Detach (`baseOffset`). There's no field for it. |
| Choose the end level | Partly. "Up to [the level directly above]" or a fixed height. A wall can't end at L2 from L0, and there's no top offset (for example "L1 −255" to stop under the slab). |
| Override | Yes, a fixed height in mm. |
| Change several walls at once | **No.** The Top and Height fields only respond when exactly one wall is selected (`ui.js` `ctxTop` change handler, `ctxWallH` via `soleOf`). |
| Find the height quickly | The fields are folded away under "Wall height and other settings". The plan shows nothing about height. |

How Revit does it, which is what the architect expects:

- Every wall has four properties: **Base constraint** (a level), **Base
  offset**, **Top constraint** ("Up to level: any level", or "Unconnected"
  with a height), and **Top offset**.
- The options bar while drawing has **Height / Depth** and a level dropdown,
  so you choose the end level before you click.
- Select 1 or 50 walls and the Properties palette edits all of them. Values
  that differ show blank ("varies"). Changing a field sets it on every
  selected wall.
- Revit best practice is to **tie walls to levels, not fixed heights**, so
  changing L1 from 3 000 to 3 150 moves every wall that ends there. Fixed
  ("unconnected") heights are for parapets, garden walls and partitions that
  stop short.
- Revit itself doesn't show wall heights on the plan. Firms use view filters
  to colour walls by a parameter, or check in a section. That's a gap BOS can
  do better on.

Suggested design for BOS:

1. **Four wall fields, always visible when a wall is selected** (not folded):
   `Base: L0 + 0` and `Top: Up to L1 − 0` or `Top: Height 2 700`. The top
   dropdown lists every level above the base level, plus "Height (fixed)".
2. **While drawing walls**, the placement bar shows the same choice:
   "Top: Up to L1 ▾" with the height it gives ("= 3 000 mm").
3. **Default to "Up to next level"** when a level exists above, and to the
   type height when it doesn't. When a level is added above, offer: "12 walls
   on L0 have a fixed height. Tie them to L1?"
4. **Multi-select editing:** the same fields work on every selected wall,
   showing "varies" where they differ. Add a quick "Select all walls on this
   level" (or "select similar") so changing 40 walls is two clicks.
5. **See where walls end:**
   - On hover or selection, a small label on the wall: `L0 → L1 · 3 000`.
   - A plan toggle, **Colour walls by top**: each top level gets a colour
     (L1 blue, L2 green, fixed height orange), with a legend. Walls on a fixed
     height stand out immediately. This is the "quick way to know" you asked
     for.
   - Level lines in sections (Phase 1 item 7) show the same thing in
     elevation.
   - Check panel: "5 walls end at a fixed height, not a level", listed and
     selectable, because that's usually a mistake once the levels are set.
6. **Top offset** handles the 255 mm slab case: a wall up to L1 with offset 0
   runs to the slab top. If walls should stop under the slab, that's −255,
   or, once slabs hang below their level, "Up to underside of slab" can be
   added later as an attach.

### Walls are bare 110 or 220; plaster, paint and tiles are finishes

The client doesn't want Revit's habit of one wall type per combination
("wall with plaster", "wall with plaster and paint", "wall with plaster and
tiles"). A wall is the bare masonry, 110 or 220 mm, measured bare. Anything
applied to it is a finish.

BOS today is half-way there:
- **The finish side already works this way.** Plaster is a finish layer (a
  coat, priced per m², `finish-data.js`), and paint and tiles sit on top of
  it, per wall face.
- **The wall types still carry plaster from the Revit template.** "Masonary
  wall 110mm (plaster)" is drawn and measured **130 mm** thick, and the
  "220mm (plaster)" type is **240 mm** (`tsp-pack.json`). So the plan draws
  plaster thickness into the wall, wall dimensions aren't bare, and plaster
  can be counted twice: once in the type, once as a finish.

What to change:
1. **Wall types are bare:** 110 mm and 220 mm (plus the pool and foundation
   variants), named without "plaster". `build-pack.js` already separates a
   type's masonry core from its overall thickness for the label
   (`walls.js` 65–77). Use the core as the drawn and measured thickness.
2. **Plaster is a default finish, not a type.** A new wall gets plaster on
   both faces by default (the existing "computed plaster default"), which the
   user can change per face to paint, tiles or none.
3. **Existing jobs:** a wall on a "(plaster)" type moves to the matching bare
   type. Its centreline stays where it is, so it gets 10 mm thinner on each
   face, and its plaster becomes a finish on both faces. Totals stay the
   same, and plaster is counted only once.
4. **Dimensions** measure to the bare wall face, as the client asked.
   Finished dimensions can come later for interior plans.

---

## 5. The Active cut: both views

**What it gets right (the developer's view).** One glance shows the whole
height stack. Clicking or paging through floors is fast. Heights can be
edited inline. The isolate switch is useful. For someone checking the
model, it's a good overview.

**Why the architect has no use for it.** It answers a question he doesn't
ask, in words he doesn't use.
- "Cut" isn't his word. He says level, plan, ceiling plan, or section.
- It mixes levels and views in one list, so it looks like there are more
  levels than there are.
- The drawing is a generic schematic house, not *his* building, so it can't
  replace a real section.
- It has a stop that doesn't exist ("Roof · eaves"). Removing it was already
  decided in `LEVELS-ROOF-CEILING-RENAME-BRIEF.md` Part 1, but not built.
- Picking a stop changes which plan you see, but not where the next element
  goes (the ceiling-stop slab bug). That makes it unreliable as a drawing
  tool.

**Recommendation: keep the panel, change what it's for.**
1. Rename it **Levels**, and list only real levels: L2, L1, L0, Foundation,
   and NGL marked as a reference. Show elevations from L0, as he specified.
2. Each row: click to open that level's plan. A visibility control (show,
   faded, hidden) answers his "box where you can click on what you need".
   Double-click the name or height to edit, as today.
3. Replace the ceiling stops with a **Floor plan | Ceiling plan** switch at
   the top. A ceiling plan is a view of the selected level. The floor tool is
   disabled in a ceiling plan, or warns there, so the slab bug can't happen.
4. Replace the schematic house with a **Sections** list: each saved section
   by number and name, one click to reopen. Keep the schematic as an optional
   collapsed "Overview" if you still want it.
5. Make the panel collapsible, so it doesn't take space when he isn't using
   it.

He gets Revit's Project Browser and level-head behaviour, and you keep the
quick overview.

---

## 6. Suggested work, in priority order

Sizes are rough: **S** is about a day or less, **M** 2–4 days, **L** 1–2
weeks.

### Done on 1 December

- Section numbers are fixed and never reused (elevations still to do).
- Sections window: a second screen listing every saved section. Open one,
  show up to four side by side, or delete.
- Levels on the plan: show one level, or tick several to see them faded
  together.
- History panel starts hidden. Its wording is unchanged.

### Phase 1: minimum, unblocks his workflow

| # | Item | Size |
|---|---|---|
| 1 | **Fix:** a floor drawn on a ceiling stop goes to the wrong height. Short term, block or warn. Properly, item 6. | S |
| 2 | **Fix:** Insert level parses `3,000` as 3 mm. Treat a comma followed by exactly three digits as a thousands separator, and correct the "metres" message. | S |
| 3 | **Bare wall types:** 110 and 220 mm cores, plaster as a default finish on both faces, existing jobs moved over on load (section 4). | M |
| 4 | **Level line = top of structural slab.** Slabs extrude downward from their level. The ground level is the slab top, and `floorBuildUp` becomes a finish allowance above it. Normalise existing documents on load (see decision A). | M |
| 5 | **Section markers on the plan:** a numbered marker on every plan the line crosses, double-click to open it in the Sections window, a draggable or typed depth (far clip), rename. | M |
| 6 | **Levels panel** (section 5): real levels only, Floor plan / Ceiling plan switch, Sections list. Remove the Roof · eaves stop (the brief's Part 1). Per-level visibility is done. | M |
| 7 | **Level lines in sections**, with heads showing name and height from L0. **Insert level** and height editing inside the section view. | M |
| 8 | **One "Add level" command.** Drop the template reveal cap. Template levels become suggested names and heights. A new job starts at L0 = 0. | S–M |
| 9 | **Slab sketch mode:** highlighted start point, magenta outline, Finish (✓) / Cancel (✗), and a warning when an edge is a few degrees off a wall's direction. | M |
| 10 | **Wall base and top:** base level and offset, top "Up to [any level above]" or fixed height, top offset. Shown unfolded in the inspector and in the placement bar. Defaults to the next level up. | M |
| 11 | **Edit several walls at once:** the same fields on a multi-selection, with "varies" where values differ, plus "select all walls on this level". | S–M |
| 12 | **See where walls end:** a hover label (`L0 → L1 · 3 000`), a "Colour walls by top" plan toggle with a legend, and a Check item for walls on a fixed height. | M |

### Phase 2: next

| # | Item | Size |
|---|---|---|
| 13 | Placed elevations: position, direction, width, depth and name, reusing the section code. N/S/E/W become four default markers. | M |
| 14 | Text, lines and notes in sections and elevations, for contractors. Then a standard-notes library. | M |
| 15 | **Sheets with several viewports:** pick any views for a sheet, each with its own scale and title, draggable. The same view can go on several sheets. Fixed sheet numbers. | L |
| 16 | **Ticks on each viewport** for what it shows (existing / proposed, each service system, finishes, furniture, dimensions, text), and printing a ticked set of sheets. No named presets. | M |
| 17 | Section and elevation head reference (detail number / sheet number) once placed on a sheet. | S–M |
| 18 | When a level is added above, offer to tie the fixed-height walls below to it. | S |
| 19 | Tab to cycle overlapping picks (rooms, walls, floors), as in Revit. | S–M |
| 20 | A storey with no ceiling (the brief's Part 2). | S–M |

### Later

Finished-floor build-ups by finish type and screed steps, finished
dimensions on interior plans, section sub-regions, and deeper attach chains.

### Smaller items from the same notes

- Rooms: rename, and "go to room" should zoom to the room, not the whole
  floor.

---

## 7. Decisions

**A. Level datum: the level line is the top of the bare slab (UFL).**
Decided on best practice and the architect's own notes and drawings.
Example, a ground floor with a 75 mm screed and tiles:

| | Today | After |
|---|---|---|
| L0 = 0 is... | the finished floor (FFL) | the top of the bare slab (UFL) |
| Slab top | −75 | 0 |
| Finished floor | 0 | +75 (shown as a spot level when known) |
| 255 mm slab at L1 | 3 000 to 3 255 (sits on the line) | 2 745 to 3 000 (hangs below) |
| "Floor build-up" field | lowers the slab below the level | finish thickness on top of the level |

Walls start at the level, which is the bare slab, so wall heights and areas
are measured bare, as he asked. Part C room heights (finished floor to
ceiling) subtract the build-up once it's known, and say "assumed" until then.
The SANS 10400-K damp-proof course (DPC) rule still reads the slab top, which
is now simply the level.
Existing jobs: on load, any ground-floor object is raised by the stated
build-up, so nothing moves relative to the slab.

The same rule applies to walls: a wall is bare masonry, 110 or 220 mm.
Plaster, paint and tiles are finishes on its faces, never part of its type
(section 4, "Walls are bare 110 or 220").

**B. Multiple levels per drawing: sheets carry several views.** Decided: the
user picks any views for each sheet, and ticks what each viewport shows. No
named presets, because who gets what changes from job to job (section 4,
Phase 2 items 15–16).

**C. Starting levels: like Revit.** A new job starts with **L0 at 0 and L1 at
+3 000**, named as the architect teaches. Levels are added in a section or
from the Levels panel. The foundation stays as a level below L0 (−600 by
default), drawn in sections but not counted as a storey. Most SA Revit
templates carry a "T.O. Footing" or "Foundation" level the same way, and
BOS's foundation-wall logic already depends on it.

**D. Ceilings: a ceiling plan view of each level.** Revit practice: a ceiling
is an element on a level with a height offset, seen in that level's ceiling
plan. It isn't its own datum. The level's default ceiling height stays as a
level property.

**E. The Active cut panel:** show him the reframed Levels panel (section 5)
as a mock-up before building it.

**F. History panel:** hidden. Done; the wording is left as it is.
