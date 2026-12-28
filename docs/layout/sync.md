# Schematic synchronization and object locks

[Documentation](../README.md) · [Layout](README.md)

The linked schematic and board share one [Core history](../CORE.md). See [placement](placement.md) to move assigned footprints or [connected drag](drag.md) to carry their routes.

[Project integrity and schematic synchronization](#project-integrity-and-schematic-synchronization) · [Object locking](#object-locking)

## Project integrity and schematic synchronization

Every edit and accepted synchronization is a complete-project Core transaction.
Entering Layout/Assembly validates pending Source first; invalid drafts remain
editable and block entry/writes. Navigation alone creates no undo edit.

Automatic synchronization includes every sheet in the accepted native tree.
Contacts are sheet-local. Matching parent pins and child ports connect through
their containing sheet block. Global labels and global power symbols can join
across sheets, while local labels are scoped to their sheet. Linked footprints
retain the native instance path through each sheet block to the symbol UUID.
The path resolves with or without a leading root schematic UUID. Layout and Assembly resolve captions and navigation through
that association. A sheet block highlights the linked footprints across its
subtree. Deleting a sheet block removes those packages in the same edit and
retains existing copper under the schematic deletion rules. Connected sheet
ports can supply alternate names for one net.
Global names and names from higher sheets take precedence.

Subsheet extraction updates the native footprint instance paths for moved
symbols and retains accepted package placement, nets, tracks and fills. A
synchronized board retains its authority through sheet property edits.

Loaded boards stay authoritative until relevant schematic inputs change.
Opening, saving and board-only edits do not refetch packages or normalize nets. Ordinary Value, simulation and custom captions retain PCB
network names, fills and packages while updating linked captions.
Participation-only edits retain PCB bytes. Isolated elements marked `on_board no`
and their annotations do not change the physical source. Connectivity shared with
board-included pins, power-symbol rail names, references, assignments, geometry
and embedded libraries of board-included symbols remain synchronization inputs.
Repeated preparation of one Core-owned project can reuse its physical
comparison against the loaded board. The key includes the complete project
because linked packages affect the comparison. Failed connectivity walks
and missing package lookups remain retryable.
The connectivity walk checks up to 2,000 symbols, 10,000 wires, 30,000 anchors
and five million indexed anchor/wire candidates across the project. The spatial index filters candidates before
the exact geometric contact check.

Relevant edits automatically synchronize even while Layout is hidden; there is
no Update PCB action. The host resolves catalog footprints with at most three
concurrent requests, then Core validates the prepared complete project.
Unsupported geometry/ambiguous connectivity fails atomically; Source, revisions
and close gates reject stale work. Save/export wait for required synchronization.
Cached success applies only to internally owned immutable inputs; missing results
and mutable inputs retry/revalidate.

Layout and Assembly show pending or failed package synchronization. Entering
either view retries a failed preparation. Pending Source and close gates block
retry. Online package preparation adds its native footprint library and any
portable model references to the originating edit. [Libraries](../components/search.md)
owns resource delivery and offline local package reuse.

A nonblank assigned Footprint makes an instance physical. Unassigned instances
create no package or missing-package warning. Clearing assignment or deleting a
part removes its linked package and retains copper in the same undo edit.
Layout placement updates the assignment; deleting a linked package clears it.
This classification never changes simulation participation.

Synchronization retains package UUID, placement, rotation and side; replacement
retains matching pad UUIDs. Source aliases keep embedded geometry until explicit
reassignment. New packages appear beside the board. Physical pin numbers, units,
labels and power pins determine nets; incidental crossings remain separate.
Net islands containing only power symbols or `on_board no` symbols do not create
PCB nets. Their connections into board-included pins still determine physical
nets. Pad nets are read-only. Conflicts/no-connect errors require schematic fixes.
Unambiguous net merges/renames carry copper; splits retain previous copper nets
with a review notice. Replacement never moves track endpoints.

## Object locking

Properties exposes one Locked control at the right of the object identity/title row for footprints, individual pads, tracks,
vias, graphics, text, dimensions, copper zones, rule areas and mixed selections.
`lib/pcb/lock.ts` prepares the same atomic change for GUI Properties and
`layout.lock`. Canonical `locked:true` is serialized using the native KiCad lock
flag; unlocked objects omit it. Native parsing and retained-source merging keep
unchanged lock spelling while accepting explicit lock/unlock edits.
Locked items gates all supported categories, including point and marquee picks.
Locking the current selection retains its Properties and selection for immediate
unlocking. Explicit filter changes still clear ineligible selections.
All supported locked objects use brightness-aware purple canvas paint; footprint
locks also colour their visible artwork, captions, pads and embedded zones.
Selected locked geometry changes contrast within purple. Original layer paint,
drill voids, widths and fill opacity remain intact for image exports.
Locked footprint pads inherit their owner's editing barrier; pad-local locks
protect edits within the footprint without preventing its owner's movement.
Core board replacement and object commands reject locked geometry/property
changes and removal; Source remains explicit native editing. Lock-only changes
retain saved copper fills, identifiers and whole-project undo.
`tests/pcb/object-lock.test.ts` and `tests/core/gui-agent-parity.test.ts` cover native
reopening, selection, rejected edits, fills and GUI/Agent lock parity.
