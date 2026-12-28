# Machining and panel labels

[Documentation](../README.md) · [Assembly](README.md)

Start from a [workplane](cad.md#workplanes-and-drawing-tools). See [machining inputs](API.md#machining-inputs) for parameter shapes and [solid operations](solids.md) for subsequent edits.

[Machining a part](#machining-a-part) · [Panel labels](#panel-labels)

## Machining a part

Use **Create sketch → Profile → Extrude and cut** to build a single part
with rectangular, circular or hexagonal stock. Set the plane, origin
coordinates and offset. All centers use this drawing frame. Cutter rotations
are local. Rotating the stock moves the finished part about the stock center.

1. Choose **Start** to draw the base. Place the center with a click, drag to size
   the profile or enter dimensions. Fillets and chamfers on an XY rectangle
   treat all four corners. On XZ and YZ rectangles choose the lower pair
   or all four. The drawing shows compatible cuts on the chosen plane.
   Dashed outlines are references.
2. **Finish** restores the 3D view. Choose **Extrude**. Enter depth and center on the
   normal axis. Section guides show the extrusion limits while the prepared
   preview loads. An invalid depth or taper suppresses the 3D preview.
   **Sketch** keeps a valid planar section available for drawing and
   measurement and retains the invalid extrusion fields for correction.
   **Set** keeps the stock or cut in the local draft.
   **+ Cut** keeps the feature and starts another cut, reusing
   the last cutter dimensions when the remaining capacity allows.
3. Use **Cut** for a new subtraction or select an existing profile
   in Properties or by its outline. Drag a selected outline to translate it.
   A round-ended slot groups one centered box and its two circular ends in
   XY. An open slot combines a YZ round root with an upward rectangular
   opening. A countersink pairs a through bore with a concentric overlapping
   XY taper. These controls edit matching consecutive cutters together.
   They do not create a separate history or native feature type.
4. Review the name and footprint in **General**, the feature list in
   **Geometry** and the material in **Appearance**. **Create** prepares
   the complete part as one undo edit. Use **Geometry → Parameters**
   on the saved solid for individual primitives and oblique cutters.

For an existing supported body, **General → Cut** goes straight
to a new profile. **Apply** updates that body in one transaction.
**Sketch** on a machined body opens the stock and recognized cuts.
Choose an outline or a profile row. **Finish** leads to the depth
preview and **Update** commits the part through `modelCad.machine`.
Use **+ Cut** to keep several edits in a local batch before
**Apply**. A rectangular or circular Sketch extrusion can serve
as stock. Resizing and
cutting it preserve its native extrusion profile. Changing the stock type
or adding a cylinder taper explicitly changes its representation.

In the local XY plane, **Angle** turns a rectangular or round-ended cut
about its center. Positive angles turn from +X toward +Y. Use −360° to
360°. For a rectangle, the sketch supports sharp corners and treatments
on its four upright edges. The slot length includes both round ends.
The dimension labels and snap points follow the angle. Set the angle to
zero before switching the rectangle to a side plane.

Use **Pattern** in a cut sketch on XY, XZ or YZ. **Instances** includes
the original. Step and pivot labels follow the two axes of the sketch.

- **Linear** adds both signed steps for each copy.
  At least one step must be nonzero.
- **Circular** spaces the cuts over a full turn around the pivot. Place
  the pivot away from the original center. Rotatable XY rectangles and
  round-ended slots turn with the pattern. Other profiles keep their
  orientation. Drag any instance to change the radius and starting angle
  while the pivot stays fixed.
- **Single** removes the draft copies. **Finish** and **Extrude** preview
  all instances together. After **Apply** or **Update**, each copy is an
  independent cut. Undo restores the whole previous solid in one step.

The 31-cutter limit includes existing cuts. A round-ended slot uses three
cutters per instance and a countersink uses two. Cutters are grouped into
balanced unions, then subtracted in
blocks of 1, 2, 4, 8 and 16. The same geometry limits apply. Overlapping
cutters can form slots and countersinks. A cutter outside the stock may
remove no material. Inspect the result. See the [EMC Flyback dimensions](../examples/emc-flyback.md#rebuild-in-assembly).

For a selected compatible solid, **Geometry → Parameters** edits the
individual primitives directly in the Geometry tab. The drawing frame is
centered on the stock. The initial row matches the selected feature or the
first cutter of a grouped feature. **Cancel** discards this local draft.
The name, footprint, finished rotation and appearance stay in their own tabs.
Sketching a profile temporarily returns to the canvas tool sheet.
The stored body can contain a chain of differences with centered, unrotated
targets and unrotated union groups of individual cutters. Cutter rotations
and the overall pose are preserved. Other Boolean operations and arbitrary
sketch profiles retain their regular Properties controls.

Assembly's toolbar has no STEP export button. Host `enclosure.exportStep` exports current independent CAD
solids from the active Assembly view through a native picker. Applied Source is required;
a saved destination is not. It uses fixed validated OpenCASCADE operations,
retains rotated analytical profiles/holes/selected-edge treatments/Boolean results and
keeps independent overlapping bodies separate unless explicitly combined.
It accepts no renderer path. STEP carries geometry only. See
[design exchange](../projects/export.md#design-exchange) for OpenSCAD export.
Arbitrary mesh imports, executable geometry programs, SCAD import/execution and
whole-assembly simulation are unsupported. The Layout Thermal solver models the
PCB geometry independently of CAD bodies.

## Panel labels

Select a cover in Assembly and open **Properties → Appearance → Panel labels**.
Choose **+** and enter a terminal name such as `J1 VIN+`. Choose **Pick label
position** and click the selected solid's top face to place the centre to
0.01 mm. Other surfaces and drags leave the pick active. **Esc** cancels
the pick and retains the draft. You can also adjust **X**, **Y**, **Height**
and **Rotation**. Use **Label** to select an existing entry or
the adjacent remove button to delete it. Each name is independent of the
PCB netlist. Renaming a connector requires updating its print separately.

The centre of the local +Z face is (0, 0). X increases to the right and Y
downward before placing or rotating the solid. Printing follows the body.
Boxes, rectangular extrusions and cuts with the same centred rectangular
stock support labels. The editor uses [bounded fields](API.md#model-cad-capabilities)
and the bundled KiCad stroke glyphs. Unsupported characters and blank names
are rejected. A label's padded bounds must fit the face, clear other labels
and avoid the bounds of top cuts and treated edges. These bounds can exclude
space near curved edges. They do not check adjacent parts or cable access.
Remove labels before consuming a marked tool or combining its support with
another solid in a union or intersection.

Assembly draws the contrasting print on the selected face without changing
pick targets or CAD geometry. [Native storage](../projects/assembly.md#model-cad-parameters)
retains the text and pose. STEP carries the solids only.
