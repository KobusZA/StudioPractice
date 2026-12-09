// Toolbar information architecture. It started as the customer's four
// toolbars ("TSP Build Pro - Business Requirements", 02 Sept 2026) plus a
// Check tab the sheet does not ask for. Compliance checking is the thing
// Revit cannot do, so it gets a tab rather than being hidden in a panel.
//
// Commands have since moved onto the contextual Modify tabs, the plan strip
// and the Active cut panel. This file is what is on the row now.
//
// A function is one of three things:
//   categories  - filters the type list and arms a drawing tool
//   command     - runs something immediately
//   todo        - not built yet; renders disabled with the reason on hover,
//                 because a greyed button with an honest tooltip reads as a
//                 roadmap and a missing button reads as a gap.

export const RIBBON = [
  {
    id: "build",
    label: "Build",
    groups: [
      {
        label: "Underlay",
        // With nothing loaded this group is the two ways in, and nothing
        // else. Once a sheet is loaded, Edit sheet joins them. It selects
        // the sheet, which opens Modify | Sheet (SHEET_TAB below).
        // Hide and Model / Sheet are on the plan strip. DWG and CAD live on Output.
        items: [
          // `anchor` marks a group's one lead button: the tool used most in
          // it. It renders large; the rest sit beside it as small rows, and
          // ribbon-fit.js shrinks the lead last.
          { id: "underlay", label: "PDF / image", command: "underlay", anchor: true },
          { id: "satellite", label: "Satellite", command: "satellite" },
          { id: "underlay-adjust", label: "Edit sheet", command: "underlay-adjust", needsUnderlay: true },
          { id: "trace-view", label: "Model", command: "trace-view", contextOnly: true },
          { id: "calibrate", label: "Set scale", command: "calibrate", contextOnly: true },
          { id: "reference", label: "Elevations & sections", command: "reference", contextOnly: true },
          { id: "align-floors", label: "Align sheets", command: "align-floors", contextOnly: true },
          { id: "sheet-list", label: "Sheet list", command: "sheet-list", contextOnly: true },
          { id: "underlay-toggle", label: "Hide", command: "underlay-toggle", contextOnly: true },
          { id: "underlay-off", label: "Remove…", command: "underlay-off", contextOnly: true },
          // The selected sheet's own settings. They used to sit on its row in the sheet list.
          { id: "sheet-opacity", label: "Opacity", command: "sheet-opacity", contextOnly: true },
          { id: "sheet-floor", label: "Floor…", command: "sheet-floor", contextOnly: true },
          { id: "sheet-use-as", label: "Use as…", command: "sheet-use-as", contextOnly: true },
          { id: "sheet-zoom", label: "Zoom to", command: "sheet-zoom", contextOnly: true },
          { id: "sheet-untrace", label: "Don't trace", command: "sheet-untrace", contextOnly: true },
          { id: "sheet-split", label: "Split page", command: "sheet-split", contextOnly: true },
          { id: "sheet-move-all", label: "Move floor…", command: "sheet-move-all", contextOnly: true },
          { id: "sheet-replace", label: "Replace file…", command: "sheet-replace", contextOnly: true },
          { id: "sheet-revision", label: "New revision…", command: "sheet-revision", contextOnly: true },
        ],
      },
      {
        label: "Levels",
        items: [
          // One Add level: the template's next storey is its suggestion, not
          // its limit (PHILOSOPHY.md). "Floor" is kept for slabs, so a storey
          // is always a level on the ribbon.
          { id: "add-floor", label: "Add level", command: "add-floor" },
          { id: "remove-floor", label: "Remove level", command: "remove-floor" },
          { id: "wall-tops", label: "Colour walls by top", command: "wall-tops" },
        ],
      },
      {
        // Doors and windows are hosted by a wall, so they sit with it.
        label: "Walls & openings",
        short: "Walls",
        items: [
          { id: "walls", label: "Walls", tool: "wall", categories: ["wall"], anchor: true },
          { id: "doors", label: "Doors", tool: "door", categories: ["door", "opening"] },
          { id: "windows", label: "Windows", tool: "window", categories: ["window"] },
          { id: "boundary", label: "Boundary", tool: "wall", categories: ["boundarywall", "fence"] },
          { id: "foundations", label: "Foundations", tool: "wall", categories: ["foundation"] },
        ],
      },
      {
        // The room names a space the walls already enclose. It sits with the
        // walls, not with the drawing marks.
        label: "Rooms",
        items: [
          { id: "rooms", label: "Room", tool: "room", categories: ["floor"], anchor: true },
          { id: "room-sep", label: "Room separator", command: "room-sep" },
        ],
      },
      {
        // A ceiling draws at floor-to-ceiling height above the active level's
        // datum, not flush with it. Its hint says so on hover, since it now
        // sits next to Floors. See floor-levels.js's roomCeilingHeight.
        label: "Floors & roofs",
        short: "Floors",
        items: [
          { id: "floors", label: "Floors", tool: "slab", categories: ["floor", "pool"], anchor: true },
          { id: "ceilings", label: "Ceilings", tool: "slab", categories: ["ceiling"], hint: "Draws at floor-to-ceiling height above this level, not at floor level." },
          { id: "roofs", label: "Roofs", tool: "roof", categories: ["roof", "carport"] },
          { id: "roof-cut", label: "Cut roof", tool: "roof-cut" },
        ],
      },
      {
        // Ramps and railings are left off until the template has types for
        // them, rather than sitting greyed out on the row.
        label: "Structure",
        items: [
          { id: "columns", label: "Columns", tool: "beam", categories: ["column"], anchor: true },
          { id: "stairs", label: "Staircases", tool: "place", categories: ["stair"] },
          { id: "beams", label: "Beams", tool: "beam", categories: ["beam"] },
        ],
      },
      {
        label: "Services",
        items: [
          { id: "electrical", label: "Electrical", tool: "place", categories: ["electrical"] },
          // Water heaters are plumbing fixtures: one button, both categories.
          { id: "plumbing", label: "Plumbing", tool: "place", categories: ["sanitary", "waterheater"] },
          { id: "drainage", label: "Drainage", tool: "place", categories: ["drainage"] },
          // 2.5D routing.
          // The three buttons above already place a component with the palette
          // filtered to one trade. Route is the other create action.
          // The rest edit a route that exists, so they live on the contextual
          // Modify | Services tab (`contextOnly`), not on this row.
          { id: "service-route", label: "Route", command: "service-route" },
          { id: "service-node", label: "Add node", command: "service-node", contextOnly: true },
          { id: "service-rise", label: "Rise / drop", command: "service-rise", contextOnly: true },
          { id: "service-connect", label: "Connect", command: "service-connect", contextOnly: true },
          { id: "service-type", label: "Change size / type", command: "service-type", contextOnly: true },
          { id: "service-slope", label: "Drainage slope", command: "service-slope", contextOnly: true },
        ],
      },
      {
        // Finishes are applied last, once the shell is drawn, so they sit
        // with the fit-out rather than next to the walls.
        label: "Interiors",
        items: [
          { id: "furniture", label: "Furniture", tool: "place", categories: ["furniture"], anchor: true },
          { id: "casework", label: "Casework", tool: "place", categories: ["casework"] },
          { id: "scale-person", label: "Person", tool: "scale-figure", figure: "person" },
          { id: "scale-car", label: "Car", tool: "scale-figure", figure: "car" },
          { id: "wall-finishes", label: "Wall finishes", command: "wall-finishes" },
          { id: "finishes", label: "Floor finishes", command: "finishes" },
        ],
      },
    ],
  },
  {
    id: "document",
    label: "Document",
    groups: [
      {
        label: "Annotate",
        items: [
          { id: "text", label: "Text", command: "text" },
          { id: "dimensions", label: "Dimensions", command: "dimensions" },
          { id: "lines", label: "Line", command: "lines" },
          { id: "region", label: "Fill", command: "region" },
          { id: "revision", label: "Revision cloud", command: "revision" },
        ],
      },
      {
        label: "Views",
        items: [
          { id: "section", label: "Section", command: "section" },
          // Every saved section on the second screen: open one, or several side by side.
          { id: "section-screen", label: "Sections window", command: "section-screen" },
          { id: "elevation", label: "Elevation", command: "elevation" },
          // Drawn on the plan, the same way a section is, so it sits with them.
          { id: "callout", label: "Call out", command: "callout" },
          { id: "grids", label: "Grids", todo: "Week 3, with the TSP grid head." },
        ],
      },
      {
        label: "Project",
        items: [
          { id: "project-info", label: "Project settings", command: "project-info" },
        ],
      },
      {
        label: "Site",
        items: [
          { id: "property-line", label: "Property line", command: "property-line" },
          { id: "sg-coords", label: "SG diagram coordinates", command: "sg-coords" },
          { id: "building-line", label: "Building line", command: "building-line" },
          { id: "contours", label: "Contours", todo: "Tier 3: needs a terrain model." },
          { id: "platform", label: "Platform cut-out", todo: "A cut and fill platform needs the terrain model that contours provide." },
        ],
      },
    ],
  },
  {
    id: "modify",
    label: "Modify",
    groups: [
      {
        label: "Modify",
        items: [
          // On this row: the trims pick as you go, and Join, Cut, Merge,
          // Split and Align have no fuller home. Move, Copy, Rotate, Mirror,
          // Select same type, Attach and Detach are on the contextual tab
          // for the selection (`contextOnly`), so they are not drawn twice.
          { id: "trim-corner", label: "Trim to corner", tool: "trim-corner" },
          { id: "trim-single", label: "Trim single", tool: "trim-single" },
          { id: "trim-circle", label: "Trim circle", tool: "trim-circle" },
          { id: "join", label: "Join", command: "join" },
          { id: "cut", label: "Cut", command: "cut" },
          { id: "merge", label: "Merge", command: "merge" },
          { id: "split", label: "Split", command: "split" },
          { id: "align", label: "Align", command: "align" },
          { id: "move", label: "Move", command: "move", needsSelection: true, contextOnly: true },
          { id: "select-similar", label: "Select same type", command: "select-similar", needsSelection: true, contextOnly: true },
          { id: "rotate", label: "Rotate", command: "rotate", needsSelection: true, contextOnly: true },
          { id: "mirror", label: "Mirror", command: "mirror", needsSelection: true, contextOnly: true },
          { id: "copy", label: "Copy", command: "copy", needsSelection: true, contextOnly: true },
          { id: "attach", label: "Attach base", command: "attach", needsSelection: true, contextOnly: true },
          { id: "detach", label: "Detach base", command: "detach", needsSelection: true, contextOnly: true },
          { id: "add-foundation", label: "Foundation under", command: "add-foundation", needsSelection: true, contextOnly: true },
          // Defined here once, shown only on the contextual tabs
          // (`contextOnly`): they act on one kind of selection.
          // "Split here" drags along the wall already selected. "Split" above asks which element, then does the same drag for a wall, beam or line.
          { id: "split-wall", label: "Split here", command: "split-wall", contextOnly: true },
          // Moved out of the wall inspector: every wall on this wall's level, to set base and top together.
          { id: "select-level-walls", label: "Select all on level", command: "select-level-walls", contextOnly: true },
          { id: "snap", label: "Snap end", command: "snap", needsSelection: true, contextOnly: true },
          // Opens the elevation strip under the plan. The name says that.
          { id: "edit-face", label: "Show face", command: "edit-face", contextOnly: true },
          { id: "flip-face", label: "Flip face", command: "flip-face", contextOnly: true },
          { id: "second-screen", label: "Second screen", command: "second-screen", contextOnly: true },
          // The open wall face or floor picture has its own tab. These two
          // are that tab's work: add a finish, and close the picture.
          { id: "add-finish", label: "Add a finish", command: "add-finish", contextOnly: true },
          { id: "finish-done", label: "Done", command: "finish-done", contextOnly: true },
          { id: "flip-hinge", label: "Flip hinge", command: "flip-hinge", contextOnly: true },
          { id: "flip-swing", label: "Flip swing", command: "flip-swing", contextOnly: true },
          { id: "roof-cut-here", label: "Cut into this roof", command: "roof-cut-here", contextOnly: true },
          { id: "edit-poly", label: "Edit as polygon", command: "edit-poly", contextOnly: true },
          { id: "follow-walls", label: "Follow external walls", command: "follow-walls", contextOnly: true },
          // Shown on a contextual tab only while more than one thing is selected.
          { id: "mark-existing", label: "Existing", command: "mark-existing", contextOnly: true },
          { id: "mark-proposed", label: "Proposed", command: "mark-proposed", contextOnly: true },
        ],
      },
      {
        label: "Arrange",
        items: [
          { id: "group", label: "Group", command: "group", needsSelection: true },
          { id: "ungroup", label: "Ungroup", command: "ungroup", needsSelection: true },
          // Undo and Redo are in the title bar, the History panel, and
          // Ctrl+Z / Ctrl+Y. Delete is the Delete key, and on every
          // contextual tab, so it stays defined here only for those tabs.
          { id: "delete", label: "Delete", command: "delete", needsSelection: true, contextOnly: true },
        ],
      },
    ],
  },
  {
    id: "output",
    label: "Output",
    groups: [
      {
        label: "3D",
        items: [
          { id: "view-3d", label: "3D", command: "view-3d" },
          { id: "view-camera", label: "Camera", command: "view-camera" },
        ],
      },
      {
        label: "Schedules",
        items: [
          { id: "boq", label: "BOQ", command: "boq" },
          { id: "bom", label: "BOM", command: "bom" },
        ],
      },
      {
        label: "Exchange",
        items: [
          { id: "export-dxf", label: "Export CAD", command: "export-dxf" },
          { id: "export-ifc", label: "Export IFC", command: "export-ifc" },
          // Import formats, still unbuilt. They used to sit on Add drawing;
          // a file format belongs with the other exchange commands.
          { id: "dwg", label: "DWG", todo: "DWG is vector; the raster underlay lands first and a DWG parser follows." },
          { id: "cad", label: "CAD", todo: "DXF shares the DWG parser and lands with it." },
        ],
      },
      {
        label: "Print",
        items: [
          { id: "sheets", label: "Sheets (A0–A4)", command: "sheets" },
          { id: "print-boq", label: "Print BOQ", todo: "Week 3, with the vector PDF export." },
          { id: "print-bom", label: "Print BOM", todo: "Week 3, with the vector PDF export." },
        ],
      },
    ],
  },
  {
    id: "check",
    label: "Check",
    groups: [
      {
        // One command. The panel already groups the findings under Part C,
        // Part O, Part M and Zoning, so four buttons would all open the same thing.
        label: "Compliance",
        items: [
          { id: "check", label: "Run checks", command: "check" },
        ],
      },
      {
        label: "Data",
        items: [
          { id: "gaps", label: "Data quality", command: "gaps" },
        ],
      },
    ],
  },
];

/** Every function keyed by id, for restoring the active one after a re-render. */
export function ribbonItems() {
  const out = new Map();
  for (const tab of RIBBON) {
    for (const group of tab.groups) {
      for (const item of group.items) out.set(item.id, { ...item, tabId: tab.id, group: group.label });
    }
  }
  return out;
}

const ITEM_INDEX = ribbonItems();

/**
 * Next-step hints shown over the canvas once a tool is armed (a
 * category/tool function became the active function). This is real UX -
 * "what do I do now" - not a decoration, so it lives with the item ids
 * rather than duplicated per tab.
 */
export const HINTS = {
  underlay: "Load a PDF or image to trace.",
  satellite: "Load a satellite view of an address or coordinates, already at true scale.",
  "sheet-list": "Show or hide the list of pages in the inspector.",
  "align-floors": "Click the same point on each sheet, such as a building corner. That lines up different floors, or two drawings of one floor — walls on one sheet, something else on the other. The other sheets move onto the one that stays put. Walls already drawn on a moved floor move with that sheet. A second drawing of the same floor moves on its own, and the walls stay with the sheet that does not move.",
  reference: "Open the elevations and sections from the imported PDF, and type each floor-to-ceiling height.",
  calibrate: "Click two points on the sheet, then type the real distance or drag a corner to resize.",
  "underlay-adjust": "Edit this sheet. Its scale, alignment and removal are on Modify | Sheet.",
  "underlay-toggle": "Hide the sheet without removing it.",
  "trace-view": "Switch between the sheet and the modelled walls. The sheet view keeps PDF openings visible.",
  "sheet-opacity": "How strongly this sheet shows under the plan.",
  "sheet-floor": "Move this sheet to another floor.",
  "sheet-use-as": "Show this page beside the plan as an elevation, section or other page. It comes off the floor.",
  "sheet-zoom": "Zoom the plan to this sheet.",
  "sheet-untrace": "Take this sheet off the plan but keep it in the list under Not drawn.",
  "sheet-split": "Split this page into two plans that share one scale, each on its own floor.",
  "sheet-replace": "Swap this sheet's PDF file for another. Other files stay.",
  "sheet-revision": "Match a newer version of this sheet's PDF to its sheets and keep their placement.",
  "sheet-move-all": "Move every sheet on this sheet's floor to another floor.",
  "underlay-off": "Remove the sheet, or the whole imported plan set, from the plan. Asks first, and can be undone for a few seconds.",
  walls: "Click to start a wall, click again to end. Chain continues from the last end; untick it to start each wall fresh. Offset shifts the wall off the line you click. Draw on the centreline or a face. Space flips the face. Hold Shift to keep it square. Esc, right-click or Exit to stop.",
  boundary: "Click to start a boundary wall or a fence, click again to end. Draw on the centreline or a face. Space flips the face. Hold Shift to keep it square. Esc, right-click or Exit to stop.",
  foundations: "Click to start a foundation, click again to end. Draw on the centreline or a face. Space flips the face. Hold Shift to keep it square. Esc, right-click or Exit to stop.",
  floors: "Click around a room to draw a floor slab.",
  roofs: "Click around the outline to draw a roof.",
  "roof-cut": "Click inside a roof, then around the part to cut. Enter closes it. Hole leaves the roof with an opening. Remove takes that part off. Esc steps back.",
  ceilings: "Draws at floor-to-ceiling height above this level, not at floor level.",
  doors: "Click a wall to place a door.",
  windows: "Click a wall to place a window.",
  stairs: "Click to place a stair.",
  electrical: "Click to place an electrical fitting.",
  plumbing: "Click to place sanitary ware or a water heater.",
  drainage: "Click to place a drainage fitting.",
  "service-route": "Click to start a route, click to add points. Enter or Esc finishes. Click an existing point to join it.",
  "service-node": "Click on a route run to add a node there. Drag a node to move it; select it and press Delete to remove it (the run joins up). Use Rise / drop on a node to change its height.",
  "service-rise": "Select a route point, then rise or drop it to a new height or level.",
  "service-connect": "Select a route point, then click a placed component to connect it. The point moves onto the component.",
  "service-type": "Select one or more routes, then pick a size or type in the inspector.",
  "service-slope": "Select drainage runs, then set the fall. Flow runs from the first point to the second.",
  furniture: "Move to see the outline, click to place. Space turns it a quarter turn. A piece that crosses a wall or another piece is marked. A rug may cover other furniture.",
  "scale-person": "Click to place a person, 1.8 m tall, for scale. It is not counted. Space turns the next one. Drag to move it.",
  "scale-car": "Click to place a car outline, about 4.7 m long, to check a garage or parking bay. It is not counted. Space turns it.",
  casework: "Click a wall to start the run, then the other end. A cupboard cannot sit off the wall. Wall units are dashed (off the floor). An island is a click to place.",
  rooms: "Click inside the walls. The area is already shown; this names the room. Set its use in the inspector. Where there are no walls, click each corner and press Enter.",
  "room-sep": "Click one end, then the other. Ends snap to wall corners and faces. Type a length, as with a wall. A separation line bounds a room where there is no wall.",
  region: "Pick the fill on the tab, then click each corner. Click the first corner again, double-click, or press Enter to close it. The fill is ink on the drawing, not a floor.",
  finishes: "Picture of this floor. Add a finish, then cover the whole floor or draw an area. Floor types stay on Floors.",
  "select-level-walls": "Select every wall on this wall's level, to set their base and top together.",
  "add-finish": "Add a finish, then choose where it goes. Nothing is added until then.",
  "finish-done": "Close this picture. The wall or floor stays selected.",
  dimensions: "Click two points, then click where the line goes. Pull it above or below for horizontal, to the side for vertical, or pick one on the tab. Drag the number to move it along or off the line. Double-click the number to add words or replace it.",
  text: "Click where the note goes and type. Set the style, size and bold on the tab as you type. Enter places it, Shift+Enter starts a new line, Esc cancels. Double-click a note to change its words.",
  move: "Click the point to move from, then where it should land. Joined walls stay joined. Esc, right-click or Exit cancels.",
  copy: "Click the point to copy from, then where the copy should land. Esc, right-click or Exit cancels.",
  "trim-corner": "Click each wall on the part you want to keep. Esc, right-click or Exit cancels.",
  "trim-single": "Click the wall that stays, then the wall to trim, on the part you want to keep. Esc, right-click or Exit cancels.",
  "trim-circle": "Move the circle over a corner. A line that crosses inside it loses its shorter part. A line that stops short stretches to a meeting inside the circle. Click applies it. [ and ] resize the circle. Esc, right-click or Exit stops.",
  split: "Click, then choose a room, floor, roof, wall, beam or line. A room, floor or roof is halved. A wall, beam or line splits where you release. Esc cancels.",
  cut: "Click, then choose a wall, beam or line. It is cut at its midpoint. Esc cancels.",
  join: "Click, then choose two walls, beams or lines that meet end to end. Esc cancels.",
  merge: "Click, then choose two or more rooms, floors or roofs of one kind. Click Merge again or press Enter. Esc cancels.",
  rotate: "Select something first, then rotate.",
  "exit-modify": "Stop and go back to selecting (Esc).",
  attach: "Click a wall or beam on this storey or the one below to sit the selection on top of it. Esc, right-click or Exit to cancel.",
  detach: "Stop following what the selection sits on, leaving it at the elevation it already has.",
  "add-foundation": "Choose a foundation type in the inspector, then Add puts it under every selected wall, the same as + Foundation on a wall elevation.",
  "view-3d": "Open a massing view of the current plan.",
  "view-camera": "Click where you stand, then click what you look at.",
  section: "Click the two ends of the cut, then click the side you want to look toward.",
  elevation: "Pick a compass side to extrude an orthographic elevation from the plan.",
  callout: "Click two opposite corners to box a detail crop of the plan.",
  revision: "Click two opposite corners. The cloud stays on the plan, where you can select it. Link it to a revision from the Sheets panel.",
  lines: "Click one end, then the other, or type a length. On the tab: a line, a rectangle or an arc, Chain to keep going from the last end, arrowheads, and the style. Tick Export to CAD to send it to the DXF and IFC as well.",
  compile: "Build the bill of quantities from what you have drawn.",
  boq: "Bill of quantities: priced schedule of what you have drawn, one line per SKU.",
  bom: "Bill of materials: unpriced takeoff of what you have drawn, one line per SKU.",
  check: "Run Part C, Part O, Part M and the zoning checks. The panel groups the findings under each part.",
  gaps: "List facts the template still needs before compliance can run.",
  sheets: "Manage print sheets (A0–A4) and their title blocks.",
  "export-dxf": "Download a DXF. In Revit: open the template, then Insert → Link CAD (not File → Open).",
  "export-ifc": "Download an IFC. File → Open will ignore it unless you pick Open → IFC, then Save As a project.",
};

/**
 * How many steps ahead of the others a group gives up size when the window is
 * too narrow (see ribbon-fit.js). Positive = shrinks early (set up once per
 * job); negative = protected (drawn all day). Unlisted groups are 0.
 *
 * Build's groups all take the same step before any takes the next, so a
 * fraction only sets the order within a step: Interiors first, then Services,
 * Underlay, Structure, Levels, Floors & roofs and Rooms. Walls & openings is
 * a whole step behind them all.
 */
export const GROUP_PRIORITY = {
  Interiors: 0.7,
  Services: 0.6,
  Underlay: 0.5,
  Structure: 0.4,
  Levels: 0.3,
  "Floors & roofs": 0.2,
  Rooms: 0.1,
  "Walls & openings": -1,
  Sheet: 2,
  // The contextual tabs' Edit group is the one drawn all day: last to shrink.
  Edit: -1,
  // The Exit button that leads every green tab is the way out: never folded.
  Select: -1,
};

/**
 * The first group of every contextual tab, where Revit keeps its Modify
 * button: Exit, which stops the armed tool and clears the selection, the same
 * as Esc taken all the way. The tab headers only switch tabs. Added where the row is drawn, so the tabs themselves, and
 * what the tests read from them, stay as they were.
 */
const EXIT_GROUP = {
  label: "Select",
  items: [{ id: "exit-modify", label: "Exit", command: "exit-modify", anchor: true }],
};

/** First tab id: the permanent tab a first load opens on. */
export function firstTabId() {
  return RIBBON[0].id;
}

/** The id of the contextual tab while it is on the row. */
export const CONTEXT_TAB_ID = "context";

const EDIT_COMMON = ["move", "copy", "rotate", "mirror", "align", "delete"];

/**
 * Contextual tabs, by selection kind: a view over the RIBBON items above, not
 * a second copy of them. Only ids and placement live here; label, command,
 * glyph and hint all follow the id back to RIBBON, so a command is still
 * defined once.
 *
 * A room and a site boundary get no tab: Delete is on Modify and the rest is
 * in the inspector.
 */
export const CONTEXT_TABS = {
  wall: {
    label: "Walls",
    groups: [
      { label: "Edit", items: EDIT_COMMON },
      // Wall finishes is not a height. The trims also extend a wall that
      // stops short, so they sit together under that name.
      { label: "Wall", items: ["split-wall", "snap", "join", "select-similar", "select-level-walls"] },
      { label: "Trim and extend", items: ["trim-corner", "trim-single", "trim-circle"] },
      { label: "View", items: ["edit-face", "flip-face", "second-screen"] },
      { label: "Finishes", items: ["wall-finishes"] },
      { label: "Height", items: ["attach", "detach"] },
      { label: "Foundation", items: ["add-foundation"] },
      { label: "Arrange", items: ["group", "ungroup"] },
    ],
  },
  door: {
    label: "Doors",
    // A door stays in its wall, so Rotate flips the hinge and Mirror flips
    // the swing. Those two are the Door buttons; listing them again here
    // would show the same action twice.
    groups: [
      { label: "Edit", items: ["move", "copy", "align", "delete", "select-similar"] },
      { label: "Door", items: ["flip-hinge", "flip-swing"] },
    ],
  },
  window: {
    label: "Windows",
    groups: [{ label: "Edit", items: [...EDIT_COMMON, "select-similar"] }],
  },
  floor: {
    label: "Floors",
    groups: [
      { label: "Edit", items: EDIT_COMMON },
      { label: "Floor", items: ["edit-poly", "follow-walls", "finishes", "split", "merge"] },
    ],
  },
  roof: {
    label: "Roofs",
    groups: [
      { label: "Edit", items: EDIT_COMMON },
      { label: "Roof", items: ["roof-cut-here", "edit-poly", "split", "merge"] },
    ],
  },
  service: {
    label: "Services",
    groups: [
      { label: "Edit", items: ["move", "delete"] },
      { label: "Route", items: ["service-node", "service-rise", "service-connect", "service-type", "service-slope"] },
    ],
  },
};

/**
 * Modify | Sheet: open while the sheet is selected (Adjust) or Set scale /
 * Align sheets is running. Kept apart from CONTEXT_TABS because the sheet is
 * not in `store.selected`; ui.js opens it from the underlay mode instead.
 * Hide / Show and Model / Sheet are view toggles, so they are on the plan strip.
 */
export const SHEET_TAB = {
  label: "Sheet",
  groups: [
    { label: "This sheet", items: ["calibrate", "sheet-opacity", "sheet-floor", "sheet-use-as", "sheet-zoom", "sheet-untrace", "sheet-split", "underlay-off"] },
    { label: "Plan set", items: ["sheet-list", "align-floors", "reference", "sheet-move-all", "sheet-replace", "sheet-revision"] },
  ],
};

/** The Modify | Sheet tab, resolved against RIBBON like every other. */
export function sheetTab() {
  return { id: CONTEXT_TAB_ID, key: "sheet", label: SHEET_TAB.label, groups: resolveGroups(SHEET_TAB.groups) };
}

/** What a selection kind with no tab of its own can still take from the Edit group. */
const EDIT_OF_KIND = { room: ["delete"] };

function editIdsOf(kind) {
  const group = CONTEXT_TABS[kind]?.groups.find((g) => g.label === "Edit");
  return group ? group.items : (EDIT_OF_KIND[kind] || EDIT_COMMON);
}

/** Resolve a tab's item ids against RIBBON, dropping any that do not exist. */
function resolveGroups(groups) {
  return groups
    .map((group) => ({ ...group, items: group.items.map((id) => ITEM_INDEX.get(id)).filter(Boolean) }))
    .filter((group) => group.items.length);
}

/**
 * The contextual tab for a selection, or null when its kinds have none.
 * `kinds` is a set of CONTEXT_TABS keys, plus "room" and "other". A room and
 * a site boundary get no tab. Anything else with no tab of its own (a beam,
 * a column, furniture, a stair) gets Modify | Selection, holding the shared
 * Edit actions. A mixed selection gets Multi-Select: the intersection of the
 * kinds' Edit groups, in the first kind's order.
 */
export function selectionTab(kinds) {
  const list = [...kinds];
  if (!list.length) return null;
  if (list.length === 1) {
    if (list[0] === "room") return null;
    const def = CONTEXT_TABS[list[0]];
    if (def) return { id: CONTEXT_TAB_ID, key: list[0], label: def.label, groups: resolveGroups(def.groups) };
    const groups = resolveGroups([{ label: "Edit", items: editIdsOf(list[0]) }]);
    return groups.length ? { id: CONTEXT_TAB_ID, key: "selection", label: "Selection", groups } : null;
  }
  const shared = editIdsOf(list[0]).filter((id) => list.every((kind) => editIdsOf(kind).includes(id)));
  const groups = resolveGroups([{ label: "Edit", items: shared }]);
  return groups.length ? { id: CONTEXT_TAB_ID, key: "multi", label: "Multi-Select", groups } : null;
}

/**
 * Existing and Proposed on the open tab: a selection of one or many, and
 * the tab shown while placing. The inspector only names the current status.
 */
export function tabWithStatus(tab) {
  if (!tab) return tab;
  if (tab.groups.some((group) => group.label === "Status")) return tab;
  const items = ["mark-existing", "mark-proposed"].map((id) => ITEM_INDEX.get(id)).filter(Boolean);
  if (!items.length) return tab;
  return { ...tab, groups: [...tab.groups, { label: "Status", items }] };
}

/**
 * A RIBBON item that arms a drawing tool on Build, i.e. places something.
 * Cut roof edits a roof that is already there, so it keeps Modify | Roofs
 * instead of opening Place Cut roof. Wall finishes and floor finishes open
 * a picture of something already drawn, so they are not placing either.
 * Room separator and Route do draw, but they are commands rather than
 * catalog tools, so they are named here.
 */
const NOT_PLACING = new Set(["roof-cut"]);
const ALSO_PLACING = new Set(["room-sep", "service-route"]);
/** Document > Annotate: each places ink on the drawing, so each opens Place Text, Place Line, ... */
const ANNOTATING = new Set(["text", "dimensions", "lines", "region", "revision"]);

export function isPlacingItem(item) {
  if (!item || NOT_PLACING.has(item.id)) return false;
  if (item.tabId === "document") return ANNOTATING.has(item.id);
  if (item.tabId !== "build") return false;
  return Boolean(item.tool) || ALSO_PLACING.has(item.id);
}

/** A placing tab whose subject is drawing ink, not existing or proposed work. */
export function isAnnotatingTab(tab) {
  return Boolean(tab?.key?.startsWith("place:") && ["text", "dimensions", "revision"].includes(tab.key.slice(6)));
}

/** "Walls" becomes "Wall", "Doors" "Door". Caption words that are not plural stay. */
function singular(label) {
  return /[^s]s$/i.test(label) ? label.slice(0, -1) : label;
}

/** Captions that do not singularise into the thing you place. */
const PLACE_NAMES = {
  stairs: "Stair",
};

function placeName(item) {
  return PLACE_NAMES[item.id] || singular(item.label);
}

/**
 * The tab shown while a draw tool is armed: Place Wall, Place Door, and so
 * on. Derived from the item that armed it, never written out by hand. It
 * shows the placing tools from the group that item came from, so the wrong
 * type is one click away. Commands that open an editor (finishes) or edit
 * something already there (Cut roof) stay off this tab.
 */
export function placingTab(itemId) {
  const item = ITEM_INDEX.get(itemId);
  if (!isPlacingItem(item)) return null;
  const group = RIBBON.find((t) => t.id === item.tabId)?.groups.find((g) => g.label === item.group);
  const items = (group?.items || [item])
    .map((it) => ITEM_INDEX.get(it.id))
    .filter((it) => isPlacingItem(it));
  return {
    id: CONTEXT_TAB_ID,
    key: `place:${item.id}`,
    label: `Place ${placeName(item)}`,
    groups: [{ label: item.group, short: group?.short, large: group?.large, items: items.length ? items : [item] }],
  };
}

/**
 * The picture of a wall face. Trim, split and height stay on Modify | Walls
 * until this closes. Add a finish, + Foundation, Flip face, Align to
 * drawing, Fit whole wall, Show on plan, Second screen and the guideline
 * field are the real face-header controls, moved onto this row by
 * `mountFaceRibbon()` in ui.js (see FACE_RIBBON_GROUPS there) rather than
 * declared here as items, so only one copy of each exists. Only Done, which
 * has no header twin, is a plain ribbon item — labelled "Close" so it does
 * not sit next to the mounted "Finish" group under the same caption.
 */
const WALL_FINISH_TAB = {
  groups: [
    { label: "Close", items: ["finish-done"] },
  ],
};

/** The picture of a floor. The floor's own edit commands stay on Modify | Floors until this closes. */
const FLOOR_FINISH_TAB = {
  groups: [
    { label: "Close", items: ["finish-done"] },
  ],
};

function finishTab(key, label, groups, subject) {
  const name = String(subject || "").trim();
  return {
    id: CONTEXT_TAB_ID,
    key,
    label: name ? `${label} · ${name}` : label,
    groups: resolveGroups(groups),
  };
}

/** Modify | Wall finish, while the wall face is open. `subject` is the wall and which side. */
export function wallFinishTab(subject) {
  return finishTab("wall-finish", "Wall finish", WALL_FINISH_TAB.groups, subject);
}

/** Modify | Floor finish, while the floor picture is open. `subject` is the room or slab. */
export function floorFinishTab(subject) {
  return finishTab("floor-finish", "Floor finish", FLOOR_FINISH_TAB.groups, subject);
}

/** A permanent tab's groups: what only a contextual tab shows is left out. */
function permanentGroups(tab) {
  return tab.groups
    .map((group) => ({ ...group, items: group.items.filter((item) => !item.contextOnly) }))
    .filter((group) => group.items.length);
}

/**
 * Render the tab strip and the active tab's functions.
 * Renders every RIBBON tab/item as-is, including the grey roadmap items.
 * `state.contextTab` is the pine tab for the selection or the armed draw
 * tool (see `selectionTab` / `placingTab`), or null. It sits beside Modify,
 * and `state.activeTab === CONTEXT_TAB_ID` shows it.
 * `state.hasSelection()` greys out the `needsSelection` items.
 * `state.hasUnderlay()` shows the `needsUnderlay` items (the Edit sheet button).
 * A loaded plan set counts even when this floor is not drawing a sheet, so
 * the button is still there to open the list and show one.
 * `state.skuCount(categories)` decides whether a catalog-backed function has
 * anything behind it: a function pointing at an empty category is disabled and
 * says so, rather than opening a blank palette.
 */
export function renderRibbon(tabsEl, functionsEl, state) {
  const context = state.contextTab || null;
  const hasSelection = Boolean(state.hasSelection?.());

  tabsEl.innerHTML = "";
  tabsEl.setAttribute("role", "tablist");
  tabsEl.setAttribute("aria-label", "Ribbon tabs");
  const addTab = (id, label, className) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = className;
    btn.textContent = label;
    btn.dataset.tab = id;
    btn.setAttribute("role", "tab");
    btn.setAttribute("aria-selected", id === state.activeTab ? "true" : "false");
    btn.classList.toggle("active", id === state.activeTab);
    btn.addEventListener("click", () => state.onTab(id));
    tabsEl.appendChild(btn);
  };
  for (const tab of RIBBON) {
    addTab(tab.id, tab.label, "tab");
    if (tab.id === "modify" && context) {
      const sep = document.createElement("span");
      sep.className = "tab-context-sep";
      sep.setAttribute("aria-hidden", "true");
      tabsEl.appendChild(sep);
      addTab(CONTEXT_TAB_ID, `Modify | ${context.label}`, "tab tab-context");
    }
  }

  const shown = state.activeTab === CONTEXT_TAB_ID && context
    ? context
    : RIBBON.find((t) => t.id === state.activeTab) || RIBBON[0];
  functionsEl.innerHTML = "";
  functionsEl.classList.toggle("is-contextual", shown === context);
  if (!shown) return;
  const groups = shown === context ? [EXIT_GROUP, ...shown.groups] : permanentGroups(shown);

  for (const group of groups) {
    const wrap = document.createElement("div");
    wrap.className = "ribbon-group";
    const hasAnchors = group.items.some((it) => it.anchor);
    const large = group.large && group.items.length <= 2;
    wrap.dataset.prio = String(GROUP_PRIORITY[group.label] ?? 0);

    const items = document.createElement("div");
    items.className = "ribbon-group-items";
    let anchorsEl = null;
    let restEl = null;
    if (hasAnchors) {
      anchorsEl = document.createElement("div");
      anchorsEl.className = "ribbon-anchors";
      restEl = document.createElement("div");
      restEl.className = "ribbon-rest";
      items.append(anchorsEl, restEl);
    }
    // Commands listed on the group stay out of the row and open from More.
    const menuIds = new Set(group.menu || []);
    const menuEl = document.createElement("div");
    menuEl.className = "ribbon-menu";
    let menuCount = 0;
    let rowCount = 0;
    for (const item of group.items) {
      // Acts on a loaded sheet: with none, it is not on the row at all.
      if (item.needsUnderlay && !state.hasUnderlay?.()) continue;
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = item.anchor ? "ribbon-item anchor" : "ribbon-item";
      btn.dataset.function = item.id;

      const extra = state.commandState?.(item) || {};
      btn.textContent = extra.label || item.label;

      const empty = item.categories && state.skuCount(item.categories) === 0;
      if (item.todo) {
        btn.disabled = true;
        btn.title = `Not built yet. ${item.todo}`;
      } else if (empty) {
        btn.disabled = true;
        btn.title = `The template has no ${item.categories.join(" or ")} types.`;
      } else if (item.needsSelection && !hasSelection) {
        btn.disabled = true;
        btn.title = "Select something first.";
      } else if (extra.disabled) {
        btn.disabled = true;
        btn.title = extra.title || "Load a PDF or image first.";
      } else {
        btn.classList.toggle("active", extra.active || item.id === state.activeFunction);
        if (extra.title) btn.title = extra.title;
        else if (HINTS[item.id]) btn.title = HINTS[item.id];
        else if (item.categories) {
          btn.title = item.hint ? `${item.hint} (${state.skuCount(item.categories)} types)` : `${state.skuCount(item.categories)} types`;
        }
        btn.addEventListener("click", () => state.onFunction(item));
      }
      if (menuIds.has(item.id)) {
        menuEl.appendChild(btn);
        menuCount += 1;
      } else {
        (hasAnchors ? (item.anchor ? anchorsEl : restEl) : items).appendChild(btn);
        rowCount += 1;
      }
    }
    // How the group lays out (and how ribbon-fit.js shrinks it) follows from
    // what is on the row: a lead button with up to two others -> "mixed",
    // which can fold the lead into one column with them; a lead with more ->
    // "wide", which keeps the lead large; an opted-in one- or two-command
    // group -> "large"; everything else -> "stack".
    wrap.dataset.kind = hasAnchors ? (rowCount + (menuCount ? 1 : 0) <= 3 ? "mixed" : "wide") : large ? "large" : "stack";
    if (menuCount) {
      // The menu is a child of the More button's cell, so it opens under
      // that button rather than at the left edge of the group.
      const moreWrap = document.createElement("div");
      moreWrap.className = "ribbon-more";
      const more = document.createElement("button");
      more.type = "button";
      more.className = "ribbon-more-btn";
      more.textContent = "More";
      more.setAttribute("aria-haspopup", "menu");
      more.setAttribute("aria-expanded", "false");
      moreWrap.append(more, menuEl);
      (restEl || items).appendChild(moreWrap);
    }
    // Only the anchors left (nothing loaded): no empty second column.
    if (restEl && !restEl.children.length) restEl.remove();

    const label = document.createElement("span");
    label.className = "ribbon-group-label";
    label.textContent = group.label;
    // ribbon-fit.js swaps in the short caption once the group is icons only.
    if (group.short) {
      label.dataset.full = group.label;
      label.dataset.short = group.short;
    }

    wrap.append(items, label);
    functionsEl.appendChild(wrap);
  }
}
