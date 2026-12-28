# Routing and track corners

[Documentation](../README.md) · [Layout](README.md)

See [connected drag](drag.md) to move existing routes, [zone fills](zones.md) to refresh poured copper and [DRC](../rules/drc.md) to check the board.

[Bounded Walk Around routing](#bounded-walk-around-routing) · [Free-angle track corners](#free-angle-track-corners)

## Bounded Walk Around routing

Source copper supplies a route's net; Appearance and layer keys select the active
copper layer. Routes start from assigned pads/tracks/vias or a selected net.
Walk Around checks H/V/45 detours against foreign/netless copper, supported
artwork/dimension strokes, holes, keepouts and closed edges/cutouts, including
hidden geometry. Same-net contact respects SMD layers/through-hole anchors.
Standalone copper text/dimension captions are omitted from new-track checks;
via/drag checks retain conservative lettering envelopes. Saved pours do not
obstruct routes; accepted copper changes refresh already-filled enabled zones.
Manual routing uses Walk Around with H/V/45 segments and a fixed 0.25 mm clearance
plus half track width. Colliding drafts cannot commit. New-track Shove is
unsupported; interactive connected track drag uses Shove independently.
Absent outlines permit early routing,
broken outlines fail.

For a closed outline the router takes a private numeric snapshot of the
outer rings and cutouts. The Rust WebAssembly kernel checks endpoint
containment and edge clearance. For a swept region it also checks for cutouts
entirely inside the motion. It skips distant groups of 16 edges while charging
the same visits in the same order. Only the router's own counters batch these
charges. Caller callbacks can stop on any visit, including on a cache hit.
A different snapshot replaces the current one in that realm. TypeScript owns
the routing decision, work limit and cancellation, and runs the same geometry
checks directly when the kernel is unavailable.

Routers capture obstacle support planes during construction. Private detour
hulls are clipped from that numeric snapshot only when search needs them;
direct checks retain their exact geometry and work bounds. Successful hints
stay local to that router, and failed preparation remains retryable.

Click locks waypoints; Backspace removes one; `/` changes bend posture. Connecting
same-net copper or Finish commits all legs once. Blocked heads cannot commit.
Enter uses the current live head and retains a blocked draft. X starts from
hovered visible assigned copper at its exact anchor/net/layer, even beneath
artwork; empty/Shift-bypassed targets only select Route. Repeating X retains a
route. Net/different Priority changes cancel without partial writes.

Every manual route starts with the configured track width, including starts from
existing tracks. Editing width revalidates the current route without rewriting
existing copper. Track width and via sizes survive completion and cancellation.

Anchor preparation is independent of SVG stacking/selection filters. Magnetic
attraction is eight screen pixels, prioritizing compatible net/layer targets;
foreign/netless/wrong-layer targets error. Shift disables object attraction;
Ctrl/Cmd disables grid snapping. Exact off-grid anchors survive. Preview, click,
Enter and double-click share checks; unchanged resolved heads retain previews.

Obstacle searches use up to 32 nearby records, expanding to 56 plus up to 64
checked intersections from 128 local corners. Exact collision checks remain
authoritative; complex passages may need shorter waypoints. Bounds are 15,000
copper objects, 120,000 pad vertices, 512 nearby anchors and two million work
units. Drafts allow 15,000 points and 64 layer transitions.

V previews a through via at the head; V again cancels that via.
PageUp/PageDown or +/− selects destination. Click/Enter locks it and continues
on that layer; finishing commits all tracks/vias once. Backspace can undo the
transition; Escape cancels all. Existing legs/vias revalidate current
width/clearance. Locked vias retain their size; changed sizes affect future ones.
Through vias check full diameter/clearance across every copper layer and
via-specific keepouts; track-only keepouts do not block them. Standalone vias
share checks. With a closed board outline, standalone and route-transition via circles hide outside the board material, including cutouts; placement remains blocked there. Inside-board collisions retain their blocked preview. Manual routes leave existing tracks fixed. Canvas placement and `layout.route` share final leg and transition validation and publish the accepted copper in one edit.

## Free-angle track corners

G picks the nearest selected/hovered track. Within six screen pixels of an
endpoint it moves the shared same-net/layer joint, including hidden incident
tracks; an interior pickup splits a new bend. Remote/fixed contacts remain
anchored through direct checked reconnects. Arms may use arbitrary angles,
without Walk Around/Shove. Coincidence tolerance is 0.000001 mm, retaining exact
native coordinates on zero displacement.

Connected-drag clearance, preview/commit/cancellation and bounds apply, including
256 incident tracks/512 sites. Widths/UUID/order survive and fresh arms append.
No-op stays clean; collapsed/blocked arms use the same interactive boundary
preview and exact commit checks. `/` posture belongs only to D.
