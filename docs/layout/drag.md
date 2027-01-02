# Connected drag

[Documentation](../README.md) · [Layout](README.md)

The checks below apply when moving linked geometry. See [manual placement](placement.md) for other moves and [routing](routing.md) to add a path.

[Connected footprint drag](#connected-footprint-drag) · [Connected track drag](#connected-track-drag)

## Connected footprint drag

In the default left-button mode, pressing on the footprint body, a pad,
silkscreen or courtyard and moving more than four screen pixels starts **Move**.
Like M and the canvas-menu **Move** action, it translates the selected objects
independently and leaves unselected tracks fixed. A stationary ambiguous click
still opens Choose layout object. Selection-only mode does not move on press.

Press D with footprints selected or choose **Drag** in the canvas menu to carry
attached native track ends by their pad offsets on the connected copper layers.
A track with both ends on moved pads translates
with them. The original track keeps its ID, layer, width and net, and new elbows
receive fresh IDs. Unselected footprints, vias, locked tracks and remote
endpoints stay fixed. Existing routed contacts must remain connected.

The GUI accepts the requested pose at the current snap setting, including
overlaps, keepouts, cutouts and positions outside the board outline. Single-ended
leads use direct 45-degree reconnects, with `/` switching the elbow posture.
Existing routed connections are preserved and new same-net contacts are allowed.
The canvas shows the translated footprint, replacement tracks and moving
ratsnest endpoints over the committed board. Release, click or Enter commits the
current pose in one undo edit. GUI drag and **Move** (M or the canvas menu)
retain saved contours in preview and on commit whenever the selection contains
a footprint, except when [teardrops](zones.md#editing-generated-copper) require
a checked update. In that case the preview worker calculates the changed
connections and Core rechecks them on commit. Agent commands select the same behavior with
`footprintPlacement: "free"` on `layout.drag`, `layout.move` or `layout.pose`.
Use **Fill all zones** or the zone's **Refill** action to recalculate
the copper. The normal cancellation, lock, Source and revision gates apply.

Moving whole footprints on an owned board retains the unchanged track, via,
graphic and zone arrays. Selecting one unlocked package gives its artwork,
pads and nearby same-net tracks independent SVG paint within their normal
layers. The track filter uses endpoints within the projected package bounds
plus half the track width. It skips locked tracks and keeps dense groups
over 256 candidates on WebGPU. This filter affects paint only. The drag
engine determines actual attached leads, including any outside this set.

Pure translations reuse the package's drawing elements in an SVG viewport
that isolates changing geometry from the board's layout. D and M prepare
the viewport at pickup. Pointer Move still requires the movement threshold.
Committed node references hide just the original package passes, drills,
captions, body targets, attached leads and their mask openings. Returning
to the origin restores the original lead geometry within the viewport.
The GPU retains stationary layers between poses. On placement or Undo, the
editor can reuse the previous pad and artwork passes when the remaining
ordered layers, owned package records and pads are identical. Selection,
visibility and color inputs still apply. During the gesture it parks
the zoom surfaces for captions, drills and outlines. Their SVG elements keep
the same individual visibility through wheel and pan updates. Hiding a package
invalidates the fill pass only if it owns a displayed zone. Move updates the translated
body targets and airwires. Its airwire calculation uses a private immutable
pose with stale fills excluded. The candidate for placement keeps the saved
contours. A turn, flip, local zone or board edge uses the full
Move drawing. Each body target retains its camera padding while its keyed
local bounds stay identical. Only a board without footprint-local zones may
reuse displayed copper meshes by the exact owned board-zone array. While a
placement is pending, the canvas retains the submitted pose and Esc can cancel
it. The dirty indicator follows the accepted edit.

After 80 ms without a pose change, an active, visible editor may start
[preparing that exact position](../CORE.md#immutable-data-and-bounded-caches).
This applies to connected package drag and plain package translation on
owned boards with at most 8,000,000 characters of project Source. A moving
camera, pending commit, blocked pose or project file operation prevents
speculative work. A click at different coordinates computes the requested
pose again. Preparation cannot change the drawing, dirty state or history.

The GUI and `layout.drag` share attachment and geometry preparation through
`createPCBInteractiveDrag`. Preparation is bounded to 256 footprints, 256
attached tracks, 15,000 copper objects, 120,000 anchor vertices and two million
geometry work units. The checked `layout.drag` command validates pads, drills
and 45-degree Walk Around reconnects against copper, artwork, board edges,
cutouts and keepouts. It rejects new same-net joins and refreshes saved pours on
commit. Footprints with copper artwork, board edges or rule areas use
`layout.move` for translation. Omit `obstacleMode` or supply `walk-around`
for checked footprint drag. `constrain:true` enables the [bounded placement search](#constrained-placement).

The [Layout kernel](../architecture/repository.md#rust-and-webassembly)
matches both endpoints of unlocked candidate tracks to selected pads in
net and board order. Batches retain the complete copper layer mask, plated
drill test, finite trace width, short-circuit order and work charges.
Connectivity and checked routing use the same Rust squared segment distance
for copper contacts and clearance. The TypeScript calculation remains available
before the module loads. Both paths preserve endpoint order and work charges.
TypeScript owns selection, replacement IDs, clearance rules, routing and the
final connectivity decision.

Checked preparation keeps a private router session. The first
preparation of each clearance key stores the stationary obstacle tree, board
outline and successful stationary segment results. Later poses rebuild obstacles
only for the moved footprints and replacement tracks, and recheck clearance only
for pairs that involve those records. A moved-copper partition starts from the
stationary groups and unions only the moved pads and replacement tracks. Both
results match a full rebuild of the same pose. Walk Around runs for each
placement probe that needs a detour. Stationary segment results occupy at most
32,768 slots per session. A hit requires both exact endpoints in the same
order and the same stationary geometry identity. The hash selects a slot only.
Reuse charges the original geometry work, including any early exit at the first
endpoint. The session ends with the preparation.

## Connected track drag

D starts selected/hovered track drag; pointer track-only selection uses the same
connected 45-degree engine after its threshold. Layout exposes no separate
left-button, track-drag behavior, obstacle-mode or drag-clearance controls. It
retains the shared left-button preference configured in Schematic; drag
clearance is fixed at 0.25 mm. Mixed selections fail. M is independent move; G is
free-angle corner editing. D/G resolves visible eligible tracks through footprint
overlays. Connected pickup projects onto the exact native track before movement;
subsequent destinations use the selected grid, with Ctrl/Cmd bypass. An off-grid
pickup must not offset the requested line from the current cursor.

Interactive D/mouse drag assembles an unbranched, same-net/layer/width H/V/45
chain up to its fixed terminals, branch contacts or locked copper. A single
leader slides normal to its original line, reconfiguring adjacent leads when
old bends contract. Multiple selected spans in the same chain share one leader
nearest the pickup; its cursor point remains a vertex when reconnecting a terminal.
Other supported groups retain bounded rigid translation. Interior branches and
width contacts use the existing selected-span planner. Pads/vias, locked tracks
and remote chain endpoints stay fixed; hidden copper supplies contacts and
obstacles, while other-layer SMD pads are unrelated.

Current-cursor paths first retain the neighbouring line directions. Checked
H/V/45 departure alternatives handle contracted leads. Local hull walks preserve
the requested spine before and after an obstruction instead of moving a long
straight run away from it. Hull intersections may cross an existing elbow; both
walk directions are checked against the complete board. Search is bounded to
64 candidates and 32 wraps per path. Clear original portions remain in place;
colliding or exhausted paths cannot authorize a preview. Original track UUIDs,
array order, widths and metadata survive. When a bend disappears, a surviving
straight span may be split to retain its original UUIDs without zero-length
copper; additional spans append fresh IDs.

Shove may reroute unlocked neighbouring tracks while preserving terminals and
contacts. When fixed copper blocks it, the same chain is replanned against the
complete stationary board. Both paths share final clearance and copper-partition
checks, rejecting lost contacts or new joins to unrelated same-net islands.
Retained leads must touch annular copper even when ending at drill centres.
Gesture caches reuse only unchanged stationary geometry and retain exact checks
for moved/added copper. Track drag opens no floating card or Selection settings.
The retained stationary partition indexes X intervals for nets with more than
64 bodies in their existing contact order; smaller nets retain the ordered scan.
Queries skip disjoint ranges while preserving the same inclusive
epsilon comparisons, exact contact candidates, visit order and geometry-work
charges. A changed stationary body set rebuilds this private broad phase; it
cannot certify connectivity or authorize an edit.

GUI and Agent `layout.drag` share `createPCBInteractiveDrag` for connected
chain reshaping, local avoidance, picked corners, posture and full-board
checks. Connected track mode defaults to Shove. Walk Around replans against stationary
copper. The command accepts the exact pickup and a corner endpoint tolerance
(default 0.5 mm); corner mode requires one track and pickup. Exact placement is
the default. Explicit `constrain:true` uses the canvas boundary planner with an
optional revalidated `previousDelta`, and returns requested/applied displacements,
constraint status/reason and changed IDs. No blocked or stale preview can commit.
Routing checks include hidden copper, holes, artwork, closed edges/cutouts and
keepouts; selected nets also check each other. A failed reconnect blocks the edit.

### Constrained placement

Pointer motion publishes the first pose in a frame immediately and any later
pose in that frame on the next animation frame. Arrows update immediately.
Release and click revalidate the pointer's exact pose, including a pose not yet
published, and commit that result once. Enter commits the published preview.
A blocked request cannot commit an older valid preview.
`/` changes reconnect posture;
click/Enter commits once. Re-selecting the current copper layer preserves the
gesture while setting its display priority. Escape, tool/layer/filter changes, replacement or
deactivation cancels without writes. If current-cursor replanning cannot produce
a valid route, interactive D/G and mouse track drags stop at a validated
**Stopped at obstacle** boundary for collisions, collapse/reversal and lost
contacts. Revalidate the last displayed valid displacement, then test
up to eight poses toward the current cursor; without a valid prior displacement,
start from the original pose. Never rebound past that valid displacement just
because a far cursor exhausts the probes. Rerouting may be nonmonotone, so this
bounded search does not promise a globally nearest legal point. Release/click/
Enter commits the exact displayed, revalidated boundary once. Engine, posture,
project or gesture replacement cannot reuse old displacement history. Setup,
range and budget failures remain blocked; `layout.drag` rejects an invalid
exact requested pose unless the caller explicitly requests a constrained result.

Pours are neither obstacles nor fixed contacts; accepted edits refresh already-filled
enabled zones in the same transaction. Bounds: 256 selected tracks, 15,000 copper objects, 512 reconnect sites,
120,000 anchor vertices and two million work units. Shove additionally limits
256 displaced tracks/512 fixed sites and eight directional attempts per span.
Interactive chain assembly retains at most 512 spans; each planner uses its own
two-million-unit work bound.
