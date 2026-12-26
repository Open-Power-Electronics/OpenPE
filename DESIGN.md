# OpenPE design contract

This contract defines the visual system, layout, gestures, focus and visible state for OpenPE. Keep it aligned with implementation and replace obsolete rules.

| Contract                                                            | Owns                                              |
| ------------------------------------------------------------------- | ------------------------------------------------- |
| [AGENTS.md](AGENTS.md)                                              | Engineering boundaries and verification           |
| [Architecture](docs/ARCHITECTURE.md)                                | Module ownership and execution                    |
| [Format](docs/FORMAT.md), [Core](docs/CORE.md)                      | Native preservation, Source and edit transactions |
| [Layout](docs/LAYOUT.md)                                            | PCB geometry, routing, CAD and model support      |
| [Simulation](docs/SIMULATION.md), [Layout Thermal](docs/THERMAL.md) | Supported physics, execution and results          |

Read the shared foundation and shell first, then the affected editor section. Dimensions below are defaults; user typography can increase control height without scaling the interface.

## Product, language and scope

The descriptor/native title is **OpenPE · Electrical Engineering Studio**. UI copy, accessible names/descriptions, dialogs and errors are English; Agent responses may follow the user's language. Preserve standard electrical symbols, references and units.

Keep Agent conversation left and editor right. Schematic, Layout, Assembly and Source share the current project. Git opens in a separate window. Up to 12 projects can remain open, each with a root schematic, optional child sheets and an optional linked PCB. Manufacturing export and Layout/Assembly use the linked board.

Use quiet neutral surfaces, compact controls and the original Signal E identity. Keep editing space visually dominant and reserve saturated green for recognisable actions, active states and electrical marks. Manual editing, documented ERC/DRC, bounded Model CAD and supported simulation follow the limits in the owning contracts above. Datasheets are read-only reviewed references.

Show actual state: CLI detection differs from authentication/runtime support; pending reviews differ from completed edits; dirty/recovery/save states differ. Never fabricate onboarding conversations or verification.

## Shared visual foundation

### Colour tokens

Signal green **`#77CE51`** and outline green **`#47933C`** are the master
Signal E colours for the website and standalone assets.
[OpenPE website](https://open-power-electronics.github.io/)

Use the role tokens in `app/globals.css` for UI paint. `lib/openpe-palette.ts`
mirrors these swatches for Settings, schematic palettes and Assembly paint.

The website uses outline green for Download, large green type, icons and focus
on light backgrounds. The plugin demo action uses signal green with a
`#101B13` foreground and an outline-green hover fill. The website uses
`#2E742A` for small green text on light surfaces. In the app, accent tints
derive from the active accent and surface in both themes.

| Role                                   | Tokens                                     | OpenPE light                    | OpenPE dark                     |
| -------------------------------------- | ------------------------------------------ | ------------------------------- | ------------------------------- |
| App shell, surface, drawing            | `--shell`, `--surface`, `--canvas`         | `#FFFFFF`                       | `#181818`, `#202020`, `#202020` |
| Panel, neutral fill                    | `--panel`, `--tint`                        | `#FAFAFA`, `#EDEDED`            | `#1B1B1B`, `#353535`            |
| Body, heading                          | `--text`, `--text-strong`                  | `#494949`, `#202020`            | `#D6D6D6`, `#F0F0F0`            |
| Secondary, soft                        | `--muted`, `--soft`                        | `#5C5C5C`, `#848484`            | `#B5B5B5`, `#A0A0A0`            |
| Hairline, soft division, strong border | `--line`, `--line-soft`, `--border-strong` | `#DBDBDB`, `#EDEDED`, `#BDBDBD` | `#464646`, `#343434`, `#646464` |
| Neutral primary background, text       | `--accent-strong`, `--on-accent`           | `#202020`, `#FAFAFA`            | `#E8E8E8`, `#202020`            |
| Profile Accent color                   | `--profile-accent`                         | `#47933C`                       | `#47933C`                       |
| Accent tints                           | `--profile-accent-surface`, `--profile-accent-soft` | 8% or 12% accent on surface | 8% or 12% accent on surface |
| Text and icons on accent fills         | `--profile-accent-foreground`              | `#000000`                      | `#000000`                       |
| Error marker, text                     | `--error`, `--error-ink`                   | `#F04142`, `#B52A2A`            | `#F04142`, `#FF9696`            |

Use the active profile's exact Accent color for tabs, enabled switches and
selection checks, progress indicators including Schematic Agent actions,
completion icons, pins, the Draw component and Edit project action, the Review
shield, Home headline emphasis and the Send fill. Mode previews use the saved
palette for the mode they depict. Pair active and successful states with
their labels, icons or control states. Use surface tints for selected rows and
decorative accents. Text and icons on solid accent fills use black or white for
contrast. Send hover adds an inset outline. Routine fields, duplicate actions,
disabled controls and toolbar hover use neutral colours. Stop and SPICE Run use
the neutral primary style. For interface colours, target at least 4.5:1 for
small text and 3:1 for large text, meaningful control outlines and graphics.

### Drawing and data colours

| Role                            | Tokens or source                                                 | Light drawing                                 | Dark drawing                    |
| ------------------------------- | ---------------------------------------------------------------- | --------------------------------------------- | ------------------------------- |
| Connections                     | `--wire`                                                         | `#47933C`                                     | `#47933C`                       |
| Net labels                      | `--schematic-net-label`, `--schematic-global-label`              | `#47933C`                                     | `#47933C`                       |
| Physical and virtual parts      | `--symbol-physical`, `--symbol-virtual`                          | `#202020`, `#B45309`                          | `#F0F0F0`, `#FBBF77`            |
| Reference, value, notes         | `--schematic-reference`, `--schematic-value`, `--schematic-note` | `#1D4ED8`, `#7E22CE`, `#576579`               | `#93B4FF`, `#D0A3FF`, `#ADB9CC` |
| Marquee edge and fill           | `--selection-edge`, `--selection-shadow`, `--selection-area`     | `#66B3FF` with 80% edge and 12% fill variants | Same swatches                   |
| First waveform series           | `--waveform-1`                                                   | `#47933C`                                     | `#77CE51`                       |
| CAD sketch selection            | Active profile Accent color                                      | `#47933C`                                     | `#47933C`                       |
| CAD ground plane Y axis         | Assembly palette                                                 | `#2E742A`                                     | `#77CE51`                       |

Wires, junctions and net labels use the active profile's exact Accent color in
both themes.
Home schematic thumbnails use the same paint as the schematic canvas. Scale
wire strokes with the drawing in Recent and Examples. Keep symbol strokes at
a fixed screen width for legibility.
Tint sheet frames from their outlines. Use the Accent color for generic
footprint preview pads and the selected CAD sketch outline and corners.
References, values, warnings, Git comparison states, axes, waveform series
and Source syntax each have dedicated colours. PCB layer colours, material
finishes, imported artwork and solver scales follow their editor or data
contract.

Dashed pointer guides use a 0.8 px stroke with 2 px dashes and 1.5 px gaps
at every canvas zoom. This includes marquees in both directions, schematic wire
drafts and field guides, Layout region and placement guides, and component
arc construction guides.

### Typography, spacing and shapes

Use local sans Segoe UI/Helvetica Neue/Arial/Microsoft YaHei and technical Cascadia Code/Consolas/monospace. No runtime web fonts. Shared tokens live in `app/globals.css`, layout in `app/workspace.css`. The spacing tokens map the scale below to 4 px steps. Use them for panel insets, row gaps and gutters so adjacent surfaces align. Feature-local geometry may retain its own dimensions.

| Element                   | Default                              |
| ------------------------- | ------------------------------------ |
| Controls/body/input       | 14 / 15 / 15 px                      |
| Secondary/metadata        | 13 px / at least 12 px               |
| Conversation heading/body | 15 px / 14 px, 1.6 line height       |
| Home wordmark/title       | 24 px / 28–36 px                     |
| Onboarding                | 22 px (20 short windows), weight 600 |
| Icons/rules               | 16–18 px / 1 px                      |
| Shared UI radius          | 10 px (`--radius`)                   |
| Standard control minimum  | 30 px height                         |
| Spacing scale             | 4, 8, 12, 16, 24, 32, 48 px          |

Controls, cards, menus, dialogs, editor surfaces and composers share the 10 px `--radius` token from `app/globals.css`. Inset fills derive their corners from that radius and their border/padding. Connected tab/field edges remain square; circular controls, switches, annotation pins, miniature previews and thin indicators retain their semantic shapes.

Visible scrollbars use the shared styling in `app/globals.css`. Vertical bars are 5 px wide and horizontal bars are 5 px high. The transparent track shows the underlying surface. The thumb has a 4 px radius and uses the active theme's `--tint` at rest and `--border-strong` on hover. Drawing toolbars use this style and show the bar only when their controls overflow horizontally.

Match a field dropdown to its originating field when that width fits the options without excessive blank space. Otherwise size the popup independently, wider or narrower, to fit the longest option label plus the normal insets and any needed indicators or scrollbar. Center the selected value and placeholder in the trigger’s text area, with separate space for any icons. Keep the trigger and popup anchor stable. Field-matched popups follow field resizing; very narrow menus use smaller horizontal insets and mark selection with the row fill. Within the menu and viewport bounds, show complete single-line labels. Truncate only when those bounds prevent a full fit, and expose the full label on hover. Descriptions may wrap.

Application action menus, icon-only action menus, submenus, project/session and canvas context menus use a 140 px minimum width and grow to fit complete labels. Specialized action menus retain their documented minimum or preferred widths. Content-sized menus fit their labels up to `22rem` or the available boundary. When the limit is reached, long labels use an ellipsis and retain full hover text. Descriptions may wrap within the menu. Menus remain within those bounds and scroll vertically when needed.

Context menus group related actions and show a 1 px horizontal separator
between nonempty groups. Arrow-key navigation skips separators. A tool menu
with one group and a PCB candidate list need no internal separator. Candidate
lists keep the picker order.

Colour fields use a single dropdown. The swatch and chevron open the same palette. Keep the six-digit HEX input directly editable between them. Accept an optional leading # and display uppercase digits. Show twelve named presets in two rows of six with a contrasting check on the current colour. Arrow keys move between swatches and Enter or Space selects one and closes the palette. Keep the saturation and brightness plane, hue slider and reset action in this same dropdown. The hue marker has a white ring around the selected hue and stays independent of the profile accent. Escape closes the palette and returns focus to its trigger. Do not open a second picker.

Shared Select menus support recursive submenus. Hover/click or Right opens the next level; Left/Escape returns one level before closing the root menu. Submenus continue in their opening direction when space permits and remain inside the viewport. Disabled rows and composing keys, including key code 229, cannot activate selections. The trigger may show the selected breadcrumb while menu rows retain concise category names.

Icon-only buttons center their contents on both axes within the hover surface. Shared icon/tool/Send/zoom buttons clear browser default padding so compact and shrinking controls retain that alignment.

Keep readable text in compact windows; grow/wrap controls and footers instead of CSS zoom/transform scaling. Use sentence case, normal letter spacing, hairlines and shared theme-aware panel and floating shadows. Centered dialogs use a hairline border. Neutral hover fills stay subtler than selected fills. Editable fields share `field-surface`/`field-border`, 10 px corners and a 30 px minimum height. Engineering quantities use the shared QuantityInput: a numeric input and a separate dimension-specific unit dropdown inside one outline. Separate the number and unit with a soft divider. Center numeric values and their placeholders within the input area, including inputs without units. Center the unit in a selector without a chevron. Standard unit triggers have a 36 px minimum width at the standard text size and 8 px inline padding. Three-column Properties use a 28 px minimum and 4 px inline padding. Both grow with the type scale and selected label. Size the unit menu independently to fit the longest compatible label, row insets, selection indicator and scrollbar within the usual viewport bounds. Keep unit labels on one line. Use QuantityInput for waveform axes, SPICE settings and parameters, Layout Thermal, schematic coordinates, PCB properties/routing/rules and Model CAD dimensions/poses. Unit selection is retained presentation only: convert the displayed number without changing the underlying physical value, native bytes, undo or run settings. Moving focus between the numeric input and unit button keeps the current draft. Leaving the combined control applies its normal blur validation once composition has ended. Keep invalid/empty drafts retryable, preserve exact untouched numbers, and honour existing apply/blur/Source/revision/IME gates. Unit menus use shared Select keyboard navigation and typeahead, and list only compatible units; dimensionless counts/ratios and free text remain ordinary inputs. Properties engineering quantities display exactly two decimal places, including trailing zeros. Editing retains the complete entered precision, and invalid drafts remain visible for correction. Formatting, focus/blur and unit changes preserve untouched canonical values and create no native edit or undo entry. Reference, Value and free-form fields keep literal text; integer counts retain integer display. Engineering values use local technical typography and tabular numbers; read-only metadata wraps within softly divided groups.

### Copy, keyboard and focus

Icon-only and symbolic controls have accessible names and short native hover labels naming the action, without colons, separator glyphs, current values or diagnostics. Put details in accessible descriptions or the relevant visible UI. Visible-text controls do not repeat their text in tooltips; drawing geometry, metadata, text and Markdown have none. Project folders and conversation rings in the rail use a right-side name popup with an 80 ms hover intent, eased fade/slide/scale entry and animated exit on hover or keyboard focus. Folder popups show the project name, and a longer rest opens the [conversation list](#conversation-list). Conversation popups show only the conversation name, even with multiple projects open. Keep the popup within the vertical viewport. Use the strong text color for the active conversation ring and retain the Accent color for pinned rings. Adjacent entries share a smoothly resized/repositioned surface with a short leave grace period; deactivation or opening a menu removes it immediately, and reduced motion disables transitions; suppress their native titles. Other controls use native hover labels without floating name popups. Keep visible names, values, ambiguous actions and consequences. Never show shortcut hints in controls, tooltips, accessible names or notifications.

Omit persistent small print, repeated headings/welcomes and generic helper/status captions. Secondary diagnostics belong to the relevant accessible description; plugin catalog warnings belong to Refresh plugins. Preserve visible actionable errors, authentication uncertainty, unsaved/destructive consequences and actual loading/empty states.

Show a single dismissible operation error at the bottom right, above the drawing
status bar. Lead with the cause and immediate action. Aim for two lines and let
the message wrap naturally. Very long diagnostics scroll inside the focusable
alert. Start each new message at the top. Closing the alert keeps the draft,
selection and validation state intact.

Keyboard focus uses the hover fill on navigation, toolbar, picker and dialog controls. Focus adds no decorative outline/halo/border recolouring/shadow. Preserve keyboard navigation, carets, selection and modal focus containment/return. Inputs/buttons retain normal shortcuts; dialogs/menus block background edits/file actions. Dialog menus remain in its top layer and Escape closes options first.

List, Layout nets, Plugins, Source and the library chooser share a search field. Show a 30 px Clear target only when there is text. Clear returns focus to the field without scrolling and leaves net highlighting alone. List, nets and Plugins filter as the text changes. In the chooser, emphasize Search while the text differs from the submitted query. Clearing the draft preserves the current results and preview until the next search. For KiCad symbol searches, show [common part numbers](docs/LIBRARIES.md#catalog-service-and-chooser) in a scrollable dropdown aligned to both edges of the field without moving results. Open below the field in the top layer so a resized chooser cannot clip the menu. Flip above only when the viewport lacks space below. Fit six complete options, or four in short windows. Hide decorative icons before truncating a model name. Keep input focus and the typed text while Up and Down highlight an option. Click or Enter submits that choice. Without a highlight, Enter searches the typed text. Escape closes an open menu before the chooser. Hide suggestions during composition.

IME composition, including key code 229, cannot commit/discard input, save, place or cancel tools. Streaming follows only its conversation container and preserves editor focus/menus/gestures. Menus dismiss on outside interaction, viewport resize or trigger-ancestor scrolling, not neighbouring-panel scrolling.

## Brand: Signal E

`public/brand/openpe-mark.svg` is the sole transparent 64 × 64 geometry master.
The master has a charcoal `#292929` E, a `#77CE51` signal and a fine
`#47933C` outline. Preserve the mark's geometry,
transparent background and simple continuous signal. Scale uniformly with
clear space. Use 16 px as the minimum and about 30 px in headers.

The header, Home, Plugins, About and loading indicators share the Logo component.
The E uses `--text-strong` in light mode and the master charcoal (`#292929`) in
dark mode. Its outline and waveform use the exact Accent color
(`--profile-accent`). The component uses the generated
`openpe-loading-body.svg`, `openpe-mark-mono.svg` and `openpe-signal.svg` as
CSS masks. Forced colours use the system text and highlight colours.
Website Team map dots use the shared signal green.

The desktop window uses the generated `public/brand/openpe-window.ico` in a
source checkout and the exported copy in a packaged build. Both use the same
mark as the window header and Home.

Generate assets through `node scripts/brand-assets.mjs`. The standalone marks, native icons and document assets keep the master colours. Mono is charcoal throughout. The README lockups follow the website hero's desktop proportions with a 59 px mark, a 10 px gap and a bold Inter wordmark sized to 72% of the mark. The light lockup uses the website ink (`#1f2622`). The dark lockup uses `#f0f0f0` for contrast on a dark background. The [wordmark outlines](assets/openpe-wordmark.svg) make the document assets independent of installed fonts. The README uses `<picture>` and `prefers-color-scheme` to select the lockup. Both variants use a 236 × 73 SVG and a 944 × 292 PNG. PNG/ICO retain alpha and native icons use the tighter crop. Inspect native-size light/dark previews. [AGENTS.md](AGENTS.md) owns asset and graphical-check requirements.

Workspace startup and editor-mode, comparison, dialog and model/PDF preview loading center the complete 80 × 80 px Signal E mark over the Home circuit texture on the shared theme surface. The current step starts 12 px below the mark and uses semibold `--font-heading` with `--text-strong`. Show available details such as the file, project name or live count 4 px below the step in `--font-small` with `--muted`. Long text ellipsizes within the available width and remains available on hover and to assistive technology. Keep the desktop caption and left navigation visible. Center startup and recovery status inside the Home content area while the workspace is still initializing. For user-initiated opens, cover only the active file area and make only the covered content inert. Preserve the conversation width or collapsed state and the editor mode bar. Keep the header, navigation and application menus interactive. Browser views follow the same layout without the desktop caption. An explicit editor-mode switch shows Source validation or the editor being prepared with the project name below, keeping the mode controls and the rest of the shell visible. The current editor stays mounted and protected until the switch resolves. Assembly's initial scene preparation uses the same loader inside the drawing stage until its ready or error state resolves.

When a view stays usable during background work, show the 16–20 px Signal E scan beside its status in the existing footer, panel or list. Show verified counts or percentages as text on the same row when a total is known. Buttons and toolbar controls retain their action icons and busy states. Keep action, error and retry feedback in the affected view.

In the component PDF viewer, the circuit texture fills the pending preview
surface behind the shared loading indicator while a page is loading.

The E body and outline stay still. A narrow, bright scan head draws the middle waveform from left to right over a trace mixed from 36% Accent color and the theme surface. The drawn portion stays solid in the Accent color with a sharp edge. Each 1.4-second cycle briefly holds the completed trace, then snaps back to the left for the next sweep. Reduced motion shows the static themed mark with the complete waveform. Keep an accessible status for the pending operation. Preserve actionable failures and retries, and actual component-import and render progress after a scene becomes usable. Loading presentation adds no artificial wait or document change.

## Application shell

### Dimensions

| Area                        | Dimensions                                   |
| --------------------------- | -------------------------------------------- |
| Minimum/review windows      | 1100 × 740 / 1480 × 920 and 1120 × 760 px    |
| Desktop caption/app header  | 30 / 52 px                                   |
| Rail                        | 44 px; 36 px targets; 20 px icons; 2 px gaps |
| Conversation list           | 264 px popup / 224 px pinned column          |
| Conversation/editor headers | 44 px, growing together with typography      |
| Editor inset/toolbar/status | 12 px / shared 35 px minimum for both rows   |
| Toolbar controls            | 30 px square; 17 px icons; 10 px corners     |

### Caption, rail and File menu

The 30 px charcoal desktop caption contains Back, Forward and the File/Edit/View/Help menus. In the editor, Toggle sidebar sits at the left of the caption immediately before Back. Windows and Linux use a hidden title bar with native overlay controls. macOS uses `hiddenInset` traffic lights at (12, 8); caption content starts 78 px from the left, that strip is not a drag region, and clicks there pass through to the buttons. Menu labels stay light over a subtle dark hover/open surface in every theme. Omit long title/logo there but retain native identity and close protection. Browser/non-overlay surfaces omit the caption. Back/Forward covers Home, active Schematic/Source and files opened from an answer, with pending-Source validation. Blank caption space is draggable; controls are not. Command shortcuts accept Control or Command through `lib/command-modifier.ts`. The macOS application menu provides Hide and Quit. Command+Q uses the Quit role, which closes the window through the same unsaved-work review as the close control. Closing the last window quits on macOS as well: the single window owns the service, grants and history, and there is no windowless session to reopen.

The 32 px Signal E mark aligns with the rail and opens Home by pointer or keyboard. Its accessible name is Open Home. In the editor, the project name follows the mark's column after a 4 px gap. Use semibold type at the shared heading size (16 px by default) and truncate long names to one line with an ellipsis. On Home and Plugins, the mark sits above the rail. With the compact header, the Home panel leaves a 12 px gap below the caption or the top of the browser viewport, matching its right and bottom margins. Plugins starts immediately below the caption or at the top in a browser. The browser File menu sits below the mark. When a file is selected, expand the header across the window with the project name and a Close project button. Save/Save as/Export/Close remain available in File. The mode switch and Close project sit at the far right after the optional File menu. Both use compact borderless 30 px controls with a 6 px gap, a transparent resting surface and centered 16 px icons. The mode switch shows a pencil and ruler labelled Draw component in the project editor and a canvas frame with an editing pencil labelled Edit project in component drawing. Close project uses a standalone X in the error colour. Center the 9–10 px cross in the 16 px icon box so it stays visually lighter than the mode switch. Hover or keyboard focus reveals the matching label to the left through the shared 180 ms width and 140 ms fade transitions. Close retains its right inset as either label expands. Reduced motion reveals labels immediately. Hover, focus and pressed fills follow the icon colour. Keep accessible names without duplicate native tooltips and retain the protected project-close flow.

File groups New project and Open project, the desktop-only [Import Altium Designer…](docs/FORMAT.md#altium-designer-import) command, the available Recent, Examples, Reference circuits and Local projects submenus, then Save, Save as, Export and Revert project to last save. Source adds a group for Discard changes and Refresh project files. Close project appears last in its own group. The submenus use Home's Recent history and example catalog order. Opening preserves other projects' drafts and activates an already-open example. Caption and fallback File share the same menu definition and current actions.

Edit groups Undo and Redo, Cut/Copy/Paste/Delete, then Select all and Find. A schematic selection adds Duplicate, Move, Rotate, Mirror horizontally and Mirror vertically. Settings appears last. Keep shortcut metadata available to assistive technology and disable actions that the current target cannot use. Edit operates on the last focused workspace field or drawing. Text fields and Source keep their own editing and undo history. Schematic Cut uses the existing selection removal and project clipboard. It publishes the clipboard only after the removal commits. Layout and Assembly use their available drawing commands. Control or Command with Z, X, C, V, A and F invoke the corresponding commands. Ctrl+Y and Ctrl/Cmd+Shift+Z redo design edits. Delete acts on the current editing target and Ctrl/Cmd+, opens Settings. Composition blocks Edit shortcuts and menu activation.

View groups Home and Plugins, the editor views and the left and right panel controls. Help opens About OpenPE. Caption menus share typography, muted icons and chevrons with distinct highlighted and selected fills. Selection menus reserve space for the selection check. Hover, click or Right opens children. Left or Escape returns one level before Escape closes the root menu.

The Home, editor and Plugins rails start with a house icon labelled Home, followed by New project, Open project, Plugins and scrollable project entries. Highlight Home on the Home screen. The Home button and header mark share the same navigation and preserve the project and its drafts. In the editor without a desktop caption, place Toggle sidebar at the top of the rail with 4 px before Home. Leave 4 px between project groups. The project divider has 8 px of space on each side. Update available appears above Agent and Settings when present.

Keep the rail 44 px wide and its 36 px buttons centred while scrolling. Use 20 px folder icons without lettering. Show an open folder for the active project and closed folders for all others. Switching projects through a folder or conversation closes the previous folder and opens the new one together over 200 ms. Keep the tab fixed as the front edge moves. Switching conversations within one project leaves the folder still. Reduced motion switches immediately. For folders with visible conversations, use a 36 × 28 px folder button and 36 × 24 px conversation buttons directly below it. Centre the first ring 26 px below the folder centre. Connect them along the same vertical axis with a 1 px line that leaves a gap around each ring and stops at the last conversation in each project.

Project context menus start with New session and Show conversations, followed by Pin/Unpin. Pinned projects and their conversations sort before other projects, retaining opening order within each group; unpinning restores opening order. A pinned folder uses the same Accent color as a pinned conversation ring. Its entire rounded project group, including all subordinate conversation rings, has one continuous accent tint that strengthens on active, hover and focus states. Project pinning persists in workspace recovery without changing the active project, conversations, native files or dirty state. Rail controls retain full accessible names and descriptions. Action icons use native hover labels; project folders and conversation rings use the shared animated name popup. The neutral name surface floats 10 px to the right of the icon/ring, vertically centred, with a subtle slide/scale and fade. It remains separate from the rail control. Reduced motion disables its transitions. Omit redundant Workbench/Components/Quick guide links.

A folder group follows the file actions in the project context menu. **Choose project folder…** opens the system folder dialog for the [project folder](#project-folder). Until the project is saved, disable it with the note Save this project first. Once a folder is chosen, the group adds **Show project folder**, which opens it in the system file browser, and **Stop using project folder**, which gives it up. Neither changes the folder on disk. If the folder cannot be found or opened, say so in the operation error.

The Agent popup anchors 8 px right, bottom-aligned/clamped, with a 264 px width, 8 px padding, 10 px outer/row corners and 2 px gaps. Readable rows scroll within the viewport. The Settings rail button opens Settings directly without an intermediate menu.

On desktop, an eligible newer release adds a softly tinted green download button immediately above the Agent icon on Home, Plugins and in the editor. Activating the button starts the download and opens a shared compact progress dialog. Closing the dialog dismisses progress while the download continues, and the rail button reopens it. A verified download closes the dialog before the standard unsaved-work review and restarts OpenPE after approval. Cancelling that review leaves the rail action available to restart with the downloaded package. Download failures show an inline error and allow retry.

### Editor modes

The mode row places project actions at the right. The actions use 30 px targets with 4 px gaps. List, Git and Rules appear in that order, followed by Toggle right sidebar in views with a right dock. Rules opens the active project's rule configuration. The error/warning summary in the editor footer opens the current check report. Draw component and Close project sit one row above in the application header. The application header and project rail identify the project, and the project rail shows unsaved changes. File and the project context menu offer Close project. The four Schematic/Layout/Assembly/Source modes occupy a left-aligned row immediately above the drawing tools. Schematic uses one connected RC circuit pictogram with a resistor, capacitor and ground, shared with Git's schematic comparison. Assembly uses an isometric component above a board, shared with Git's assembly comparison and Assembly checks. Both use the same neutral outline weight as Layout's CircuitBoard and Source's Code2 icons.

Leaving Source validates pending native drafts through the shared apply path. Invalid drafts remain visible and block navigation.

- All tabs share the Schematic/Layout/Assembly/Source visual language, including Properties, Layout/Assembly Visualization, component drawing and library previews. Horizontal tabs use 8 px top corners and outward base curves spanning 18 px on each side and 10 px vertically. Project and component drawing mode strips share the tint in light mode and mix the editor surface with black in dark mode. Their selected tabs match the content below with semibold icons and text in the profile accent. Properties and Visualization tabs retain their surrounding content background. Library-preview and Settings strips retain the standard panel background. Their selected tabs use a subdued neutral fill mixed from 45% surface and 55% tint, with matching base curves and semibold accent text. Inactive tabs are transparent. Hover and focus use a subtler neutral fill and accent text with a 180 ms colour transition. Horizontal strips keep one continuous divider under selected tabs and adjacent actions. Reduced motion makes transitions immediate. Settings categories retain their vertical layout with the same treatment rotated toward the content pane.
- Horizontal tab targets have 44 px minimum widths, 6 px gaps and 12 px horizontal padding; text tabs may shrink or wrap within their panel. Properties, Visualization, drawing and preview targets use a compact 30 px minimum height with 4 px vertical padding and 2 px strip-top padding. Drawing and assignment-preview strips have a 34 px minimum height. Settings categories retain 38 px targets with 8 px vertical padding and 4 px row gaps. Editor-mode targets retain their 36 px minimum height. Strips reserve 18 px on each side for the base curves. Conversation and editor headers share a 44 px minimum height and grow together with interface typography. The mode row includes the top border in that height, with 4 px top, 18 px leading and 8 px trailing insets. View tabs stretch to the bottom divider without negative margins or an outward bottom shadow; their fills and base curves stay clipped within the mode frame. Project actions retain a 4 px bottom inset. View and project-action icons are 17 px and align at the vertical center of the row. Show all four project view icons and semibold labels together. Tighten horizontal padding as space decreases. When the strip is too narrow for the labels and project actions, hide all four names together and show the name on hover. Keep tab positions stable across selection and focus in both sizes. Use the accent and joined surface to identify the active view. Properties tabs retain the compact reveal treatment.
- Properties tabs align left with their fields, without a leading strip inset or a base curve extending past the first tab. Every Layout selection exposes General, including vias, board-only footprints, board outlines and mixed selections. Empty selections retain the ordinary empty state. Locked objects keep tabs and actions accessible while their property fields remain disabled.
- Visualization tabs use content-based widths and keep complete labels on one line. Larger typography or narrower available space scrolls the strip horizontally while retaining complete labels. The strip clips vertical overflow from tab bases and its divider without creating a vertical scrollbar.

### Conversation and right docks

Toggle sidebar stays in place and retains keyboard focus when hiding or showing the mounted conversation, composer and divider. Sidebar toggles share one rounded outline, mirrored to match the side of the panel, including the PDF reader. A full-height divider marks an open panel. When closed, the divider shortens and moves toward the outer edge. Keep the button transparent at rest with a circular surface on hover and keyboard focus. Respect reduced motion and ignore repeated activation keys and input composition. The rail keeps its width when the conversation is hidden and the editor starts at its right edge. Use 6 px hollow rings with a 1 px stroke for inactive conversations. Mark the current conversation with a 4 px filled dot and a 1 px outline offset by 1 px. Conversation rings switch directly across projects. Selecting a conversation reveals its panel. Each project and its rings share a softly tinted rounded group with a hover/active fade and ring-entry animation, disabled for reduced motion. Project and conversation menus share spacing, separators and hover surfaces; Close project and Delete conversation use red text/icons with an error-tinted hover. Conversation context menus provide Rename, Pin/Unpin, Archive and Delete conversation; pinned rings sort first and use a green outline. Archive hides the conversation without removing its messages/draft; the project context menu restores archived conversations. Running conversations must be stopped before Archive/Delete. Removing the active or last visible conversation selects another or creates an empty one. Custom conversation names and pin/archive flags persist in workspace recovery; conversation management never changes native design or undo. Home and Plugins omit the sidebar toggle.

The conversation transcript and composer use a 4 px right inset beside the 8 px divider, giving a combined 12 px visible gap to the editor. The conversation defaults to 30% of the width available to it and the editor, after any pinned [conversation list](#conversation-list). The transparent divider supports pointer and keyboard resizing and retains the chosen proportion as the window changes, subject to 328 px conversation and 560 px editor minimums. The horizontal resize cursor appears over the gap and during a drag. Escape cancels the current drag. Double-click restores the default proportion.

Schematic, Layout and Assembly split into two bordered regions with an 8 px Properties gutter. Their top edges sit flush against the tab strip and share its single divider. The mode row owns the rounded top frame and its side edges. Each drawing region and dock owns its own side and lower borders. The enclosing editor has no additional border, background or shadow across these regions. Exposed lower corners use the shared 10 px radius. Collapsed dock headers omit their lower rule, sharing the next header's top rule or the dock's bottom border; the first Properties header shares the mode divider when it sits at the top. The left region contains editing tools, drawing and its status row. The right dock uses the shared panel shadow. It contains the retained Properties, Visualization and Selection sections and the active editor plugin panel when one is open. Grid stays at the right edge of the drawing status row. Full-height right docks exist in Schematic/Layout/Assembly. Toggle right sidebar is the rightmost project action in the mode row and controls the visibility of the entire dock. Its pressed state uses a quiet hover surface. Omit it in Source/Home/Plugins and views without a dock. Hiding retains per-project selection, drafts and preferred widths. Pending Source permits visibility controls. Dock resizing preserves drawing positions in screen pixels. Window resizing keeps the Schematic and Layout drawing centers and pixels/mm.

| Dock/panel              | Default/minimum width |
| ----------------------- | --------------------- |
| Schematic Properties    | 300/280 px            |
| Layout Appearance       | 300/280 px            |
| Assembly Properties     | 300/280 px            |
| List window             | Shared dialog/340 px  |
| Visualization/Selection | Current sidebar width |

All three drawing docks default to 300 px and resize up to 480 px, retaining at least 160 px drawing space. The full-height Properties gutter is the resize hit area, with a quiet 2 × 32 px grip centered horizontally and vertically. The grip strengthens on hover, focus or drag and uses the shared 24 px horizontal resize cursor. The dock keeps the same gutter grip and preferred width with or without a plugin panel. Headers/footers stay fixed. Arrow keys resize by 16 px, Home/double-click resets and Escape cancels a drag. Schematic and Layout share a preferred width per project so the drawing edge stays fixed when switching between them. Assembly retains its own preferred width. Hiding a dock preserves its width setting.

### Conversation list

Resting the pointer on a project folder for 400 ms replaces its name popup with
that project's conversations. The header shows the project name and a pin
button. Each unarchived conversation has a row with its full name, in the order
of the rail rings and with the same current and pinned marks. New session sits
at the bottom. The list opens without taking focus. It closes 250 ms after the
pointer leaves the folder and the list, or switches after the same delay when
the pointer moves to another folder. Passing over the rail shows only name
popups. Clicking a folder keeps its usual result and dismisses the list until
the pointer moves on a folder again.

Choosing a row matches clicking its ring and closes the list. Right-click opens
the conversation menu of that ring, with the list still in view. Rename closes
the list before its dialog opens. New session matches the project menu.

The popup sits 10 px right of the folder with the project name on the same line,
and grows out of the name popup it replaces. It stays inside the window and
below the caption. Long lists scroll between the header and New session and
open at the current conversation. Long names end in an ellipsis and show in
full on hover.

**Show conversations** in the project menu opens the list with focus on the
current conversation, or focuses the pinned column when it already shows that
project. Up, Down, Home and End move through the pin button, the rows and New
session. Enter and Space activate. Context Menu and Shift+F10 open the
conversation menu. Escape and Tab close the popup and return focus to the
folder. Choosing a row there moves focus to its ring. A popup opened from the
menu ignores pointer movement and closes on an outside click. Archiving or
deleting the focused row moves focus to its neighbour. Escape closes an open
popup before it can stop a reply. Menus and dialogs above the list close first.
Composition, including key code 229, cannot move focus, activate a row or close
the list.

The pin button turns the list into a column between the rail and the
conversation, on the rail's surface. The column shows the current project and
follows project switches. Its header lines up with the conversation header. The
choice covers the whole window and survives a restart. While the column is
visible, the current project's folder shows only its name, and other folders
still open their popups. The conversation and editor keep their minimum widths,
so the column needs a window of at least 1176 px. In a narrower window the list
works as a popup until there is room again. The column stays when the
conversation is hidden. Hiding the conversation in a narrower window does not
bring it back.

Home and Plugins offer the same popup, including on Home, where folders have no
rings. The column appears only in the editor. Without an open project there is
no list. Reduced motion opens the popup without a transition. Hidden project
editors never respond. Agent observations leave out the names in the list.

### Independent windows and status

List, Git and Rules share window sizing, headers, footers and resize behaviour. Each window repeats its project-action icon in the header. Rules uses the clipboard check icon and groups Reset to default and Done at the right of the shared footer. [Dialogs and native actions](#dialogs-and-native-actions)

List uses the shared centered dialog dimensions with a scrolling body below its fixed header.

EditorStatusBar uses shared surface/top rule, 4 px vertical/10 px horizontal padding: the compact Error/Warning rule summary left, live drawing coordinates centered across the drawing footer in medium-weight interface text with tabular numbers, view controls and actual draft/recovery state right. In narrow drawing footers, coordinates stay between Rule and Grid on the same row. Long coordinate text truncates with an ellipsis. If the controls exceed the footer width, the row scrolls horizontally and brings the focused control fully into view. Assembly loading/export progress temporarily occupies the center while active. Schematic, Layout and Assembly use the same 26 px minimum-height, 10 px corner treatment for Rule and Grid, with a quiet neutral fill and a hairline border. The center shows plain coordinates with an extra 8 px between the two axis readings. Rule and Grid strengthen their borders and fill on hover, focus and while expanded. A hairline separates the semibold Error and Warning counts. A complete current zero-error result uses the exact Accent color for its check icon and zero count. Positive errors use red. The warning triangle is amber for positive counts and gray for zero or unknown counts. Unknown error counts use a neutral circle. It opens Rule through pointer or keyboard. Automatic count refresh and report freshness follow [Design rules](docs/DESIGN-RULES.md#running-and-locating). Assembly reports plane-aware cursor coordinates during sketch drawing. All three editors keep their status row inside the left drawing region. The right dock extends beside that row to the region bottom; hiding the dock expands the drawing and footer together. Draft status and preview errors precede Grid. The last control has a 4 px right inset matching the vertical inset. Assembly keeps Grid available in every tool with a default of 0.5 mm. It controls the ground grid in ordinary 3D and the workplane grid during sketch drawing. The Grid trigger pairs a 14 px grid icon with the current spacing or Off in medium-weight tabular text. Clicking the control or using the shared Select keyboard controls opens a content-sized menu with compact tabular labels and the current value selected. The menu sits 8 px above the status bar and 8 px in from the drawing region’s right edge, at the same height as the Rule popup. It scrolls vertically when space is limited. All three editors share this treatment. Omit completed Draft saved and Connectivity captions. Source places the rule summary beside its line/column readout without an extra row; its right-side format/encoding readout omits indentation width. Pointer/camera readouts update independently of retained drawing.

Workbench operation messages appear in a compact non-modal popup inset 8 px from the active status bar’s right edge. Leave 8 px above the status bar. The popup follows the drawing area when the right sidebar opens, closes or resizes. Its width fits within the status bar’s width. On Home, anchor the popup to the lower-right corner. Keep focus on the current control when the popup appears. Wrap long messages and let their text scroll inside the popup. Keep the latest message available until dismissed or cleared by the originating operation. The short entrance transition follows the shared motion preference.

### Toolbars and tool settings

Revert project to last save uses the circular arrow immediately before Undo and Redo in drawing toolbars. Source places it beside its file actions. File also offers the action. A compact confirmation names the current project. Revert restores all views to the last accepted save for that project, or its opening state before the first save. It clears pending Source, ordinary-file, component drawing and editor drafts. Cancel retains the edits and the current view. An intervening save, edit or project change invalidates the confirmation. The action is disabled when the project is clean or its save baseline is unavailable.

In Schematic, Layout and editable Assembly, keep Interaction and Annotation
visible together at the bottom left of the drawing status bar. They precede
the Error/Warning summary. Use compact icon buttons with accessible names and
tooltips. The selected mode has an accent icon, soft fill and a fine tinted
border. The buttons stay in place without a reveal or switching animation.

Other active drawing tools have a soft accent fill and a short accent line below the icon. Schematic, Layout and Assembly use a continuous toolbar matching the status bar height (35 px minimum, growing with text size). The tool groups share one surface without separate frames or shadows. Component drawing retains a 36 px minimum. Toolbars use 2 px vertical padding, an 8 px left inset and a 15 px right inset by default. Toolbar and History menus share a 4 px triangle inset 3 px from the lower-right corner. Schematic, Layout and Assembly keep their controls on one row and show a horizontal scrollbar when the row exceeds the drawing region's width. In project and component drawing toolbars, shade the edges with more tools beyond them. A plain vertical wheel scrolls an overflowing toolbar horizontally. Keep horizontal and modified gestures native. When the row fits, the Plugins group aligns to the right with the drawing footer's 4 px right inset. The lower rules align when the right dock starts with Properties and the toolbar has no scrollbar.

Schematic and Layout start their toolbars with Place/connect on the left with 2 px gaps. All six editor and drawing modes place History after the other left-side controls. In the project editors, an 18 px vertical rule sits at the center height of the first control in each following group, with 8 px clearance on each side. Below 471 px of drawing width, Layout uses a 4 px left inset, no gaps between adjacent buttons and 2 px of clearance on either side of each rule, increasing to 4 px for Plugins. The full 13-button row fits at 417 px with the same 30 px targets. List, Git, Rule and dock visibility belong to the shared mode-row actions. Project closure belongs to the application header above. Order plugin actions and plugin-specific Properties tabs alphabetically by display name. Schematic shows Pulsim then SPICE. Layout shows EMC Analysis, Layout Parasitics, Layout Thermal and Power Integrity. The Plugins group follows History in the scrollable row with the shared separator and clearance. Omit empty plugin groups. No standalone Properties button. Git adapts the VS Code source-control structure across editor actions, its window header and Worktree row. Use three round nodes, a balanced curved branch and the shared 2-unit stroke in a centered 20 × 20-unit optical area within the 24-unit viewBox. Adjust the geometry directly; keep node circles round. Wire follows KiCad 10’s Draw Wires diagonal and round caps. Both inherit the surrounding text color and icon size.

Component/footprint selection retains its independent centered modal chooser. Anchor toolbar settings in the upper left of the drawing with 8 px top and 12 px side clearance. Keep the right dock available for the selected object's Properties. Assembly and Model use the same collapsible tool sheets for drawing, measurement and solid features. Collapsing a sheet preserves its fields and leaves the tool active. Prefer a shallow row, wrapping related fields together as space narrows. Fit the content up to 720 px rather than filling the canvas. When present, the left prefix names the first setting, never the operation: Line width, Track width, Net, Name, Diameter, Plane, Size, Distance, Radius or Operation. Keep the prefix inline without a divider. Omit its repeated field caption and repeated units; keep later field/group labels clear. Use compact inline fields and 30 px controls. Pin any Finish/Apply action and a single × close icon at the far right, outside the independently scrolling parameter region; controls never overlap the title, actions or sidebar. Keep all parameters, errors and selections reachable. Use one control row while it fits; primitive dimension strips wrap on narrow canvases instead of scrolling. Use a single thin border, one floating shadow and a short fade. Reduced motion opens immediately.

Layout and Assembly place Measure distance in a separate Measurement group before History. It follows Place/connect in Layout and Solid modifications in Assembly. Two stationary left clicks set the endpoints; pointer movement previews the second point and Enter fixes the current valid preview. A third click starts a new measurement. The drawing shows endpoint circles and an unnumbered graduated line. Each tick interval matches the current lower-left scale-bar length without minor subdivisions; zoom changes both together. Assembly uses the same scale selection at the camera target. Very long offscreen rulers thin intervals by powers of ten. Assembly opens the upper-left sheet immediately with a start-point prompt and a top-right close button. Only that button intercepts pointer input. The readout shows distance above aligned Start, End and Offset rows. Show native X/Y coordinates and signed ΔX/ΔY in mm to three decimal places. Layout also shows the angle from native +X toward +Y. Assembly adds Z and ΔZ and omits angles. Undefined angles show an em dash; estimated bodies carry a compact Estimated suffix. The readout wraps on narrow editors to keep all measurements visible. Escape clears the current measurement, then exits on a second press; toggling the ruler also exits. IME Enter/Escape cannot confirm or dismiss it. Layout attracts points within eight screen pixels to visible component placement centers, pad/via centers, tracks and native drawing anchors, otherwise using the selected grid. Assembly attracts visible surface picks to the rendered component body bounds center or nearby visible triangle vertices within eight pixels. Body centers take precedence within range and require their projection to hit that same visible component first; covered components cannot attract. A dashed ring marks each snap candidate, including before the first pick. Alt bypasses attraction and grid snapping. Assembly retains ordinary orbit, pan, zoom and view presets; Layout retains middle/right dragging and wheel navigation. Hidden geometry, transparent text backgrounds and transient CAD previews cannot be measured. Readouts describe displayed geometry, including tessellated models. Camera changes keep fixed endpoints in world space. Tool changes, document/display changes and editor deactivation clear the measurement. Measurements stay outside native files, undo, recovery, saved annotations, Fit bounds and image exports. Unapplied Assembly solid drafts block entering measurement.

The Layout canvas menu exposes Rotate, Flip and Duplicate when they apply to the selection.

### Properties, Visualization and Selection

These sections always appear in that order, with headers above independently scrolling content. They start open in the ordinary dock. Opening a plugin panel reveals the sidebar and moves the sections to the bottom, where they start collapsed and can expand independently. The panel fills the space above them. Closing the panel restores the ordinary section layout and expansion. Unselected Properties in Schematic, Layout and Assembly use the shared icon/text empty state, centred horizontally and vertically in the available Properties body. Name relevant selection targets for each view. A selected wire awaiting inspection explains how to display its length. Annotation mode directs users to exit it before inspecting properties. Properties, Visualization and Selection headers match the status bar height with control-size semibold text, subtle panel surfaces, 12 px horizontal insets and soft top/bottom rules. Hover uses the shared neutral surface-hover fill without darkening the separator.

- Editor plugin title bars share the dock header minimum height and use 12 px horizontal insets. Longer titles wrap as needed.
- Visualization and Selection fit their content at the bottom with internal scrolling. In the ordinary dock, Layout Visualization is capped at the smaller of 320 px or 40% of the sidebar height, other Visualization panels and Selection are capped at 60%, and expanded Properties fills the remaining height. With a plugin open, each expanded section is capped at the smaller of 240 px or 22% of the sidebar height, with its header always visible. Properties bodies hide scrollbars while retaining wheel, trackpad and keyboard scrolling; overflow never narrows or shifts their fields. Collapsed sections reserve only their headers; when Properties is collapsed, the ordered stack stays at the bottom.
- Collapsing, hiding and view changes retain settings, expansion and mounted Properties drafts. Expanded sections permit canvas interaction. Unhandled Escape collapses the focused section and returns focus to its disclosure; input draft handling and composition take priority.
- Explicit inspection reopens Properties and its dock; ordinary Schematic selection retains dock visibility. Wire selection alone does not inspect it; double-click/E does.
- Source has no display sections; Assembly without a PCB has no display drawers. Layout Visualization contains Layers/Objects/Nets/Tags without a separate Appearance heading. All three Visualization panels use compact, labelled card tabs in the editor view style, with rounded tops and an accent-coloured active tab joined to its panel. Visibility toggles and Assembly view actions keep Visualization open.

Schematic and Assembly Visualization follow Layout's visibility rows: the shared UI font at secondary size, 26 px minimum rows, shared control corners, 14 px bordered colour swatches and right-aligned 30 × 26 px eye controls. The first column uses a 12 px leading inset and a 34 px text alignment across headers, visibility rows and Selection. Center a muted 5 px dot in the leading space of each net row in Schematic, Layout and Assembly. Use the profile accent when the net is highlighted. All three Selection panels use a compact two-column grid with the same typography, 14 px leading checkboxes, 26 px minimum rows, 8 px label gaps and 4 px vertical / 12 px horizontal insets. Checkboxes use transparent interiors and thin outlines. The outline is neutral for unchecked filters and takes the profile accent when checked or mixed, with a matching check mark or dash. Keyboard focus highlights the row. Each view retains its own supported display/filter categories; Schematic and Assembly visibility rows toggle across the full row.

Visualization → Tags opens directly on the tag list with color, name and pressed state. The name toggles highlighting. Right-click a custom tag or press Shift+F10 to access **Delete tag**. This removes the tag from every component in one undoable edit. Select the swatch to open the shared color palette and an inline HEX field. Selecting a preset updates the tag immediately. Custom adjustments commit together when the palette closes. A valid HEX entry commits on Enter or blur. Each color change updates all members in one undo step. Choosing the current color leaves history unchanged. Escape in the HEX field or a second click on the tag swatch dismisses the draft. Keep invalid text across tabs and views and block stale edits. Tags without a current member have a read-only swatch. Select one tag to highlight it across all three editors and clear their net highlights. Highlighting a net in any editor clears the shared tag. Switching tabs leaves the current highlight unchanged. Clearing a highlight leaves the previous choice off. Selecting another replaces it. Activating the pressed row clears the highlight and keeps keyboard focus there. Hover over the name for up to 24 component references. Keep geometry warnings and edit errors inline. Schematic uses the tag color for members, connecting wires at their original widths, junctions and participating labels and power symbols. Other branches stay at 25% opacity. Layout draws tagged footprints and pads over the board at the 20% background opacity used for net highlighting. [Routed connections](docs/LAYOUT.md#tag-connections) follow the board’s actual bends, widths and via sizes. Only airwires use dashed pad-to-pad lines. Interactive Assembly tints matching component models and projects the [tag connections](docs/LAYOUT.md#assembly-tag-inspection) onto the 3D board. By default, matching components remain more visible than other parts. Render and image exports omit the highlights. The highlight belongs to the mounted project across editors and leaves selection, camera, design data and undo unchanged.

Keep Visualization → Tags free of layer legends in Layout and Assembly.
Layout Parasitics shows layer swatches in the measurement results. With
several layers present, press a layer name to bring it forward and dim the
others. Press it again to restore the stack.

For [tag connections](docs/LAYOUT.md#tag-connections), the layer color follows
the outer edges of traces and pads within their native outlines. Draw the tag
color across the middle 74% of each trace and the inset pad faces together so
their joins stay continuous. Vias and dashed airwires retain the tag color.
Each sheet has a tag tint
with a layer-colored outline and hatching. Front and back hatching slopes in
opposite directions. Inner layers use distinct angles. Layout uses 60% overlay
opacity for traces and contacts and 50% for the sheet group, with a 36% pattern
background for an effective 18% tint. Assembly starts at 60% and follows the
Workspace transparency preference. The overlay has uniform opacity through bends. The highlights are static. In Assembly, shade the open rim and both sides of each [plated barrel](docs/LAYOUT.md#assembly-tag-inspection) in the highlight color. Exploded views show static guides to displaced pins.

Filters change selection eligibility without hiding geometry or changing electrical targets. They cancel conflicting gestures and remove ineligible selection.

Schematic and Layout retain the shared persisted left-button drag behavior. The default drags an already selected object and starts a selection rectangle over empty space or a non-footprint hit. A press that moves on a footprint body, pad, silkscreen or courtyard moves that Layout footprint, including when it is not yet selected and copper lies under it. A stationary ambiguous click still opens Choose layout object. Drag-any and selection-only preferences still apply; selection-only never press-drags. Modifier selection remains available in every mode. Selection contains only selection eligibility controls.

Component Properties show Model immediately after Footprint, sharing field height, technical value typography and 17 px browse icons. Resource and ordinary property rows share a compact label column, the same left value-field edge and a 30 px action column. Widening the sidebar extends the value fields instead of expanding the label column. Footprint and Model fields extend across the action column to enclose their browse buttons. The Side selector spans the same width as Model. Browse, dropdown and remove icons share the action column’s horizontal center. The left divider of each browse button aligns with the right edge of ordinary inputs that have separate actions; value text reserves space for the button. Model displays filenames with complete paths in its hover description. Without a PCB footprint, Model shows “Unassigned” beside its disabled browse button. Browse models opens the shared library chooser for the first model slot. Activate the Model value to open the controls for choosing local STEP files, managing other slots and editing placement. The Component models dialog shows assignments and placement controls on the left and an interactive 3D preview on the right. Done dismisses the immediately applied model settings. Model cards show each filename once, wrapping long names, with indices only for multiple assignments. File path starts collapsed and contains the editable complete path; Placement also starts collapsed. The preview fills its pane without repeating the filename, path, preview heading or placement explanation. Editing an accepted offset, rotation, scale, visibility or opacity updates the preview without resetting the camera. Fit restores framing. Narrow windows stack both dialogs' previews below their lists/settings. Local STEP and library selection, multiple assignments and detailed settings stay out of the main inspector. Accepted edits share Core validation, native PCB serialization and whole-project undo.

### Panel find

Ctrl+F or Command+F opens a compact Find bar in the Agent transcript or Preview drawing/code area, selected by the current pointer position. In Preview, anchor the bar inside the upper-right corner of the active canvas or Source code area, excluding the Properties dock and application header. With no pointer in either pane, use the focused pane, preferring Preview when neither has focus. Edit → Find uses the same routing, treating its caption and popup as outside both panes. Find is non-modal and has no separate window or result dialog. Repeating the shortcut or Edit → Find in the same pane selects its current query. Choosing the other pane moves the bar and clears the previous pane's highlights and query.

Search only the active conversation's rendered transcript, the active Schematic/Layout SVG or rendered Source code. Assembly searches current eligible scene objects through its local metadata adapter: component Reference, resolved Value and Footprint ID, plus CAD solid name and shape kind. Count each matching Assembly object once, even when several fields match. Exact solid names and component references come before substring matches, keeping scene order within each group. Preview excludes toolbars, Properties/Visualization/Selection docks, simulation controls/results, Source file navigation and code gutters. Skip hidden editors, collapsed/clipped prose, inputs, the Find bar itself and non-content markup. Rendered Schematic and Layout text remains searchable outside the camera viewport so zooming does not remove other occurrences. Do not inspect underlying messages, native file sets, other conversations or other projects. Lazy or virtualized prose that is not rendered contributes no matches. Assembly includes visible component meshes/estimates, native mounting holes and rendered CAD solids; hidden components, hidden/transparent/pending solids and disabled body selection contribute no matches. Assembly search never scans model bytes, logs, sidebars or another scene. Search creates no Core observation/mutation, host read, grant, index, undo entry, recovery field or dirty state.

The bar is 240 px wide, capped to its containing area with 8 px side margins, and uses 26 px navigation buttons. Agent Find sits at the upper-right of the conversation transcript, with a 4 px placement offset below the header and an 8 px right inset. The bar moves and fades over 180 ms on opening and closing, with immediate changes in reduced motion. Preview Find sits 4 px inside the top of the canvas/code area and follows its bounds as docks and toolbars resize. It contains a literal case-insensitive query (up to 512 characters), current/total occurrence count, Previous match, Next match and Close. The placeholder identifies chat or view. Hide the count until text is entered. Distinguish zero matches with error text colour and an accessible description. Highlight occurrences in place with a stronger, underlined current match; bound highlights to 1,000 and show a plus sign when truncated. Enter/F3 advances and Shift+Enter/Shift+F3 reverses, wrapping within the selected pane. Pointer navigation keeps query focus. On Schematic and Layout, locating a match selects its eligible object and fits that object and its matched caption into a centered, readable camera view with surrounding context. Assembly uses the same compact bar and navigation keys, selects and highlights the matched component or CAD body, and centers/zooms the current scene while retaining camera orientation and query focus. Empty or loading scenes show zero matches; scene changes refresh results without automatically moving the camera. Component fields locate their owning symbol or footprint. Resolve only the current rendered target, respecting visibility and selection filters; pending Source, inactive views, modal overlays, PCB synchronization and active tools block camera navigation. Camera and selection changes preserve native content, undo and dirty state. Reveal prose and Source matches only in that pane's scroll containers, centering offscreen matches vertically and keeping them below Find, while respecting code gutters. Agent navigation pauses automatic following without changing disclosures or another reader's position. Escape closes the bar, clears its highlights and restores the invoking control without changing its draft, caret or editor state. Composition, key code 229 and repeated navigation keys cannot open, navigate or close Find. The bar and its query/highlights disappear when its editor/session changes, its project deactivates or another modal opens. Live DOM changes refresh only the open pane's rendered matches without automatically scrolling to a different occurrence.

### Cross-mode component highlighting

With one component selected, the Schematic, Layout and Assembly canvas menus offer Highlight in the other two modes. These actions share the original ComponentHighlight icon, a component lead pointing into a destination view with a solid highlighted node and the shared monochrome stroke. Schematic field selections resolve to their component. Selecting an action switches mode, centers the corresponding symbol or footprint and uses the destination's existing visible-selection highlight. The explicit component jump takes precedence over a delayed initial whole-schematic Fit. Red locator markers belong to rule-check locating. Assembly retains its camera orientation while centering the component. Highlighting uses native `symbolId` associations. Board-only footprints can highlight between Layout and Assembly. Missing, ambiguous or removed associations disable the relevant action with a full hover/accessibility explanation.

Pending Source, project close, PCB synchronization and unapplied Assembly drafts block cross-mode highlighting. Re-resolve the current target before navigating and guard the resulting focus request by project revision, active editor and board identity. Navigation, deactivation and another dialog revoke pending requests. Respect destination layer visibility and selection filters; Assembly reports when its component display or selection is disabled rather than changing those settings. The operation changes presentation only: preserve native bytes, undo, dirty state, placement, copper, models, fills and resource caches. Reuse the existing 2D focus and Assembly footprint-centering adapters without adding document mutations or resource fetches.

### List

Search current-sheet reference/resolved Value/Footprint by trimmed case-insensitive substring, preserving order and distinct IDs. Pin search/headings above 32 px rows with a separate 30 px Locate column, ellipses/full accessible text and no horizontal scroll. The body fills the remaining window height and scrolls within the viewport bounds.

Reopening starts with an empty query. While filtering, show the matching and total counts in the field. Shade the selected part and use a crosshair for Locate. Enter locates only one match. Composition and key repeat cannot locate. Edit opens Properties even for hidden layers. Locate enters Schematic Interaction, centers readably and focuses the canvas without editing. Stale sheet, revision, Source or activation requests cannot locate.

## Home, projects and recovery

On the launch after a desktop update, show the version notice in the bottom-right
corner of Home. Its heading names the installed version and leads into the
bundled feature highlights. Release notes opens the complete release in the
system browser. The card stays in place while Home scrolls, uses the current
theme and Accent color, and leaves focus on the current control when it appears.
Dismissal clears it for the current launch.

Home refreshes its host-discovered examples and desktop Recent history on activation and window focus, and after accepted native opens/saves. Recent shows up to 32 entries: pinned projects in pin order first, then unique native locations in most-recent-use order, with the filename minus its `.kicad_pro` suffix in cards and File menus, and the full path for disambiguation. Pins and history survive application restarts; missing or unsupported files report an opening error without replacing live work. A new profile starts with an empty Recent list. Explicit pins for EMC Flyback and Boost PFC appear first, once each, in catalog order. Unpin removes that shortcut and leaves any accepted native opening in ordinary history. Unpinning another project returns it to the front of ordinary history. Browser development uses the bundled Home catalog. Newly added native project directories appear in desktop Home without catalog editing or a rebuild. Discovery errors remain visible and retryable; opening uses the ordinary native project flow.

Home is document-free unless valid recovery restores projects. Example opening and clean recovery show progress and errors for the selected project only. Preserve malformed-recovery errors without idle overwrite. Navigation keeps live work, and new/open/example appends without applying another project's drafts. Reopening an open destination/example selects its editor.

Opening a project shows the [shared loading screen](#brand-signal-e) in the content area.
Close project, Back and Escape cancel the pending open and return to the previous
view. Home, Plugins, switching projects or starting another open supersede the
pending selection. Settings stays open until dismissed, even if file reading
finishes. File actions that require the new document appear after admission.
The header and loading detail show the project name. Until the saved name is
available, use the Recent or example title, or the selected filename without
its final KiCad extension. The new surface reports schematic editor preparation
until it mounts. Startup checks for saved drafts, then shows the project name
and its position in the set during recovery. Use the live Home rail and menus
throughout recovery. Show each project in the left rail as soon as it is ready,
even when an earlier project is still loading. Preserve saved order within each
pin group. Selecting a ready project opens its editor immediately and cancels
automatic navigation. Later arrivals leave that editor and its selection intact.
Home, Back, Escape, Close project, Plugins and a new open also dismiss automatic
navigation while keeping restored work in the project list. Settings retains
focus until dismissed. New files can be chosen immediately and join the workspace
once recovery completes.
The originating view stays mounted with its drafts and controls protected
while opening. Cancelled file selection and opening failures restore that view
with focus returned to its opener. Opening errors remain available for retry.

Center Home content to 960 px (except full-width) and the composer to 720 px. Home and its introduction use horizontal insets that grow from 16 to 32 px with the window. Center the 48 px mark and 28 px wordmark with a 12 px gap above “What will you Power next, Engineer”. Set the centered title at 28–36 px before the user font adjustment, with “Power” and “Engineer” bold and in the active Accent color. The website's PCB texture fills the Home panel behind the introduction, Recent and example sections. Keep it fixed behind the scrolling content on the theme surface, white by default in light mode. Soften the traces through the center and animate the four supply routes with staggered six-second pulses. Reduced motion keeps the pulses static, and forced colours hide the decorative field. Introduction spacing is 28–56 px top and 40 px bottom, or 16 px and 20 px in short windows.

The Home composer cycles through six power electronics briefs showing input, output and load. While Home is active and the field is empty, fade the native placeholder out and back in over 300 ms each, changing examples every six seconds. Keep the caret and typed text steady. Any input, including whitespace, or IME composition stops the cycle. Reduced motion keeps a static example. Examples never become draft or submitted text. Home uses the same circular up-arrow button as Send, with the accessible name and tooltip “Start project”. It creates an empty schematic with the brief retained and never auto-submits. Empty Recent shows where opened or saved projects will appear. Enter activates, Shift+Enter adds a line. Recent and Examples start expanded. Sections toggle independently through their heading buttons, with a chevron, aria-expanded and keyboard Enter/Space activation. Each mounted Home retains its section state through list refresh; folding suspends card previews and context menus while retaining cards. IME composition, including 229, cannot toggle a section or load more cards. Examples initially shows the six featured cards. A centred Load more button appends up to nine cards at a time in manifest order within the same grid. Focus moves to the first new card. Remove the button after the last batch. Retain the loaded cards through folding and list refresh. Bounded host discovery adds a separate Local projects group when present. Cards have full-width 112 px previews above a soft rule, padded names/concise factual descriptions and three columns/12 px gaps, reducing at 684/452 px section width. Use semibold section/card titles, balanced hero text and a small accent-coloured arrow on card hover or keyboard focus. Pin/Unpin preserves each card’s displayed native path, including both catalog shortcuts. Pinned Recent cards show an accent-coloured pin rotated 45 degrees in the upper-right corner of the card, over its preview. Recent cards lazily load schematic thumbnails from their actual native files when visible, retain the current preview while mounted and refresh on Home/list activation. Unavailable previews show a per-card notice; empty schematics use a finite empty view. On desktop, hovering or focusing a Recent card reveals Project actions above the preview on the left. Keep this button visible for touch input and while the menu is open. It opens the same Pin/Unpin, Rename and Remove from Recent menu as right-click or Context Menu/Shift+F10. Removing is disabled while pinned and otherwise removes only the list record, preserving disk files, conversations and open editors. Escape returns focus to the opener; IME composition, including 229, cannot open, activate or dismiss the menu. Unpinning both shortcuts and removing the final history entry keeps Recent empty across restart. Example cards remain outside these actions. Load example previews incrementally and cancel inactive work.

A 5 px dot in the theme accent colour marks the upper-right corner of a project folder with unsaved changes, including pending native Source and ordinary-file drafts. Save or undo to the saved baseline clears it. New/open/import/example starts clean. A new project is named Untitled project and contains one empty schematic, PCB and Model CAD document. Source immediately lists `untitled.kicad_pro`, `untitled.kicad_sch` and `untitled.kicad_pcb`. The project settings store Model CAD. The schematic retains its viewport and selection when switching editor views or projects. Close project requests protected project closure.

Project context menu targets its clicked project: New session, Show conversations, Pin/Unpin, Rename, Save, Save as, Explorer, Close. New session activates the clicked project and reveals its conversation panel. It reuses the active unused, unarchived, non-running conversation or the newest such conversation; only when none exists does it create one, retaining existing messages, drafts and running streams. Double-click the editor project name or activate it with Enter or Space to rename. Rename on a Recent card opens or activates that project before showing the same dialog as the rail. The compact dialog selects the current name and offers Cancel and Rename. Enter confirms outside IME composition. On desktop, select Save and rename KiCad files to save the complete project under the new filename in its current directory. This option starts checked for clean personal projects opened through Recent’s Rename action. Managed examples offer Save a personal copy. [Native rename](docs/FORMAT.md#saving-a-native-project) describes destination and undo behavior. Project and conversation names accept 1–120 characters on one line. Project rename updates the application header, project rail and native project settings in one undo edit; pending Source and close barriers retain the draft for retry. Conversation rename retains messages and unsent drafts. Managed examples Save directly; Save as creates a personal destination. Explorer resolves a live saved/import location; otherwise activate and Save first.

**Save changes** shows the document title as plain text and offers Discard and Save.
Discard approves closing without saving the unsaved work. The header Close
button receives initial focus. Close or Escape cancels the review and keeps the
project and its drafts open. Busy actions prevent duplicate submission and
dismissal. Close/quit reviews native changes, pending Source and ordinary-file
drafts. A quit decision applies to the reviewed state, so an ordinary-file draft
edit can require another review even when the native design is unchanged. Live
work stays open until all reviews succeed. Save or cleanup failures remain
retryable. [Architecture](docs/ARCHITECTURE.md#storage-and-build-boundaries) owns
recovery persistence. [API](docs/API.md#local-http-service) defines its validated
fields and bounds.

Conversations stay with their saved project. Close it with or without Save, or
discard its edits while quitting, and the next opening restores every message,
draft, attachment, annotation, name, pin and archived conversation with the same
one selected. Discard drops design edits only. Deleted conversations stay deleted.
Save as takes the conversations to the new project. A reply that is still running
stops first and keeps its text. Messages still queued behind a running reply are not
kept. Keep the project open and show the reason when its
conversations cannot be stored. Trying again is enough once the cause is gone.
Report stored conversations that cannot be read, keep their file and open the
project without them.

A project without a saved location has nowhere to keep conversations. Closing it
always asks when it has a message, a draft, an attachment, an annotation or a named
conversation. **Save project** appears when the design is unchanged and says
“Discard deletes its conversations.” With unsaved work as well, Save changes says
“Discard also deletes its conversations.” Save chooses a location and keeps both.
Quit returns an unchanged project at the next start without asking.

After a restart, a saved project finds its folder again as long as the project files
are the ones it last opened or saved. Source lists the ordinary files read-only, the
Agent can read them, and opening the same file or example leads back to the open
project. Save asks for a destination, as it does for an import. If the files are gone,
the project opens from recovery without a location or an error.

If another editor changed the files, a project without unsaved edits continues with
the files on disk and keeps its conversations, drafts and selection. It is one project
in the rail, open as if chosen from Recent. Unsaved edits include a Source draft. They
stay open, and a notice says that the files changed and that Recent opens the new ones.
If the changed files cannot be opened, the recovered version opens with the reason in a
notice, and other projects continue.

Files that change after the restart open from disk beside the recovered project, which
keeps its design, unsaved edits and conversations. Whichever of the two closes first,
the next opening restores the conversations of both. If both are open without unsaved
edits, the next restart joins them into one project.

## Agent conversation

Stack the Agent header, answer, cards and message actions with an 8 px vertical
gap. Within a tool review, use 4 px between the summary, description and
actions, and 8 px between detail previews. Adjacent action buttons use a 4 px
gap. Reply and review actions wrap while retaining their minimum control height.

The session header aligns with the project view strip and shows the current conversation title as a 15 px semibold heading. Select conversations through the rail or its [conversation list](#conversation-list). Clicking a project folder opens its newest unarchived conversation by creation order and reveals the conversation panel, retaining its messages, draft, annotations, pin and running stream. Pin order and the previously selected conversation do not affect this choice. Folder navigation never creates a conversation; New session is available from the plus button at the right of the conversation header, the project context menu, the conversation list and the composer. The header button focuses the destination input and is disabled during project close. Composer composition and key code 229 block activation. Subordinate rings switch existing conversations. Unnamed conversations provisionally use the first prompt/New session, compacted to at most 24 Unicode characters with an ellipsis when shortened, preferring a word boundary. On Send, the selected CLI is asked for a brief topic label in the same answer (prefer 2–4 words or 6–12 Chinese characters, at most 24 characters, retaining essential part numbers and electrical terms). Accepted automatic titles use the same compact limit; manual names retain their full text. The first valid title from a successful response replaces the provisional title in the header and rail and persists in recovery. Existing names, including manual renames during generation, always win. Invalid, missing, cancelled or failed suggestions retain the provisional title. Names retain their full accessible text. Messages/drafts/streams are independent; preferences are shared. Disable Agent switching for the running active session. Closing a saved project [keeps its conversations](#home-projects-and-recovery) for the next opening.

**Settings → Workspace → Agent workflow → Agent notifications** is a desktop
switch, off by default and shared across Workbench conversations. An enabled
turn can send one system notification while the window is in the background
or its conversation is hidden, including Home, another project or session,
and a collapsed sidebar. Use the current conversation title and only the
applicable status, “Turn completed.”, “Turn failed.”, “Waiting for your answer.”
or “Waiting for your approval.” Pending questions and unapplied changes take
priority over completion. Stop and restored history stay silent. Returning
to the conversation before delivery cancels the alert. Changing the setting
or hiding the conversation never replays an earlier status.

Delivering an alert preserves keyboard focus. Clicking it brings OpenPE
forward. With no modal dialog open, immediately reveal the conversation
in its project's sidebar. Otherwise, keep the current project, conversation,
draft and focus intact until the user closes the last modal. Then reveal
the conversation from the most recent valid click. Turning off notifications
cancels the pending switch.

Settings shows reported denial, unsupported notifications or delivery failure and
directs users to system settings when permission is unknown. Never request
permission repeatedly. [Electron bridge](docs/API.md#electron-bridge) owns
title freshness and delivery limits.

[Panel find](#panel-find) searches the rendered transcript. It keeps the composer draft, disclosures and Preview viewport. It scrolls the matching rendered containers into view and leaves other readers in place. Revealing a match pauses following until the usual reading controls resume it.

Composer is one rounded surface: permissions left, model/effort/Send or Stop right even at minimum width. Settings → Workspace owns Messages sent while running: Queue (default) sends follow-ups in order after successful completion; Steer injects text into the active Codex turn without interrupting it. Other Agents, connecting turns and attachments use Queue. No mode picker appears in the composer. With an empty draft, a running turn shows Stop; with a draft, show Queue or Steer beside a distinct solid Stop icon. Keep the action word at narrow widths and hide its decorative icon when the control row is 360 px or narrower. A paused queue with a new draft shows Queue without Stop. Show remaining text capacity in the last 500 characters of a Workbench draft and indicate the limit when full. The compact permission menu fits its content and uses 4 px popup insets and 6 px vertical row padding. Its options are Review changes / Confirm file and design changes and Auto-approve / Run supported commands automatically. The permission trigger uses a checked shield in the profile accent for Review and a yellow exclamation shield for Auto. Keep its 34 px target transparent and borderless. Hover and the open menu emphasize the shield stroke. Keyboard focus uses a quiet outline. Queries, observation and presentation/session controls execute directly in Review; file drafts, design edits and file writes require Apply/Reject confirmation. Agent navigation cannot implicitly apply pending Source; source.apply is a separate reviewed change. Review cards capture immutable arguments against the current project state; mode changes never run old cards. Fenced proposals retain submission mode.

The Workbench composer shows Context usage beside the model picker when the
current conversation has a report for the selected Agent and model. Start each
turn with the requested model. If the Agent reports a different model, clear
the indicator and wait for a new count for that model. Leave the picker
unchanged. Switching the picker hides or reveals the latest count according
to the exact model ID.

Show the percentage of the reported window used, or the used token count alone
when the window is unknown. Hover and keyboard focus reveal exact counts in tokens.
Keep this read-only indicator separate from the draft character limit. Clear
it when a turn starts, including Retry, and on confirmed compaction, Stop or
failure. Updating the count preserves focus. If the focused indicator
disappears, return focus to the same visible composer without scrolling or
changing its draft or selection. Respect newer focus choices and never replay
the return when a conversation becomes visible.

After a tool call, show usage for the new Claude Code or Pi response only
when it has its own count. Incomplete blocks of the same Claude Code message
keep its last complete count only while the main reply uses the same model.
Ignore models and counts reported by Claude Code subagents. Pi also clears
usage when an automatic retry starts. Hide the indicator through missing
reports and Pi's zero placeholders. A fresh count can equal the previous one.

Compaction in progress is a temporary status. After a successful turn with
confirmed compaction, show one quiet Earlier context compacted divider above
that turn's Agent header. A retried turn needs its own confirmation.
Keep the original transcript intact. Usage and dividers stay with the mounted
conversation through navigation and remain outside recovery, history replay,
design and undo.

In the Workbench composer, `@` opens a list of accepted schematic components, nets and sheets. Use the reference shown on the canvas, including the unit suffix for multi-unit symbols such as `U1A` and `U1B`. Show the object type and owning sheet for components and nets. Distinguish sheets with the same name by their hierarchy and, when needed, their filenames. If connectivity cannot be indexed, explain why nets are unavailable and keep components and sheets selectable.

Filter by typing, with prefix matches first. Keep the first 64 matches and indicate when more are available. Preserve the highlighted object when a project edit reorders the list. If the match disappears, clear the highlight and require another choice. Click or use Up, Down and Enter to insert a literal `@label` at the caret. Only a chosen match carries an identity.

A comma, ellipsis (`…`), em dash (`—`) or en dash (`–`) can follow a reference without a space. Keep the inserted space before an opening parenthesis or an operator such as `+`. Editing or extending a label removes its binding. Choose again for names such as `@SW-OUT` or `@SW.OUT`. Replacing selected text clears overlapping bindings even when the pasted text looks identical.

A single hyphen unlinks the reference immediately. Smart punctuation restores the link only when typing a second consecutive hyphen at the same position converts the pair to `—`. Other edits, moving the caret, changing the selection, losing focus, switching conversations or starting composition (including key code 229) cancel this opportunity.

Keep [up to eight references](docs/API.md#chat-requests-and-sse) through draft changes, Edit, recall and recovery. During a run, references use Queue. Recheck only targets that are still linked before sending or queueing and again at dispatch. Explain a missing or renamed target and retain the draft or pause the queue with the entry intact.

Underline references in sent user messages. Use the picker's sheet description in each link's accessible name and hover text, including the owning sheet for components and nets. Activating a link focuses the destination canvas and selects eligible geometry for a component or net. A sheet reference fits the drawing even on a return visit. Ordinary sheet navigation retains the saved viewport. Respect pending edits, visibility and selection filters. Stale references cannot redirect to another object with the same label.

At the start of a line, `/` lists conversation commands. `/new` uses New session, including reuse of an existing idle conversation, and focuses the destination input. While a project closes, disable `/new` across the workspace and explain why. Keep the command in the draft if the workspace declines the request. `/stop` uses Stop generation during a run. Show unavailable commands with a reason, including `/compact` while OpenPE cannot shorten the conversation context on demand. Choosing an available command removes just the command text and preserves other draft content. Neither picker submits a prompt. Keep focus in the input. Escape dismisses the picker before Stop. Hide both lists during composition and when the conversation is hidden. Composing keys, including 229, cannot open a list or confirm a choice.

Queued messages form an inset tray connected to the composer above its input, using neutral surfaces, a one-based position, a single-line text preview, a Steer action, a trash icon and a More menu with Edit message / Send next. Truncate only the message text with an ellipsis. Keep the paperclip and attachment count visible on the same line and include the count in the preview button description. Use the same upward turn arrow for Steer in the queue and composer. Activating its text opens a read-only preview of the full literal message and an independent snapshot of its captured annotations. Long text has a focusable scroll area capped at 360 px or 45% of viewport height. Attachment-only entries show their captures. While a message with attachments is queued, its preview explains why Steer is unavailable. Preserve draft text, selection and queue order during inspection. If the item leaves the queue, keep the open snapshot with No longer queued status. Closing returns focus to the opening row or to the composer when the row has retired. Hiding the conversation dismisses the preview. Deleting via a focused Remove control moves focus to the following item's Remove control, or the preceding item when deleting the last row. Each keyboard removal requires a fresh key press so holding Enter cannot remove the next row. When the queue becomes empty, focus the current composer without changing its draft or caret/selection. Reveal the focused control only within the queue's own scroll area. Background removals and newer focus choices never trigger restoration or move the conversation/editor. Steer promotes one text-only queued item into its originating active Codex turn and removes it only after native acknowledgment. Accepted steering messages append to the conversation after the response already in progress, preserving acceptance order for multiple inputs. Unavailable steering stays disabled. Edit restores the message and annotations only when the draft has zero characters and no attachments, then focuses that conversation's input with the caret at the end and the draft tail visible. Focus restoration does not scroll the conversation or editor, repeat on streamed updates, or transfer to an inactive session. Retain at most 16 queued messages, each bounded to 16,000 text characters and the normal annotation limits. Stop/failure pauses the remaining queue; Resume queue explicitly restarts it. Mounted sessions retain their own queue through navigation; queues are transient and do not survive reload or project closure. The shared default behavior persists separately from project recovery. The composer tracks compositionstart/compositionend as well as native isComposing and key code 229. Active composition cannot send, queue, steer or stop through its keyboard or pointer actions even when a key event omits its composition flag. Queue Preview, Remove, Steer, More and Resume controls use that same active-composition gate; blocked attempts retain composer focus, draft selection, queue contents/order and the paused state without opening a menu or starting delivery. Preserve intermediate text literally without smart-punctuation transforms; normal actions and punctuation resume after compositionend. A pending punctuation caret update cannot move a newly composing or changed draft.

When Codex confirms every Steer request and finishes successfully, the next
Send, queued message or Retry can continue the same native session. If Codex
confirms only some requests, the next submission replays the eligible history
in order. Only confirmed instructions appear in that history. With no
confirmations, a successful reply remains eligible for normal continuation.

After an accepted Steer, sending a draft from Edit on a sent message
replays the full eligible history. This applies whether the user chose Edit
during the reply or after it finished. The draft remains an edit through text
changes, including clearing the field and undoing the deletion. Retry leaves
that draft and its edit status intact. Recalling a message with Up Arrow
replaces the draft. The original messages stay in place.

Workbench shows Attach files beside Agent permissions. Accept a multiple selection, a file drop on the composer or pasted images in the message field. Preserve ordinary text paste. A selection succeeds together or leaves the draft unchanged. Block submission while reading and keep Stop available. Place files in the attachment tray with a thumbnail or document icon, filename, image dimensions or text length, Preview and Remove. Label extracted PDF text explicitly. File previews use the shared wide compact Dialog to display the actual outgoing image or literal text. Sending files without a typed prompt is allowed. Files use Queue during a run and survive Edit, history recall and session changes. The queue count includes both files and annotations. See [Chat attachments](docs/API.md#chat-attachments).

Pending annotations stack as compact rows in a subtle rounded tray above the composer input, with the input surface in front below. Each row shows a 28 px screenshot, a single-line comment and a right-aligned Remove action. Stale rows show Earlier capture with a detailed accessible description. Open a row for its full comment and capture details; sent-message attachments retain readable thumbnail-and-text rows. Removing through a focused pending-attachment Remove control moves focus to the following item, or the previous item when removing the last row. Removing the final capture returns focus to the surviving composer before the tray unmounts, preserving its literal draft, caret and selection. Reveal surviving controls only within the attachment tray. Background changes, newer focus choices and hidden conversations cannot restore or replay this focus. Composition and key code 229 cannot open/remove pending captures; pointer attempts while composing retain composer focus. The annotation dialog retains its own comment-composition and cancellation gates.

Send starts with the current project context and explicit user attachments. Scoped Workbench tools can read reviewed controller parameters and individual PDF pages as needed. A Workbench turn without a capability bridge receives the reviewed parameter excerpt with source locators. [Datasheets](docs/DATASHEETS.md#submission-and-on-demand-context) owns reference access.

Use official transparent Agent marks, with attribution. Monochrome follows the actual background. Claude, Pi and Antigravity retain official colours. List Codex, Claude Code, DeepSeek Harness, Pi and Antigravity CLI even when unavailable. Detection and version never imply sign-in. In Settings, show only the version number below each name when known. The right-hand icon exposes detection status on hover and through its accessible name, including unverified sign-in for available CLIs. Agent rows use 24 px marks and reserve 24 px for status.

One compact button beside Send shows the current model and, when available, its reasoning effort. Every Agent uses this picker. The popup aligns to the right edge of the button within the viewport and prefers an 8 px gap above it. When the model supports effort, the panel is 208 px wide where the viewport permits, with 6 px vertical insets. Its current strength is centered at the top. The centered model row opens the model list. The 12 px track sits inside a 30 px control and has one tick per supported choice in the advertised order. Clicking, dragging or using Arrow keys, Home or End applies a choice and leaves the popup open. A single supported choice shows one fixed tick. With no usable effort options, models appear directly in the popup. Model lists reserve a check column and show up to five rows before scrolling. Disabled text-incompatible models show a reason. Arrow keys navigate model choices and Enter confirms. Escape closes the model list or the popup, Tab moves through the controls and exits, and an outside click dismisses. Preserve saved choices on failure. Show the current catalog model or Choose model. Agent pickers list the model IDs advertised by the installed adapters. The Codex picker omits GPT-Reserve (`gpt-reserve`) and Codex Auto Review (`codex-auto-review`). Codex and Pi show a disabled row when a model explicitly excludes text. At startup, load the selected available Agent’s model catalog once. Load another available Agent’s catalog on first selection. Home, projects and conversations share those in-memory results for the current window. Opening the picker uses the shared catalog and shows a loading row while its initial request is pending. Preserve the draft and saved model choice. Claude lists concrete model IDs and omits Default and unresolved aliases. Codex, Claude Code, Pi and Antigravity remember separate effort preferences. Codex, Claude Code and Antigravity start at Medium, and Pi starts at High. Their controls show each supported native effort. When the current model lacks the saved value, use that Agent’s default if offered, then the first supported effort. Retain the saved preference when switching models or Agents. Usable catalog effort choices display the concrete selected strength in the shared button. A listed model with no usable effort metadata can send without an effort override. Send and Queue capture the picker’s resolved model ID and any supported effort. Antigravity loads the selected model’s advertised thinking levels on demand. DeepSeek displays the selected model’s native Reasoning effort options and labels when the Harness advertises them. The initial choice follows the Harness unless an explicit saved choice matches the current model and remains available. Provider default is selectable when advertised. Changing the model loads its effort options on demand, and Send waits for the selected model’s options. Failed loads are retryable. Unavailable adapters disable execution, model and effort controls. During blocking model discovery, the empty draft shows Loading models… in place of its usual placeholder. With a draft present, the model field shows its loading label. When discovery succeeds and requires an explicit model choice, the empty draft shows Choose an available model to send. With a draft present, the model field shows Choose model. These prompts share the normal placeholder area without adding a row. The composer shows the current availability reason below its controls when discovery fails or yields no usable reasoning options. A saved model absent from the catalog stays in preferences and the field shows Choose model until an available model is selected. The desktop checks installed Agents once at startup and shares the result across projects and conversations. Successful redetection in Settings invalidates the catalogs and reloads the selected available Agent. A confirmed unavailable Agent offers Agent settings, which opens the Agents section. Agent settings respects composition and returns focus to the draft before opening. Composition also blocks opening the model and reasoning effort menu. Home Start project remains available independently of Agent discovery because it only creates a local project with a retained brief.

The conversation heading, transcript and composer share a 4 px left inset from the navigation rail as the Agent panel resizes. The left Agent panel uses typography one pixel below the shared interface/content/code preferences: 15 px heading, 14 px messages/input and 13 px Agent names/controls/code at default settings, with a 12 px floor. Preserve user font-family/weight/style choices and relative size adjustments. Editor, Home and portalled menus retain their own shared typography; control targets and the 1.6 message line height stay unchanged. The chat input starts at 44 px at default typography, grows with multiline or wrapped drafts up to 220 px or 30% of viewport height, then scrolls internally. Shorter drafts shrink it again; restored sessions, width and font changes use the same native content sizing. Once the input scrolls, Expand draft raises the limit to 520 px or 50% of viewport height. Collapse draft restores the usual limit. Both actions keep the same input, return focus to it and preserve its text and selection. Expansion stays with the mounted conversation while its draft remains, including across navigation. An empty draft resets expansion. Composition cannot resize the draft. Shift+Enter inserts a newline and a non-repeated Enter submits behind the normal composition gates. When questions share the panel with a draft, cap the input earlier while keeping Expand draft available. Bound the queue and attachment trays when stacked. Reserve reading space for the transcript and keep overflowing controls reachable within the composer area. The Home composer retains its own sizing. Empty conversations offer editable prompts. Use compact rows of at least 36 px with a short muted dash centered on the first line. On hover or keyboard focus, extend the dash and reveal the 16 px insertion mark without shifting the text. Keep the mark visible on touch devices and always show the check for an existing line. Let each full request use the available line width and keep each number with its unit on screen. Use ordinary spaces in the draft. Expose group names and insertion actions to assistive technology without visible headings or secondary captions. Show design examples for a blank project and circuit questions when there are schematic parts or board footprints. With draft text or pending attachments, offer refinements instead. Append each on its own line, preserving existing text and attachments. An exact line already present shows a check and only refocuses the draft. Disable additions beyond 16,000 characters. Activation focuses the end of the draft without sending. Composition and key code 229 block activation, and pointer attempts during composition keep input focus. Activating Send, Queue, Steer or Stop returns focus to that composer before dispatch, without scrolling the conversation or changing a retained draft selection. A newly opened dialog or navigation keeps its own focus, and later streaming/completion never replays the focus request. Pointer actions during composition keep the input focused and cannot submit or stop. User bubbles fit right-aligned neutral accent-strong surfaces with default on-accent text and literal line breaks. Messages taller than six rendered lines initially show a six-line preview with Show more / Show less; shorter messages omit that control. Measure actual wrapping as panel width and typography change. Each mounted message retains its expanded choice through conversation hiding, independently of other messages and outside recovery. Expansion preserves literal text and attachments. Collapsing through the focused toggle reveals the complete six-line summary within that conversation when it fits, or the surviving Show more control in a shorter viewport, with a small inset against pixel rounding. Retain its focus and manual reading pause without moving the editor/page. A hidden conversation or a newer focus choice cancels this reveal; background collapses do not reposition the viewport. Enter and Space toggle it behind composition and key code 229 guards; if reflow removes a focused toggle, return focus to its message without scrolling. Assistant replies show the provider logo and name above the tool activity and reply body. Reply text streams directly without a redundant receiving status. The Agent header leads with the logo. Elapsed time follows the provider name on its text baseline during generation and after completion, cancellation or failure. Omit Worked for prefixes and percentages. Failed replies show Run failed after the elapsed time with a soft error tint. On a work disclosure, include Run failed in its accessible description alongside any tool issues. Scrolling up, including a small movement near the bottom, or selecting text within the current conversation pauses following. Manually opening or closing transcript disclosures, expanding a user message, wrapping code or interacting with bounded reading areas pauses following before layout changes. Keyboard and wheel scrolling inside work, tool previews, diagnostics, code and formulas keep the outer conversation at its reading position. Clearing a selection or layout clamping after a collapse cannot resume a manual reading pause. Latest messages explicitly returns to the bottom and resumes following, focusing the current composer before its floating control disappears without changing the retained draft/caret/selection or moving the editor; deliberate outer-conversation scrolling back to the bottom also resumes. If that scrolling removes a focused Latest control, return focus to the surviving composer without changing its caret/selection; hidden conversations and newer focus choices remain untouched. Automatic completion and programmatic focus restoration preserve the current reading state. IME composition and key code 229 cannot activate the reading controls through keyboard input. Selections outside that conversation, including the composer and right editor, cannot pause its stream. Selection observation remains active-conversation-only and retains no selected text. Conversation viewport resizing, including composer growth, and delayed content layout, including Markdown and disclosure changes, keep the latest output visible only while following; they preserve an existing reading position otherwise. Latest messages is an icon-only button with an accessible name. Keep the down arrow visible in every state. While the Agent is working, add three dots beside the arrow in a pill and describe the running state. It floats from a zero-size sticky anchor inside the native transcript scroll container. The button uses a thin border and muted icon at rest. Scrolling and later transcript growth reveal it when the last transcript entry extends at least 160 CSS pixels below the viewport. An explicit reading action such as opening a disclosure can reveal it sooner while content extends below the viewport. Text selection alone pauses following without revealing the button early. When the latest entry fits, hide the button and retain the reading pause. Measure message content independently of bottom padding, review clearance and the transcript minimum height. If the bottom position would cover selected text, raise it to the nearest clear space within that viewport. When no space fits, temporarily hide it unless it holds keyboard focus. Clearing the selection restores the usual position. Its appearance/removal preserves the reading viewport and scroll range. The transcript reserves space for the sticky control and any review clearance within the viewport. Wheel input over it uses the native conversation scroll/overscroll path in either direction, including continued input after the control disappears at the end of a gesture. Keep the editor/page viewports, focus and selections unchanged. A pointer event already claimed by composer composition cannot release a manual reading pause.

Every live OpenPE query, execute and observe request retains a compact activity row, including Auto calls. Work history preserves first-arrival order among provider progress and reply text when snapshots or results update; unresolved reviews are presented separately. Default rows are 26 px with 2 px vertical padding and no gap between adjacent rows, growing with the caption font size. Each row shows the capability name and state. Use a magnifier for queries, an eye for observations and a wrench for commands. Completed and Applied use a small green completion mark with the full accessible state. Running, Needs review, Applying, Rejected, Call failed and Cancelled retain visible labels. A completed or applied call with a delivery failure shows Delivery failed and retains the execution outcome in its accessible description. Omit repeated transport names and per-tool timers. Every tool batch starts folded in live and completed work. Its summary shows the tool-list icon, call count, status and trailing chevron. Expanding it reveals each call in chronological order under an inset rule. Both the batch summary and the individual call use the same height, insets and control positions. Show a completion mark when all calls in the batch succeeded. Running tool icons use the profile accent. Running and applying calls show a circular spinner in the profile accent in the status slot. A new call entering visible live work shows at least one full spin in the group summary even when its result arrives immediately. An expanded live batch also shows the spinner on the individual call. Text and accessible state reflect the actual result as soon as it arrives. Reduced motion keeps the icons static. Long names fit on one line with an ellipsis and retain their full text on hover. The batch and individual tools share label typography and color. The batch status shows a warning icon for call or result delivery errors. Its tooltip and accessible text give the separate counts. Execution and delivery count independently when both fail on the same call. Rejected and cancelled calls retain their own row states. During generation, each tool row retains its details and keyboard focus as calls accumulate. A new entry in completed history folds previously expanded history and returns focus inside the folding group to its summary. One activation expands the full batch in chronological order within the transcript. Tab moves directly from the summary to the first call. IME composition and key code 229 cannot toggle the history. Expand a call to inspect Arguments and Results. JSON appears as key/value rows with indented nested fields. Plain text and previews cut within JSON display in the same bounded reading area. Previews retain their 6,000-character bound. Arguments and Results each use a single heading with an inline information icon and Preview truncated when the displayed preview is incomplete. Arguments and Results omit the repeated operation name while their reading areas retain it in accessible labels. Truncated review arguments display the complete captured command in the Arguments reader while the capture is retained. Pending and applying reviews always retain their captures. Older settled captures can be released to admit new reviews while their bounded previews remain in history. Pending review cards and applying commands stay outside both Work details and tool-history disclosures, after the latest reply, even when later tools run or the turn completes. Pending and applying cards show the operation description captured from validated command discovery as plain, wrapping text outside the parameter disclosure. Show pending and applying reviews on a bordered surface with visible Reject and Apply text buttons outside the tool-row disclosure. Use the error text colour for failed calls, delivery errors and issue totals. A pending review never looks completed. During Apply, keep both action positions, label Apply as Applying and mark both actions unavailable without removing the focused button; repeated activation has no effect. When a focused review resolves, focus the next pending Apply in the same reply or its completed process header, falling back to the composer for an unfinished reply without a header. Other focus choices and hidden conversations stay untouched, and reveal does not replay restoration. Settled rows return to compact history without repeating the description. Resolved reviews return to their chronological tool history. Delivery failures remain separate from the host execution outcome. Activity is transient presentation retained with the mounted conversation, outside recovery, provider history, native design and undo. Retain at most 256 rows per conversation, pruning oldest settled rows while preserving pending reviews and in-flight calls. Never retain bridge tokens in activity. Keep message spacing tight and show the selected model in the composer, without repeating it under every reply.

Retained command reviews supply a compact pending-action count and Review button on a softly accent-tinted strip above the composer, sharing its centered readable width. Count only pending cards in this conversation; applying and settled actions leave the count. Review focuses the first pending Apply and reveals its card inside the conversation, or the action row when a tall card cannot fit. Pause following and reserve bottom scroll space so the floating Latest control cannot cover Apply/Reject. Navigation preserves the current composer draft/selection and the editor/page viewports; it never executes, rejects or prepares a command, changes permissions or grants availability. Fenced proposals retain their existing reply Apply controls. If a focused entry disappears after its final pending card resolves, return focus to the surviving composer; hidden conversations and newer focus choices cannot restore or replay it. Composition and key code 229 cannot activate Review, Apply, Reject or Latest. Pointer attempts during composition keep input focus. Require a fresh activation after navigation so a held key cannot approve or reject an action.

During generation, the Agent header becomes a Thinking process disclosure when work appears. It starts expanded, with a chevron showing its state. It groups provider-supplied thinking summaries, intermediate reply text and tool batches in chronological order. Collapsing keeps receiving work and hides its controls while folded. A deliberate toggle pauses following and respects IME composition. Live work starts expanded and scrolls with the conversation. The start of each answer section folds the process with a gradual fade that overlaps the answer entrance. The header can reopen it while that answer streams. A new work section starts expanded. Each new visible answer section enters with a soft fade and small rise. While text streams, fade only the newest appended prose block, keeping the previous text and the line being extended stable. Revealing a conversation shows updates received while hidden without replaying the entrance. Completion, including Stop, fades the live work into one collapsed disclosure while the finished header settles with a soft fade. Reply and work motion follow the shared appearance preference. If the live header or the disappearing process contained keyboard focus, move it to the completed Agent header without scrolling; drafts, other conversations and hidden panels retain their focus. Revealing a completed turn never replays that focus request. The completed Agent header keeps the logo, provider name and elapsed time together on the left. The work disclosure chevron follows the header text. It turns down when the work is expanded. The header is the only disclosure row. Tool counts remain only on the individual tool-group disclosures. The entire header, including the timer, remains clickable and keyboard accessible with the Work details accessible name and a visible focus outline. Missing timing omits the time without inventing a duration. Replies without process history use a static header. Completed work starts collapsed. When its retained tool batches include execution or result delivery errors, the header shows a muted Tool issues count at the right edge, with a tooltip and accessible description separating the two kinds. Start the completed work disclosure and its tool batches folded, and retain focus on the activated summary. Pending reviews remain directly actionable outside the disclosure. Tool results do not override a user's disclosure choice.

In Workbench, a quiet pill aligned to the left below the Agent header places a circular spinner in the profile accent before the current status during context preparation, service connection and model activity when a running tool is not visible. Keep the spinner and status on one line for every Agent. Omit trailing ellipses from the source text. When the label exceeds the available width, truncate it with an ellipsis and show the full label on hover. The running status pill slides right into place on entry and slides left while fading when the status clears. A departing pill leaves the accessibility tree immediately. Use the actual provider status when available. Retire model status when visible reply text arrives, and prioritize outstanding question status. Raw KiCad identifies replies by logo and name and shows the response status below its messages.

Outstanding unanswered questions show a static question icon and Waiting for your answer below the transcript. If all outstanding questions are being submitted, show the Signal E scan and Sending answers. Delivery failure returns to waiting and retains answers. Success, native cancellation, completion and Stop dismiss the question status when no requests remain. Completion and Stop retain elapsed time in the Agent header.

Assistant replies, intermediate text and execution/delivery diagnostics use neutral text colours even when a turn fails. A response error shows a compact, initially folded summary of at most two lines below any partial reply. A model connection reset uses a readable connection message. Expand the summary to inspect the literal response diagnostic. The full diagnostic stays outside the keyboard order while folded. Tool error and Result delivery error appear inside the affected call’s disclosure above its arguments. The closed row summarizes the call or delivery status. Each diagnostic preserves literal multiline text in a focusable contained reader capped at 240 px or 35% of viewport height. Short diagnostics keep their natural height. Wrap long identifiers without widening the conversation, preserve blank lines and electrical symbols, and render markup literally. Diagnostic keyboard/wheel reading pauses following and stays within its own region at boundaries. Expanded completed work has a quiet inset rule. Work details containing tool calls expand in the transcript. Work details containing only text keep a scrolling height capped at 360 px or 45% of the viewport. Work details content and each Work note provide keyboard reading targets. Scrollable readers use the shared quiet focus fill and native keyboard scrolling contained at their boundaries. Running prose has no extra reading-region tab stops; collapsed or hidden work keeps its retained targets outside keyboard navigation. The latest reply text after the last retained activity stays outside the disclosure; replies without activity need no disclosure. Sanitize the complete reply before splitting presentation, keeping reserved title/proposal metadata hidden. Ordering anchors are transient, retained only for live process/tool records and excluded from recovery and provider history. Progress is bounded to 128 blocks per mounted conversation and 128,000 characters per block, with explicit truncation; it never supplies a fabricated reasoning transcript.

Native details elements own completed-work and tool-history expansion. Browser-originated toggles and coalesced rapid changes update the retained presentation from the element's current state; the next pointer or keyboard activation responds to that actual state without an extra click. Completed work, folded tool history and individual tool details mount their bodies on first expansion, including a native opening. Summary activation prepares the first body before the next keyboard action, so immediate Enter then Tab reaches its first focusable control; native openings retain the toggle-driven mount. Manual collapse keeps a visited body mounted and lets the native disclosure hide its controls from pointer, accessibility and keyboard navigation. Reopening retains nested tool disclosures, code-wrap choices and independent scroll positions; hidden bodies never overwrite their viewport with zero-size measurements. New entries in completed tool history fold their batch before paint, preserving the summary and inspected tool details; an older queued native toggle cannot reopen that fold. Automatic turn completion creates a fresh collapsed work disclosure. These choices are transient mounted-conversation presentation, outside recovery, design data and undo.

All runnable harnesses show pending questions in a shared panel directly above the active conversation composer. Keep the transcript, current composer draft and Stop control accessible. The question panel uses composer-aligned gutters, a bounded reading area, and a footer that stays visible while a long question scrolls. Multiple pending requests scroll within the panel. Use the original headings and question wording, numbered headings and progress for batches, and full-row radio or checkbox targets with neutral hover and selected fills. Keep supporting detail and option descriptions visible. The custom field uses Custom answer or Your answer as its placeholder and has an accessible label. Preserve the transcript reading offset, the composer draft and independent editor viewports while the user interacts with the panel. Question prompts serve as the visible legends, retain literal line breaks and wrap long identifiers within the card. They use 13 px at default typography with a 12 px floor. In batches, align the question number with the first prompt line. Submitted question text uses the same wrapping and line-break preservation inside the bounded receipt. Custom answers use a labelled field starting at 36 px, growing with multiline or wrapped text up to 220 px or 30% of viewport height before scrolling internally. Shorter drafts shrink again; panel width and typography changes preserve text, focus and selection. Retain vertical resizing within the same height cap. Enter and Shift+Enter insert line breaks without submitting. Ctrl+Enter or Command+Enter within an active, fully answered card invokes Continue through the same submission path. The shortcut preserves input while the card is incomplete, hidden, closed, composing or already sending, and repeated keys cannot deliver again. Show a brief selection hint below each pending choice prompt and associate it with the question group. Typing a single-choice alternative clears its selected option. Multiple selections and a custom answer can be combined. Keep the transcript scroll offset while the answer field has focus and background reply text grows. A soft rule separates the question content from Continue and the answered count for batches. While a batch is incomplete, a crosshair beside the count focuses its first unanswered question and reveals it in the question panel. It cannot change a choice or submit. Remove it once all questions have answers. Show Sending once on the pending submission button. Never preselect or automatically submit an answer. Continue requires an explicit answer to every question, synchronously claims one pending submission even when submit events repeat before a render, and resumes the originating run. Successful delivery keeps that card claimed; retryable failure releases it for an explicit retry. Retain answers/drafts through retryable delivery failures and session navigation. Successful delivery replaces the form with a folded receipt. In Workbench, answered and closed questions sit under Question in the originating Agent’s thinking disclosure. Question uses the same compact disclosure layout as tool calls, with a question bubble on the left and a completion mark before the chevron after successful delivery. Raw KiCad keeps the receipts in its transcript. Expanding an answered question shows the complete literal questions and answers in a focusable Submitted answers region capped at 360 px or 45% of viewport height. List multiple answers to one question as separate bullets, preserving embedded commas and line breaks. Long receipts scroll internally and retain their position when closed and reopened; short receipts keep their natural height. Receipt scrolling shares the transcript reading-pause behaviour. A retryable failure returns keyboard focus to Continue. A successful delivery returns focus to the composer and retains the receipt on the originating turn. A focus choice outside the sending form cancels that restoration. Hidden conversations do not restore or replay focus on reveal. Stop or native cancellation closes the pending question and rejects late submissions. Closed questions remain folded in the originating turn. Raw KiCad labels those disclosures with the question text. Expanded content shows the original prompts and choices, with selected choices retained and any custom drafts in focusable read-only textareas. The archived reader contains scrolling. Users can select and scroll retained literal text with the keyboard; typing, stale change events and form submission cannot edit or deliver it. Native completion uses the same closed presentation. Native question requests cannot grant tool permissions. IME composition, including 229, cannot submit or toggle disclosures. While an answer is composing, pointer Continue attempts preserve the field focus, literal text and selection without initiating delivery. Continue also blocks Enter/Space activation when the card still tracks composition or the native key carries composition/229, including a late confirmation after compositionend; textarea candidate input keeps its normal composition behavior. Use shared theme/focus/field tokens and wrap at narrow widths or larger typography. Questions and progress remain transient conversation presentation. Cursor uses the same question cards.

Design edits made through Agent tools use the same project and schematic file unsaved indicators as manual edits.

After a Workbench turn ends, show **Changes applied this turn** below the reply
only if at least one tool command changed the design. Include the count and
one row per command in application order. Each row names the operation and its
target. Use the same unit suffix as the canvas and sent references for schematic
symbols and their fields. Distinguish assigning a footprint from clearing it.
Start with up to five rows expanded and longer lists folded. Keep the reader's disclosure
choice when later approvals append to the original reply.
The list records past applications, including edits made before Stop or failure.
Subsequent edits and editor Undo can change the design. Keep Undo in the editor.

Click a row or press Enter or Space to locate its target in Schematic, Layout
or Assembly. For a group, name the first changed object and count the others.
Locate the first surviving recorded object. If a longer group has no recorded
match, say that other members may remain. A change row follows a symbol into
an extracted sheet and keeps the eligible selection with Properties dismissed.
A sent reference stays tied to its original sheet and reports a missing target
if the symbol has moved to another sheet. Report a removed field as missing
even if its symbol remains. A board net opens Nets, clears the search and
highlights its row even without copper. Fit the net's routing in the viewport
or center a connected pad. Fit board graphics and zones to their current
extent. Use the drawn arc for its coordinates and zoom. Select footprint text
independently of its owner. A pad link inspects just that pad, respecting the
Pads filter, visible layers and both pad and footprint locks. Whole-sheet,
board and project operations open their sheet, board or root schematic.

Keep visibility and selection filters intact. The activated row reports
missing objects, blocked navigation and Assembly loading. Label the notice
**Last attempt** until another attempt in that list replaces or clears it.
Neither sent references nor change rows apply Source drafts or discard
Properties edits. Check Layout and Assembly Properties before switching
views and again on arrival. Include retained fields in collapsed
or hidden panels. If switching views would interrupt a pending Layout edit,
keep the current view and let the user wait or cancel the edit in Layout.
Once the editor accepts a change link, clear the previous Rule marker.
In the same view, keep the report open so the user can select the finding
again. Hiding the conversation or switching sessions preserves the current
selection and any Properties draft started after following the link.
Hidden conversations and composition, including key code 229, cannot activate
rows or toggle the list. See [Core](docs/CORE.md#agent-transport-and-review)
for attribution and retention.

Sent user messages offer Edit, including annotation-only messages. Allow the pencil control to sit beside a plain bubble when it fits and below the message otherwise. Reveal it on hover or keyboard focus and keep it visible on touch devices. Reserve its space to keep the message in place. In the focused empty composer, an unmodified, non-repeated Up Arrow recalls the most recent sent user message in the current conversation. With the caret at the start of a recalled draft, Up Arrow moves to the previous message and places the caret at its start. With the caret at the end, Down Arrow moves to the next message and places the caret at its end, or returns to an empty composer after the newest message. The initial recall places the caret at the end. Text or attachment edits and hiding the conversation end history navigation and retain the current draft. Selections and carets away from the relevant boundary retain native navigation. Edit restores the complete literal text and independent copies of the captured annotations into an empty composer, using its current Agent/model/effort/permission choices. Existing draft characters (including whitespace), pending attachments or input delivery make the action unavailable. Composition and key code 229 cannot activate it; a pointer attempt during composition keeps the composer focused. Restored captures retain their original identity, bytes and earlier-capture status rather than being refreshed. The Edit button places the caret at the restored draft end and reveals its tail. Caret restoration only scrolls within the composer. A newer focus choice or hidden conversation cancels deferred caret restoration. Editing leaves the original transcript, design and queue intact and sends nothing until an explicit composer action.

In Workbench, a failed or stopped turn shows Retry beside Edit on the original user message. Keep both icons visible while Retry is present. Retry starts a new turn with the original text and independent copies of all captured annotations and files, including attachment-only messages. It uses Send’s current Agent, resolved model, reasoning effort, permission mode, project context and conversation history. Recheck only the original message’s design references against the current project. Revalidate the attachments together and report any missing or invalid capture without sending a partial message. Keep the original turn, draft, selection and pending attachments intact. Return focus to the composer before dispatch.

Hide Retry while the conversation is hidden, suspended, running or dispatching queued messages. Retrying leaves a paused queue paused. Apply the same availability and file-reading checks as Send. Pointer, Enter and Space activation respect composition and key code 229. Repeated activation cannot start a second concurrent turn.

Escape in the message input invokes Stop for its running conversation and preserves the current draft; idle, repeated or modified Escape has no stop action. Escape in menus retains normal dismissal, and composition events including key code 229 cannot stop generation. Stop works before text and with an empty next draft, cancels only that session/capability work, preserves partial text/drafts and rejects late proposals. Stop clears the running pill and shows “Generation stopped” as plain status text below any partial reply. Successful completion alone exposes fenced Apply. Live review state reflects actual execution and actionable errors; reviews are transient.

Wide code blocks and block formulas show a subtle cue at each edge with more content in that direction. Each cue follows its own horizontal scroll position and fades at the edge of the available range. Fitting content shows no cues. Keep the scrollbar, keyboard scrolling and selection available throughout.

Block formulas retain local KaTeX layout and accessible MathML inside a focusable Formula region capped at 360 px or 45% of the viewport height. Wide or tall formulas scroll within that region without widening the conversation; arrow keys use the native scroll area. Surviving formula viewports retain their scroll positions through hidden updates. Inline formulas stay in the text flow.

Response tables keep native table semantics and Markdown column alignment. Size columns to their content within the reply width and wrap long cell content. Table rows take their natural height in the transcript. Find reveals table matches through the transcript scroll area. Streaming and hidden updates retain mounted tables.

While a visible reply grows, reuse completed top-level Markdown blocks. Resume parsing only across a blank line in the original text after a paragraph, heading, table or closed code or math fence. Keep adjacent blocks together, including a table header and its pending separator. Keep lists, quotations, indented code and footnotes with possible continuations until the next independent break. Preserve blank lines inside open code and formulas. A formula that spans paragraphs must appear only once. After a correction, resume at the last unchanged break before the edit.

Use earlier definitions when reading link and footnote references. A URL used as a reference label must point to the defined destination or stay plain text while unresolved. Some references may stay literal until the reply ends. Update resolved references when their definitions change and remove links to deleted targets. Keep independent tables and code between a reference and its definition in place. When the turn ends, including Stop or failure, render the complete retained text together so references resolve as they do in a reopened reply. Preserve surviving table, code and formula readers and their reading state through this final render.

Code blocks show a quiet language header (at most 32 characters, or Code for unlabelled blocks), a Wrap code toggle. The language control folds and reopens the mounted reader by pointer, Enter or Space, with composition guards. Folded numbered blocks show their line count. Wrap and Go to line require the open reader. Reopening restores the same wrap mode and scroll offsets within current bounds. Folding pauses transcript following, retains focus on the disclosure and keeps the hidden reader out of keyboard navigation. Blocks of 2–2,000 logical lines show a quiet line-number gutter that stays at the left during horizontal scrolling. Wrapped continuations keep their logical line number, and blank source lines count. Numbers are presentation only and stay outside selection and keyboard navigation. Larger blocks retain their unnumbered reader. Numbered blocks offer Go to line from the toolbar or Ctrl+G / Command+G with the code reader focused. Validate against the current logical line count. A successful jump highlights the target and focuses the reader, preserving horizontal position. Reveal the line within the code reader and, if needed, the conversation. Escape returns to the previous control. Hiding the reader dismisses the dialog. Composition cannot open or confirm it. Code starts unwrapped; wrapping visually breaks long lines and identifiers within the same bounded scroll area, without changing literal code, indentation or line breaks. Each mounted block retains its wrap choice through streamed updates and conversation hiding; other blocks remain independent. Wrapped and unwrapped modes retain separate scroll offsets within that mounted block. Returning to a mode restores its earlier viewport, with native clamping to the current content bounds. Hidden Wrap activations cannot change the mode or overwrite retained positions with zero-size measurements. These offsets are transient presentation, outside recovery and design data. The toggle supports pointer, Enter and Space, with composition and key code 229 guards. Inline code stays inline. Long code scrolls within a focusable block, capped at 360 px or 45% of viewport height, without widening the conversation. Focus anywhere in the Agent conversation, including code controls, cannot invoke design undo or schematic tool shortcuts. Explicit project Save remains available through its existing global handler; composition and key code 229 block that handler.

Lazy-load local Markdown/KaTeX at first visible assistant reply, including visible recovery; filtered plain text serves loading or initially hidden replies. Conversations hidden by session/project navigation, Home or a collapsed Agent panel keep receiving raw text, questions, tools and completion state while retaining already mounted Markdown without reparsing streamed updates. Newly mounted hidden text parts stay plain until revealed. Reveal consumes the latest raw text and preserves surviving code-block scroll state. Live display clocks stop ticking while hidden and recompute elapsed time from the original start when shown; provider execution, queues, capability gates, cancellation and final timing remain current and unchanged. Support bounded GFM/code/math with contained overflow. Parser-generated footnotes retain reference/return links and accessible descriptions scoped to each mounted Markdown section, including repeated references. Pointer or Enter navigation focuses the matching local note/reference and reveals it through the conversation reading areas, pausing following without changing the page fragment or scrolling the editor/page. Composition and key code 229 cannot activate these links. Authored relative/local links stay inactive. Reply links, Edit, Wrap code and transcript disclosures use their existing neutral hover fill for keyboard focus; focusable code, formula, tool-preview and answer reading areas use that fill to identify the keyboard scroll target. User text stays literal; disable raw HTML/remote images/unsafe links/KaTeX trust and preserve raw response/formula source.

### Project folder

A project can have one [project folder](docs/API.md#project-folder) that the Agent can search and read but never change. The first row of the composer then shows Reads, a folder icon and the folder's name. Keep the row on one line, shorten a long name with an ellipsis and show the full name on hover. The X at its end is named Stop using project folder. It gives the folder up at once, even while a turn runs, and returns focus to the composer with the draft intact. A folder that cannot be found keeps its row and adds Folder not found until it is back. The same place says Git not found, Git cannot read it or Ignored by Git while its files stay private for that reason, with the remedy on hover. Without a folder there is no row.

List the files the Agent read in a turn between the answer and its review cards, so they can be checked before Apply. The heading gives their number, such as **3 files read from the project folder**. Each row names a file and the places read: lines of text and Word documents, pages of a PDF, or a sheet and its rows. Join adjoining ranges, as in Lines 3–12, 40–42. Wrap long names inside the row. Start with up to five files expanded and longer lists folded.

Show the list when the turn ends, or together with the first change to review while the turn still runs. Count a read only when its result reached the Agent. Listing, searching, failed reads and claims in the reply add nothing, and a turn without a read has no list. Stop and failure keep the files read until then. The list stays with the mounted conversation, outside recovery and provider history.

Each listed place opens the file read-only in Source: text at its lines, a PDF at its page in the PDF viewer, and Word and Excel files as extracted text, where each line of a sheet is one row. Mark the cited lines and keep focus on the place that opened them. The file covers the project files in Source without joining their list. Its toolbar shows the file name before its folder, the full name on hover, and Show in file browser. It has no Apply, Save, draft or undo. Back returns to the previous view, and pending Source drafts stay as they were. Long lines wrap.

Check the folder, its rules and the file again on each opening, on return to the window and when the choice of folder changes. A changed file shows its current content under a note that the lines, pages or rows may have moved, and marks none. A file that is missing, ignored or private, or was read in a folder the project no longer uses, shows only the reason. Never show a file of the same name from another folder.

Composition, including key code 229, and a held key cannot give the folder up. Composition cannot toggle the list. Hidden conversations cannot activate either control or take focus when the row leaves.

## Schematic canvas

Wheel zoom in idle Select keeps the world point under the pointer fixed.
Within an unchanged viewport the sheet can follow a temporary compositor
transform, with its grid, hit areas and scale readout on the current pose.
Restore native SVG scale after 120 ms of rest or before picking, keyboard
edits, measuring for Fit or Find, and capturing a drawing. Active drags,
placement and wire tools use native camera updates throughout.

Fit frames visible schematic content, including rotated text and sheet
frames. A placement preview at the pointer, a highlight copy or a clipped
child thumbnail cannot enlarge the parent view. Space during label
placement recenters the drawing and keeps the placement tool active.

After a drag or arrow-key move, keep the exact submitted pose visible while
Core checks the candidate. A following ordinary click or key finishes that
move before its own action. Escape can discard a pending pose. A rejected
move restores the accepted sheet. Dirty indicators follow accepted edits.

### Sheet navigation

Home schematic thumbnails show the root sheet's blocks, pins and connecting
wires. Discovered Example cards read the same native root drawing as Recent
cards when visible. Both retain their current thumbnail and refresh when Home
or the project list refreshes.

**Place subsheet** shares the toolbar group with Wire and the electrical
markers. The empty frame follows the pointer on the schematic grid. Click to
place it and create the child file in one undo edit. Escape cancels placement.

The canvas selection menu offers **Create subsheet** when the selection contains
one or more components. It creates a numbered subsheet immediately at the
extracted drawing's original location or a nearby clear position. The frame
fits the extracted geometry and its pins can meet original branches on any
edge. New pins and their child ports use **Pin 1**, **Pin 2**, and so on. The
child ports leave space for visible wire leads.
Select a sheet block to edit its name and pins in the **Properties** dock.
Press **E** to reveal the dock and focus its fields.
The dock uses the component identity strip and shows the sheet filename.
**General** labels the sheet name **Reference** and shows pin names and
electrical types in two columns, with a delete action on each pin row. **Apply** commits
pending pin edits together and updates the matching ports. Pin deletion runs
immediately when no property edits are pending. The dock retains unapplied
values when hidden.
Pin captions can expand a free frame edge where nearby drawing geometry leaves
room. New pins are ready to wire on both sheets. The block menu shares **Move**, **Drag with connections**,
**Rotate selection**, both mirror actions and **Delete selection** with component
menus. **Highlight in Layout** and **Highlight in Assembly** select the linked
footprints from the whole subsheet branch when links exist.
[Core](docs/CORE.md#registered-capabilities) owns the edit and connection rules.

Sheet blocks use a solid gray outline with a light tint. Sheet pin markers,
child port outlines and their captions use a blue-gray blend of the note and
pin name colours. Both colours follow canvas brightness. Selection highlights
the frame.
Sheet titles use plain text at every hierarchy level. New names start centred
above the frame. The parent canvas and version comparison show an
inset, proportional thumbnail of the linked child drawing at low opacity.
Its crop follows the child symbols, nested sheet frames and annotations,
with wire bounds for drawings that contain only connections. Interface
markers and names stay on the main drawing. The thumbnail stays centred
in the frame, uses the accepted files for that view and clips to the block.
On the editing canvas, the thumbnail uses neutral grays at 30% opacity.
It appears when the inset has at least 24 × 16 CSS
pixels of space. The sheet frame, title and pins remain visible at smaller
scales. On the editing canvas, the thumbnail stays outside selection,
Find, Fit bounds and drawing PNG export. Left-aligned titles and side-pin captions
use the same inset. Titles and pin captions paint above the wires. Pin captions
align with their native attachment points.
The **Sheets** selection filter starts checked. Select and drag the sheet by
its frame through the ordinary component drag gesture.
During a connected drag or pickup, a sheet position that would alter existing
connections shows the blocked cursor and holds the validated position nearest
the pointer along the movement. Release or confirm to commit the displayed
position in one undo edit. Escape cancels the gesture.
Arrow nudges also leave the drawing unchanged when the move is blocked.
The name is a separate text target when **Sheets** and **Text** are checked.
Select and drag it using the same gesture as a component field. Its guide connects
the rendered name to the centre of the frame. A marquee can pick the name independently.
Containment accepts a complete frame or caption. Crossing accepts a touch.
Selected and keyboard-focused frames use the component
selection colour and symbol stroke width. The highlight stays outside drawing
PNG export. Sheet blocks share component selection commands.
Each selectable sheet has invisible resize targets along its four edges and
corners, with direction-specific cursors. Drag an edge to change one dimension,
or drag a corner to change both. The drag selects the sheet and keeps the
opposite edges fixed. Dragging snaps size changes to the schematic grid. The
frame stops at the limits imposed by its pins and surrounding connections,
and a corner can continue along the available axis. The preview shows parent
pins and their connected wires as they move. Release accepts the displayed
size as one undo edit. Escape or lost pointer capture cancels it.
Sheet **Properties** shows the delete action at the right of the tabs.
**Add pin** uses the shared add-field action and creates and selects a new input.
Press a parent pin's square or name to select the pin. Its solid square sits
above the attached wire. The square and caption
use the component selection colour. **Properties** shows the selected pin's
name and type in the **General** tab. Apply updates the parent pin and its
matching child port together.
Inside the child sheet, click or box-select a port to highlight its marker
and name. Drag the selected marker or caption like a component to reposition
the port. Dragging, M, G and arrow nudges carry the attached wires and preserve
fixed contacts. The **Labels** filter controls both child ports and parent pins.
**Sheets** controls the sheet block.
The pin target stays available in Interaction and connected drag, including
while Simulation is open. Drag it, press M or G, or use its **Move** action
to reposition it on the nearest frame edge with grid snapping. When dragged by its
square or name, the pin follows the pointer displacement from its original attachment.
The caption turns to
face into the frame. The preview carries attached wires throughout the drag.
Attached parent wires leave the new edge toward the
outside, follow the exterior of the frame and rejoin the existing route. Release
accepts one undo edit. Escape or lost pointer capture cancels the move.
Double-click a block in Interaction to open it. A focused block accepts Enter
or Space.
Only child sheets show a path below the Schematic toolbar. A single row
matches the toolbar height. Click an ancestor to return to its sheet.
**View → Sheet hierarchy** lists the project's sheets with ancestor names for
nested sheets. The menu and breadcrumb display the root sheet as **Home**.
Long breadcrumb paths use the available width and retain their full hover text.
Navigation focuses the destination canvas so Space fits that sheet immediately,
including its visible sheet frames and headings. Navigation retains each visited
sheet's camera, cancels provisional tools and
changes no native files or undo state. Pending Source, Properties drafts,
overlays, project close and IME composition gate sheet changes.

### Drawing organization

New Agent drawings and requested redraws use compact functional blocks with
left-to-right power/signal flow. Series pins align along the main path, shunt
parts align in nearby columns, and bypass/bootstrap/feedback parts sit beside
the pins or taps they serve. Keep local wires short and orthogonal, place upright
Reference/Value fields in clear aligned positions, and use whitespace to separate
functional blocks. Labels name wired nets, power notation,
interfaces and intentional distant links; repeated pin-label islands are not the
default drawing style. Imported drawings retain their appearance for value-only
changes. The fixed [Agent drafting guidance](server/schematic-drafting.mjs) owns
the workflow; [drafting observations and wire batches](docs/API.md#schematic-and-component-capabilities)
provide exact anchors and review evidence through the shared Core. Readability
advice is separate from electrical rule and simulation results.

### Geometry and paint

Use an infinite millimetre canvas with 1.27 mm snap. Native Save retains loaded paper records; editor/generated content and standalone export omit paper controls. New symbols use validated catalog geometry; loaded embedded units/fields remain authoritative. Hit transformed body/pins/fields independently. Keep reference/value upright outside bodies and honor imported positions.

Examples use measured text layout without electrical/pinned-source changes. Preserve aligned virtual-source/load anchors. Voltage-source circles gain a renderer-only upright V. Physical/virtual follows assigned nonblank Footprint independently of simulation metadata. Ground, power and no-connect symbols stay neutral. Use the shared [drawing and data colours](#drawing-and-data-colours) for the rest of the drawing.

Schematic selection is blue for neutral symbols/markers/notes and stronger brightness-aware contrast for coloured geometry, retaining widths/fills/note opacity without halos. Fields select independently. Pin hit targets stay invisible in every tool; native symbol circles and solid junction dots retain their original geometry. Layout/Assembly retain hue and change contrast. Selection never exports.

### Real and Virtual sections

Schematic always displays the complete sheet subject to object and net visibility.
Real and Virtual describe [native board inclusion](docs/FORMAT.md#document-ownership).
Both groups use the same selection, wire, probe and Fit rules. New GUI placements
request board inclusion. A component without an assigned Footprint remains Virtual.
Model binding and simulation tags are independent of board inclusion.

### Selection and edits

A left-to-right marquee selects objects it fully contains. A right-to-left marquee selects objects it touches. Shift adds, Ctrl/Cmd toggles, and Ctrl/Cmd+Shift subtracts. Select all respects visibility without redundant owner-field selections. Cancellation retains prior selection.

Focused bindings remain V select, H pan, W wire, A add, M move, G connected drag, R/Shift+R rotate, pickup X/Y mirror, Delete, Space Fit and standard undo/save/open. Never show hints. Inputs/modals/composition/pending Source block conflicting actions; right/middle camera navigation remains available during pickup.

The electrical marker menu uses a local label, flag and crossed pin for its three choices. Its trigger shows the active marker and reopening the menu selects that item. Layout distinguishes a bent track between pads from a drilled via. Assembly uses a bevel and a round corner for the direct Chamfer and Fillet buttons.

When placing a net label or global label, the label artwork follows the pointer
at the snapped placement position in a translucent preview. The no-connect tool
previews its cross at eligible component pins. Click to place the marker.
The **Power and ground** toolbar button opens the component chooser with the
KiCad power library selected.

Wire stroke is 0.28 mm and square-ended. Selection paints a solid stroke at the same width above adjacent wires, with a small rounded square at each endpoint. At a junction the selection colour fills the existing dot. Drawing export uses the base stroke. Continuous routing supports bends/posture reversal/Enter/double-click. Enter includes live head once. Escape cancels draft while retaining Wire; next idle Escape returns Interaction, with held repeats ignored between stages. Shift suspends attraction but retains grid/exact joins, updating stationary previews. Deliberate joins split; crossings do not connect. Junction simplification is presentation only.

When placing a symbol or dragging it directly, nearby visible pin tips snap into exact contact, including off-grid pins. Touching pin tips connect at the landing position. Direct drag and G stretch that contact into schematic wire when the pins move apart.

Direct component/label/wire drag and arrows preserve attached connections, branches, labels/no-connects and UUIDs, including collapsed leads. M leaves unselected wires; G retains connections. Selection precedes hover. Rotation/mirror/arrows stay inside one preview, committed with its generated IDs by click/Enter. Blocked poses cannot commit old previews; valid retries work. Menu pickups start at original pose and immediate Enter stays clean. Deactivation/replacement/layer changes/lost capture cancel stale gestures.

Selecting a native annotation, rectangle, polyline or text box opens its fields directly in Properties. Double-click, E and the canvas Properties action reveal the same dock. Annotations offer multiline text, position and text size. Rectangles and polylines offer position, dimensions, line style and line width. Text boxes offer both sets of fields. An axis with zero polyline extent retains that dimension. Leaving a text or quantity field commits a valid change as one undo edit. Enter in a quantity field and Ctrl/Cmd+Enter in text commit the focused change. Enter in text inserts a line break. Choosing a line style commits it immediately. Escape clears the focused draft. Hiding the dock or selecting another object retains pending draft values for that object. Select outlines by their edges and text boxes by their edges or text. Selection follows Notes visibility and the Text selection filter.

Plain annotations start with the Text field. Rectangles, polylines and text boxes start with a semibold object heading. Show Text, Text size, Line style and Stroke thickness in standalone rows where applicable. For rectangles, polylines and text boxes, put Width and Height in one two-column row. All notes end with a two-column X and Y row. Use the small UI text size for headings, labels, values and units.

Delete through keyboard/Properties/Agent removes attached leads/orphans to surviving pins/shared branches, preserving trunks/crossings. Copies get fresh IDs/references. [Core](docs/CORE.md) owns transaction guarantees.

### Visibility, grid and export

The main Schematic and Layout views share the [2D drawing engine](docs/ARCHITECTURE.md#shared-2d-drawing).
Schematic draws wires, junctions, symbol bodies and pin strokes at the same
world coordinates as their selection targets. Text, pin decorations, dashed
curves, edit handles and annotation outlines retain their vector geometry.
Switching graphics backends preserves the camera, selection, layer visibility,
grid, theme and pending edits.

Visualization opens on Objects beside Nets and Tags. The Objects tab controls References, Pin names, Pin numbers, Values and Notes with swatches. Hidden text leaves hit/selection/snapping/Fit bounds. Other fields/model names/mappings default hidden; standalone Sim.Params follows Values without duplicated resolved Value.

In Schematic, **Nets** searches the project's schematic connections by name.
Select one row to highlight the entire net on each sheet as you visit it.
Keep the original wire widths and colors of wires, junctions, labels and
connected symbols. As in Layout, fade unrelated connections and components
to 20% opacity. Ordinary selection keeps its own emphasis.
Select the same row again or use Clear net highlight to remove the highlight.
Changing the sheet set clears the net choice. Nets works without a PCB.
The eye beside a schematic net controls its wires, junctions and labels.
Hidden connections leave drawing, selection, snapping and Fit bounds.
The eye leaves the component symbols and active highlight choice intact.
This filter stays in the mounted view until the project changes. Shared net
names follow board order. Other schematic names follow in alphabetical order.
In Schematic, Layout and Assembly, right-click a net or press Shift+F10 to
open **Delete net**. Keep the original display colors. Show the affected
schematic and PCB connections in a review below search. Focus Cancel and
allow Escape to dismiss it. Enable Delete only for a valid current preview.
The [whole edit](docs/CORE.md#net-deletion) takes one undo step.

**Tags** emphasizes the wire paths between pins of distinct tagged components.
Physical paths stop at the relevant contacts, including those inside longer
wires. No extra lines appear between remote labels. Both modes preserve the
existing selection and omit inspection colors and dimming from image exports.

With Pin numbers enabled, every visible component pin shows its assigned number
even when the library hides numbers or sets their font size to zero. Electrical
markers retain library visibility. Numbers sit above horizontal pins and to the
left of vertical pins after rotation and mirroring. Visible pin names follow
the pin into the symbol. Vertical names read from bottom to top. A mirrored
symbol retains readable lettering. Net labels show unframed text and a
connection dot in the editor, placement preview and version comparison.
Global labels mask the wire behind the text. A 180° label extends to the
left of its anchor with upright text. Native label shapes remain intact.

The Schematic filters use single-line labels for All, Symbols, Wires, Labels,
Text and Sheets. Symbols includes no-connect markers, Wires includes junctions
and Text includes fields. All shows a mixed state when only some categories are
enabled. Right-click a filter to isolate its category while keeping the drawing
visible. With Simulation open, Interaction can move parameter text and explicit
Sim.Params inspection opens Properties for editing. Field drag shows a dashed
owner guide only during the gesture.

Display grid is 0.5/1/2/5/10 mm or Off, default 0.5 mm. Schematic snapping stays at 1.27 mm. All display settings remain outside native/undo/dirty state.

Schematic, Layout and Assembly have no floating zoom controls or percentage readout; wheel zoom, canvas-menu zoom/Fit and keyboard Fit remain available. Export image belongs to the idle empty-canvas context menu in all three views. A stationary right click opens shared, viewport-bounded commands; right dragging keeps camera navigation and never opens the menu. The keyboard context-menu action uses the focused canvas; composition cannot open or activate commands. Menus close on outside interaction, resize, trigger-ancestor scrolling, deactivation or document replacement and return focus on dismissal. Neighbouring-panel scrolling retains the menu. Commands reuse current view selection/filter/Source/revision gates. With a selection, menus contain applicable object actions. Layout offers Fill all zones from a blank-canvas right click when the board has an enabled pour. Keyboard invocation offers it with an empty selection. Omit Clear selection; when deletion is available, Delete is the final command. Fit, zoom, view orientation, Export image and Select all appear only on an idle canvas without selection. During an edit, show only relevant tool commands and Cancel tool. Irrelevant object operations are omitted. Right-clicking an eligible Schematic or Layout object selects it unless it already belongs to the selection; blank-space and keyboard invocation retain selection. Schematic electrical objects offer connected Drag alongside ordinary edits; text, fields and markers expose their supported edits. [Layout](docs/LAYOUT.md#layout-tools-and-navigation) defines which actions apply to each selection. Footprint actions group Move, Drag, Rotate and Flip in that order when available. Lock, unlock, transforms and removal follow the selected object types. Assembly solid and edge selections reuse the existing Fillet, Chamfer, Boolean and solid-edit tools. Inspect and edit Properties in the dock. The empty Assembly canvas also offers Isometric and Top views. Destructive menu commands use the shared red style. PNG capture follows the view-specific bounds and rendering rules in [Layout](docs/LAYOUT.md#annotations-and-png-export).

The idle Schematic blank-canvas menu has a single **Agent** entry. Hover,
click or press Right to open its submenu. Choose **Organize schematic** or
**Assign tags** to reveal the optional prompt and **Run** within that submenu.
Each action retains its own draft while the submenu is open. Run or Enter
in the prompt applies the chosen action to the displayed root or child
sheet, with or without instructions. Escape returns to the parent menu
and clears the drafts. Left in the input moves the caret.
Progress and cancellation appear on the canvas. Accepted moves animate from
their previous positions and changed wires fade in. Reduced motion shows the
accepted drawing immediately. Assigned groups appear under Visualization → Tags.

## Properties and library choosers

The application header's mode switch exchanges Schematic with Symbol, Layout
with Footprint and Assembly with Model. Source opens Symbol. The drawing region
is named Draw component. Keep the conversation
and application header accessible and retain the underlying view. The drawing region slides in
from the right as the current editor slides left. Reverse the movement when
returning. Both surfaces move together inside the right-hand editor over
240 ms, keeping the canvas, labels and Properties dock at their normal sizes.
Reduced motion switches immediately. Focus the selected drawing tab on entry
and return focus to the header action on exit. Use the header action to open
the editor view paired with the current drawing tab. Escape after dismissing
active tools and menus returns to the underlying view.
The drawing header has Symbol, Footprint and Model tabs. At narrow widths,
collapse inactive labels to icons with hover titles and accessible names. The
tabs share the editor's label reveal and keyboard navigation. Symbol uses a broad IEC resistor outline
with two leads and no internal detail. Add component and the
empty schematic Properties panel share this icon. Its toolbar glyph is 19 px.
Footprint uses the chip package icon shared with Place footprint.
The main Layout mode retains the circuit-board icon. Model uses a single extruded L-shaped bracket shared with the component model chooser.
Drawing tools use icon buttons with accessible names and action-only hover
labels. Import drawing shows library spines with a magnifying glass. Pin shows an open
connection point and a lead meeting the symbol edge. All three drawings use a
separate drawing region and right Properties dock with the same Properties gutter
as the project editor. The dock has the shared Properties
header and empty state. Selecting geometry fills its fields without changing
the canvas bounds. Changing drawings uses a brief fade over the drawing area while the
header stays in place. The drawing workspace and its originating editor share
the right sidebar visibility and preferred width. When opened from Source,
drawing uses the Schematic width. Drag the shared gutter or use its resize
keys to change the width. Toggle right sidebar moves the dock and drawing
boundary together over 180 ms and keeps the property fields mounted when closed.
Window resizing follows the available width directly. Reduced motion makes
both switches immediate.
The dock narrows with the workspace so the canvas stays usable at smaller
widths. The mode bar aligns its right-hand controls to the width of the dock.
New drawing sits before the component name, followed by Save project, Place
and Toggle right sidebar. Actions have 30 px targets and 4 px gaps. Standard icons are 17 px.
New drawing uses a borderless plus icon with a New component tooltip and an 8 px
gap to the name field. It starts a clean component draft and confirms before
discarding pending changes. Save project uses the same action
as File → Save. Place uses a 19 px operational amplifier with a sharp-cornered
hollow down arrow over its lower-right edge. A transparent gap separates the
overlapping strokes. Place commits the current drawing and its companion assets
when needed and returns to Schematic. It retains other drafts for project Save. Placing an
already committed drawing returns without another edit. The status
row shows Placement when available at the left, using a datum mark framed by
four corner brackets. Live drawing coordinates sit at
the centre and the grid at the right. Match the main editor's coordinate and
grid treatment. Symbol, Footprint and Model share the Grid selector and
spacing of Schematic, Layout and Assembly respectively. All start at 0.5 mm
with default preferences. Off hides the dots or lines and keeps the current
snap step. Model reports the two coordinates of the active local workplane.
Schematic, Symbol, Layout and Footprint share the lower-left millimetre scale.
Model shares Assembly's three-axis ruler.
Each pair uses the same canvas insets. The rulers follow the current camera
scale and stay visible with the grid switched off.

Symbol, Footprint and Model share one outlined component name field without a
file suffix. Empty drafts show the next numbered name such as Comp1 or Comp2 and
save with that name when left blank. An imported drawing can supply the name.
An existing footprint retains its native library ID. Properties and
Visualization use the shared collapsible sections. Symbol uses Schematic role and pin label colours and
can show or hide graphics, pins, pin labels and the origin. Footprint shares the
Layout palette. Layers lists individual copper layers from the project stack
and native technical and user layers. Artwork can change layer in Properties.
Objects controls pads, pad numbers, drill holes and the origin. Pad visibility
also follows the visible layers on which the pad is rendered. Model places its
orientation presets in Views and uses Assembly colours for solids, edges and
footprint pad guides in Objects, alongside the shared reference plane. Visible
objects are eligible for picking and moving. Hiding an active selection clears
its highlight and Properties fields. The sidebar retains each drawing's
settings and expansion within the project, including after returning from Edit
project. These controls affect presentation only.

Model shows a finite XY reference plane 0.05 mm below its local mounting origin,
using Assembly's theme-aware surface, grid and colored X/Y lines. The plane is visible
by default, including in an empty draft. Grid Off hides its grid lines and keeps
the surface and X/Y lines visible. The Reference plane switch hides the full plane.
Side-on editing retains its orthogonal grid guide when Grid is on. The plane
stays anchored during pan and zoom and takes no part in picking or Fit bounds.

Each drawing starts blank. Import drawing is the first
toolbar action in Symbol and Footprint and stays available with the Properties
dock hidden. A vertical divider separates it from the drawing tools. It opens
the shared library chooser, starting with KiCad. Select
KiCad, NextPCB or JLCPCB to browse and preview a catalog drawing. Project
lists the existing symbols or footprints and searches by reference, value or
library name. Load drawing starts a new editable draft named from the catalog
entry or opens the selected project object for editing. The import action's
accessible description shows the current planar source. Importing a symbol opens its linked footprint and model
references in their drawing editors. Importing a footprint opens its model
references. Loading over an affected unapplied draft requires Replace draft.
Cancel or Escape retains the drawing and returns focus to the toolbar action.

The drawing toolbar uses the project toolbar height and stays available with
the right dock hidden. Switch between tabs while retaining each draft and its
local undo history. Switching cancels unfinished strokes. New symbol and footprint
drawings in the same session form one component. Project Save prepares pending
drawings and writes them with the project. Returning to the project editor
keeps pending drawing drafts for later Save. Cancelled or failed native Save
keeps accepted edits and unapplied drafts available for retry.

Opening Draw component from Assembly selects Model. Start drawing on the local
grid. Use Import drawing to load an unlocked footprint from Project for pad
guides and a model destination, or browse catalog packages with a verified model
preview. Imported STEP references keep their placement and appear beside the
editable solids. A new model uses the footprint drawn in the same session when
no project footprint was loaded. Project Save can create that footprint and
attach the generated STEP. Editing the saved model in the same session replaces
its slot. Use the same [sketch and extrusion workflow](#sketches-and-grid)
as Assembly for body profiles, cutouts, machining, edge treatments and Boolean
operations. Keep local draft history and omit project-only appearance and
footprint-link fields. Add boxes, cylinders or estimated pad contacts and
adjust the selected solid’s center,
dimensions and tilt. Boxes also rotate about Z. Bore sets the cylinder's
through-hole diameter and zero restores a solid cylinder. The Solid selector
reaches obscured bodies. Show its ordinal only when several solids exist.
Mirror a solid across X or Y, seat it on local Z = 0
or enter signed X/Y/Z spacing and a copy count under Linear array. A new link
can align the solid to a pad or its offset drill without changing Z.

The preview shows pad and drill outlines at the mounting plane. Top and
isometric views use XY for dragging and arrow keys, Front uses XZ and Right
uses YZ. Page Up and Page Down move along Z. Drag empty space to orbit,
use middle drag to pan and the wheel to zoom. Visualization shares Assembly’s
seven view presets and projection control. Objects separates imported models
from editable solids and footprint pads. On the Model canvas M measures in
the current 2D or 3D space. Escape cancels a drag. Project Save and Place
generate STEP on desktop. Browser development supports model drawing and preview.

Revert, Undo and Redo follow the other drawing tools on the left. Properties
offers rotation and a linear array for a selected pin or pad, or mirror, seat
and duplicate for a selected model solid. With the canvas
focused, Delete removes selected geometry as one local
undo edit. Plus and minus zoom, and Home or Space fits the drawing or model.
The drawing area extends to the footer divider without an extra bottom inset.
Recoverable drawing errors appear inside the frame without resizing the view.

Use the workbench Select menus, 30 px controls and control-size text for
labels, values and units. Keep gesture guidance and counts in accessible
descriptions. The inspector scrolls when space is limited. Model quick actions
appear above its geometry fields. Standalone fields use the
project Properties label and value columns with 4 px row gaps. Related X and Y
fields share a two-column row with labels above the controls. Model centers,
box dimensions, box rotations and array spacing use the shared three-column
layout. Narrow drawing docks stack paired fields in one column and put the
units below values in three-column groups. Linear array follows the selected
object's parameters. Quantities show up to six decimal places for precise input.

Symbol and Footprint use selection as the idle tool. Activate the current
drawing tool again or press Escape with no active stroke to return to selection.
Footprint and Model snap at the current grid spacing. They include 0.01,
0.05, 0.1 and 0.25 mm for precision work. A fine spacing outside the paired
view’s options applies for the current drawing session. Symbol snaps at 1.27 mm. Rectangle, Circle and Line accept a
drag or two clicks. Pin and Pad use one click. For a footprint Arc click
the start, a point on the sweep and the end. Select a graphic, pin or pad to drag
it or edit exact dimensions, pin electrical type, pad shape/drill or artwork
layer in the independently scrolling inspector. Pin shape and visibility,
circular pad diameter, round or slotted drills and their offsets are editable.
Footprint artwork exposes circle centers and radii, arc midpoints, Bézier
control points and fill for supported closed shapes. Linear array
copies a pin or pad at signed X/Y spacing with unused numbers. Mechanical holes
stay unnumbered. Duplicate or Ctrl/Cmd+D makes one copy at that spacing.
On the canvas, R turns the selected pin or pad counterclockwise by 90° and
arrow keys nudge a selection by one grid step. Each action has one local undo.
Placement coordinates are omitted from the initial form.
Once a new drawing has geometry, an optional Placement disclosure in the status row
allows changing the default destination coordinates; existing targets retain
their placement. Invalid placement drafts remain visible and block Apply.
The canvas and fixed action
footer remain accessible at narrow widths. Wheel zoom follows the pointer;
middle or right drag pans.
The viewport follows the canvas aspect ratio with uniform geometry scaling;
grid and origin axes cover its complete visible bounds. Resizing retains the
camera center and pixel scale and cancels any active pointer gesture. Grid dots
are centered at snap multiples and thin out only for display when zoomed out;
their screen size is capped, and origin axes retain a one-pixel stroke. Fit uses
both available dimensions. Fit/zoom cannot interrupt a held pointer gesture.
Navigation does not change the draft. Undo/Redo drawing and Ctrl/Cmd+Z/Y operate
on local geometry. Each drag creates one history entry. Committing a drawing
requires a nonempty, changed draft. Invalid fields and active gestures block
import or saving the affected draft. Canvas Enter finishes the current stroke
or places the draft. Escape cancels the current stroke, gesture,
tool or selection before dismissing the editor; in a field it restores the value
captured on focus. Text fields retain their own undo and editing keys.
Source, close and stale revisions block Apply while retaining the draft.
Refresh revision retries against unrelated project changes only while the
drawing target is unchanged. Composition, including key code 229, cannot apply
or dismiss it. Unsupported symbol geometry reports an error before replacing
the target. Unfinished Assembly tools and unapplied Assembly properties also block
opening this editor.

Schematic, Layout and Assembly Properties use the shared disclosure header and scrolling body. Across Schematic, Layout and Assembly, omit generic Geometry, Appearance, Dimensions and Bounds headings when field labels already identify the controls. Retain selected-object identity, useful axis groups and disclosure labels. Display units in quantity controls without repeating them in group headings or coordinate labels. Schematic components and Layout and Assembly objects share a right-aligned Properties action row above the fields. Place actions alongside the tabs when tabs are available. Assembly solid actions stay above the scrolling fields. Schematic labels, wires and text use the fixed bottom-right footer outside the scrolling fields. Layout offers Delete for selected footprints, tracks, vias, graphics, copper zones, rule areas, outline frames and multiple objects. Copper zones also expose a copper-coloured Fill/Refill paint-bucket icon immediately before Delete; hover titles and accessible labels identify both actions. The action is a 30 px transparent rounded target with a 16 px red trash icon, an error-tinted hover and native action label. The compact identity strip shows the resolved symbol or footprint library identifier once beside a 32 px preview. Reference and Value appear in two equal editable columns at the top of the General fields, with labels above their inputs; omit duplicate captions and library readouts. Preview geometry styles never apply to action icons. It retains the selected-object, Source, active-view and editing gates; collapsed sections disable it. Text-field and pad inspection omit the identity strip. Schematic net-name/shape rows use the shared inline field alignment; wire Length uses the shared readout row without extra top padding. When nothing is selected, name the selectable objects for that view. In Schematic and Layout annotation mode, explain how to return to inspection. A single wire selection explains how to open the length readout.

Reference/Value stay at the top below the identity strip in two equal columns with labels above their inputs, followed by resource assignments; fields use three shrinkable columns with compact names (76 px minimum), expanding values (2.5× the name's flexible share) and 30 px actions, with 4 px row/8 px column gaps. Omit the redundant Field/Value table heading. Names are quiet, values bordered, empty footprint Unassigned. Datasheet and Description use the small UI font; engineering values and footprint identifiers retain the technical font. Align Add field with the field names. Adding a row focuses its name without submitting it. Keep long primary values on one line with an ellipsis until focused. Schematic and Layout omit LCSC and MPN from property controls while retaining their native fields and Source text through other property edits. In Schematic, when the SPICE plugin is enabled, SPICE-tagged components with source parameters show a read-only Value (SPICE) input on General. The SPICE tab owns those parameters. Disabling or uninstalling the plugin hides that tab without clearing attributes. Retain native field identities and engineering units.

Schematic, Layout and Assembly Properties share 8 px vertical / 12 px horizontal insets, 4 px row gaps, 8 px column gaps and one 8 px gap between logical groups through the common Properties tokens. Group containers own spacing through gap; their children add no section margins or padding. Identity strips pair the 32 px preview with a semibold, control-size library identifier, without extra vertical padding. An 8 px gap separates the strip from the next group. Properties fields use a neutral tint and soft borders in both themes. Ordinary value fields occupy 64% of each row and shrink with the available pane width. Embedded resource browse buttons use a 52 px end area that grows with typography. Quantity fields use the shared unit trigger and content-sized unit menu. Keep identity, primary values, assignments and common dimensions visible. Keep component Reference/Value at the top. Place the remaining ordinary single-column fields next, then two-/three-column geometry groups at the end of the ordinary fields, followed by disclosures. DOM and keyboard focus order match this visual order. Component Properties opens General by default. Only Schematic offers the SPICE tab when the plugin is available. Properties tab rows stay visible when General is the only tab. Show the fields in each tab directly, without nested disclosures. The selected Properties tab shows its icon and name. Inactive tabs show their icons at rest and reveal their names on hover or keyboard focus. Solid Position and Rotation follow the ordinary fields inline. Keep this order when groups are expanded and in keyboard navigation. Upper actions follow the tabs in keyboard order and precede the fields. Component Datasheet, Description and custom fields remain visible below Footprint, Model and Side, followed by Add field and then X/Y/Rotation. There is no Fields heading or disclosure. Layout object tabs group pad corners, text style and dimension formatting/style. Pad Drill offset, Fabrication and Pad details are omitted from Properties; their native data stays preserved. Assembly solids open General with Geometry and Appearance beside it. Delete stays at the right edge of the tab row. Name takes the full value column. A small dot marks an uncommitted draft. Component Reference and Value use two equal columns at every dock width. Schematic, Layout and Assembly component X, Y and Rotation use three equal columns with labels above the quantity controls; their compact unit selectors retain a consistent width. Component, mechanical-footprint and Assembly solid groups share the same 8 px rhythm, including the transition to additional component fields or Placement. Grouped PCB coordinates, dimensions and selectors keep labels above controls. Choose columns by the meaning of the fields: tightly related triples such as X/Y/Rotation, model offset/rotation/scale XYZ and solid Length/Width/Height use three equal columns at every dock width, with 4 px gaps. Ordinary groups use two columns; an unpaired final field spans the full next row, including copper fill rules and three-toggle text styles. Four ordinary fields retain a balanced 2×2 layout, including via X/Y and Diameter/Drill. Three-column geometry quantities use the small UI text size for numeric values; other editable Properties values use the control text size. Labels use the small UI text size. At the default 300 px dock width and standard interface size, three-column quantities show the numeric input and unit side by side. At 285 px or less of available panel width, the unit stacks below the numeric input within the same outline. Larger interface text raises that threshold to 19 em when needed. Track endpoints, drawing coordinates and board bounds retain paired rows. Assembly solid dimensions follow the same two-/three-column sizing. Standalone selectors, material and opacity keep labels beside controls in compact single-column rows before the grouped fields. Retain readable numeric controls at narrower widths and allow long field captions to wrap. Within a selected pad, use X, Y, Rotation, Shape, Width, Height and Drill captions; text and dimension fields omit repeated object-type prefixes while retaining their complete accessible names. Multiline text and expandable field tables retain their useful structure. Assembly solid sections have no added insets. Open disclosures separate their 30 px summary from their body with a 4 px gap; adjacent fields inside use the same 4 px row spacing. Position and rotation use aligned three-column XYZ groups. Disclosures retain mounted drafts and use quiet 30 px summary rows without filled cards. Grouped coordinates and dimensions use shrinkable columns without a 112 px per-control minimum; standalone properties align labels beside controls. The two-column Reference/Value row stays first; Footprint and Model assignments and Side follow it, then the remaining ordinary fields and Add field before the three-column X/Y/Rotation row. Assembly solid Name and Footprint precede the sketch actions and grouped pose. Material, opacity and color share Appearance. Separate ordinary property groups and disclosures with spacing; retain quiet dividers for major groups, dock section headers, tab rows and Schematic object footers.

Schematic, Layout and Assembly use one Delete object button component. Upper action rows use a 30 px transparent target with a 16 px red trash icon. The fixed Schematic footer shows the Delete label with 12 px horizontal and 6 px vertical footer padding, a soft top divider and surface background. Delete is the rightmost action. Layout zone Fill precedes it. Solid Properties has no Apply button. Explicit modelling commands use named actions in their active tool. Assembly solid deletion uses the shared undoable `modelCad.remove` command and remains blocked by unapplied drafts; Assembly component deletion uses `layout.delete`, retaining copper and clearing its linked footprint assignment in the same undo edit. Read-only PCB surfaces and CAD subentities do not delete their parent implicitly. Reload appears only beside a stale-draft error for recovery. Read-only metadata uses plain 24 px minimum key/value rows, muted labels and tabular values, without separate filled or bordered cards. SPICE model metadata uses 4 px gaps, top-aligned labels occupying 24% of the row (64 px minimum), and left-aligned wrapping values in the remaining width. Numerical simulation parameters use editable fields with a wider label and right-aligned value. Enclose each value and its muted unit in one shared field surface with the standard control height, retaining complete accessible labels with units. Model names use the small UI font; model-library paths are hidden in Properties. Other read-only values align right. Editable controls retain the shared field surfaces and typography.

Footprint and Model resource fields keep a compact label, expanding filename and 30 px browse target on one line with 4 px gaps, including board-only mechanical footprints. Their shared label width scales with the small UI font rather than reserving the general field table's wider name column. Long filenames and library identifiers truncate with ellipsis while retaining their complete text and accessible descriptions.

The component **Setup** tab sits beside **General** in Schematic and in linked
Layout and Assembly Properties. **Tags** appears above **Rules**. In Setup,
Visualization and Layout Parasitics, show system tags first (#Pulsim, #SPICE),
then custom tags. Sort each group alphabetically by name, ignoring case and
comparing embedded numbers numerically. The Tags plus opens an inline name and
color editor. Apply creates a tag and assigns
it to the selected component. Check or uncheck a tag to change membership.
A pencil edits an assigned custom tag’s shared name and color. For a shared tag,
explain that the change applies to all members. Right-click a custom row to delete
the entire tag, as in Visualization. Cancel or Escape dismisses the
edit. Invalid drafts stay available across tab switches. A stale revision
blocks applying the draft. [Component tags](docs/CORE.md#component-tags)

The Rules plus starts a new placement row and activates picking in the current Schematic, Layout
or Assembly view when its interaction tool is available. Opening a row's target
dropdown activates picking in the view and lists component references. The
target field fills the available space between the direction button and distance
field. The root menu aligns to the field and matches its width within the
viewport limits. A pad submenu opens to the right where room permits and to
the left near the right edge. It sizes to its labels between 88 and 128 px
where space permits. Both menus scroll within a 280 px height cap and the
available viewport space. **Whole** comes first when the whole component is
a target, followed by its pad numbers.
Duplicate pad numbers include position and identity details. A target
component without pads is selectable in the first menu. The target field
shows a numbered pad as its component reference and pad number, such as R1.1.
Layout picking uses the clicked pad when eligible and otherwise can pick the
visible component. Schematic and Assembly picking select components. During
target picking, the canvas shows a hand over an eligible component, a
crosshair over an eligible pad and the default cursor elsewhere.

Each rule uses one row with an outlined direction button, a compact target
dropdown, a distance field and a remove button. The controls share one height
and equal gaps. Direction and remove share an icon-button width. Target and
distance split the remaining space equally. At default text size the row fills
the inspector up to 280 px and grows with larger text. The icon-only direction
button uses outward arrows for **Keep away** and inward arrows for **Keep
close**, with a hover label and an accessible name. The direction, distance
and remove icons use the same 16 px size, stroke width and rounded ends.
The distance field groups the type icon, numeric input and unit selector
inside a shared outline. Click the icon to switch between **Routed** and
**Euclidean**. The **Euclidean** icon connects two outlined endpoints with a
straight line. Hover and accessible text identify the current type and the
switch action. The amount and unit sit side by side at default width.
On narrow rows the amount sits above its unit inside the same field.
Starting a view pick retains any distance draft.
New rows start with Routed, an empty distance and Keep away when
that direction is available.
Selecting a target in the menu or view applies the row's current values in one
edit and keeps the owner selected. A target with both directions uses one row
for each direction.
Target, direction and removal changes commit immediately. Enter in the numeric
input or moving focus outside the distance field commits a valid edit.
Escape restores the accepted distance and also cancels view picking.
Invalid input remains available for correction across property tabs. Source,
close, stale revisions and IME composition guard edits.
[Placement rules](docs/DESIGN-RULES.md#component-placement-rules)

Layout pad Properties has a **Rule** tab beside **General**. The plus
button and target dropdown start picking visible pads or components in Layout while
retaining the owning pad selection. An empty routed distance or an empty
Euclidean distance with a pad endpoint keeps the direction as a placement preference.
[Pad placement rules](docs/DESIGN-RULES.md#pad-placement-rules)

The component SPICE tab uses the same inline label/value rows, 64% value column (112 px minimum) and 4 px row gaps as ordinary Properties. File contains one compact shared-outline control with a read-only library filename and a folder action divided by a soft vertical rule, without Basic/External switches. Show only the last filename for both slash and backslash paths; retain the complete saved path in its hover title. The folder action opens the full centered **Choose SPICE model** dialog. It identifies the component and offers **Browse local file** alongside online product-number search. The compact content-sized **Model source** dropdown uses the shared compact Select style and sits next to **Search**. Texas Instruments is the available source. Focus starts in search, prefilled with the current component Value. Search or Enter queries the selected source. The initially empty list shows each package title and ZIP filename. Show **Encrypted** on known encrypted packages and disable their selection and download. Preselect the first reviewed unencrypted package in TI result order. If none is reviewed, leave the selection empty. An encrypted package discovered during inspection becomes disabled and restores the reviewed selection if available. **Download** inspects the selected archive and displays its model declarations and library filenames in the same dialog. Incompatible declarations stay disabled. A single compatible declaration is preselected and multiple compatible declarations require an explicit choice. **Apply** binds the chosen declaration through the existing Properties validation. The right-aligned footer contains the current primary action. Header Close or Escape returns to the file control and cancels pending search or download. Errors stay in the dialog for retry. One Model dropdown sits below the File control. With no file, supported two-terminal symbols can choose R/C/L, and an unassigned two-pin connector shows Unassigned. It retains the current saved model and supported intrinsic choices alongside inspected declarations. The dropdown uses the shared Select popup with a neutral selected row, checkmark, rounded border and bounded 240 px scrolling height; it never uses a platform-native select menu. Its popup matches the lower dropdown width, follows sidebar resizing and remains viewport-bounded. Model names use small UI typography; model and numerical fields share the standard control height. Parameter rows use the ordinary 4 px row spacing and 64% value column with a 112 px minimum for numeric/unit controls. Long dropdown labels retain their full hover text. The File control shares the resource-field browse area, one outer outline and no nested input border. The dropdown shows a concrete intrinsic model or the selected library declaration; unsupported intrinsic choices are omitted. Picking a file lists its available models without selecting the first declaration or changing the active model. Selecting a supported intrinsic or remembered external model preserves the inactive binding and commits once through Properties. Intrinsic voltage sources and the EMC current-source symbol offer DC, PULSE and SIN within the same electrical family; current-source amplitude fields use A and voltage-source amplitude fields use V; switching updates their typed parameter rows as one undoable edit while preserving symbol identity, pin mappings, position, wires and PCB. Common electrical levels and timing are translated; newly needed fields use explicit defaults. Keyboard navigation, Enter/Space selection and Escape dismissal use the shared Select behavior. File and Model rows remain adjacent without a model-count caption. The dropdown lists complete device entry models, hiding internal helper definitions. Incompatible device entries remain grey, including while highlighted, and cannot be selected by pointer or keyboard. Options show only model names, without compatibility reasons, descriptions or tooltips. Before inspection, retain only the saved model and supported intrinsic choices; with neither, disable the dropdown with Browse file to list models. An inspected empty file shows No models found while supported intrinsic choices remain available. Multi-model libraries require an explicit choice from compatible declarations in that file. A saved name missing from the inspected library shows an error and is unavailable in the selector, retaining the accepted document until an explicit replacement. Browsing initially locates the selected model library; without one, it starts in the saved project directory. Opening active component Properties automatically inspects its project-relative library through the live project grant and lists device entries without a picker, model change or undo entry. A saved external name remains selected after reopening. Absolute external references still require a fresh native picker observation; inactive projects and disabled SPICE do not inspect files. Failed inspection retains the binding and reports a retryable error. Device, Type, Pins, Series resistance and Coupling are omitted from the ordinary fields. External declarations are matched by device type and actual symbol terminals; ambiguous mappings open only a compact Pins editor with Apply/Cancel, never a guessed positional mapping. Native model names retain their identities, while displayed names omit OPENPE_ and its optional DERIVED_ prefix. Capacitor Initial voltage and inductor Initial current are shown for intrinsic devices, including matching library .MODEL definitions; subcircuits omit these intrinsic controls; source voltage/waveform controls are available only for intrinsic sources. Fixed implicit values display numerically without becoming design fields, while unknown operating-point values display Computed. Enter/blur, Escape, undo, Source, revision, close, project/plugin availability and IME barriers apply to all model and parameter edits. Invalid drafts remain retryable. Clearing an explicit initial condition restores the implicit behavior. Source and Save retain the inactive external binding; declaration catalogs remain transient presentation.

Enter or blur commits valid fields and grid-snapped coordinates once. Escape restores drafts. Retain invalid or rejected input for correction. Mark the full quantity field, including its unit, when invalid. Layout property fields distinguish a range error with explicit limits in the base unit from a rejected change inside those limits. Footprint/removal commits immediately; unchanged blur/blank rows stay clean. Ctrl/Cmd+S/Shift+S commits valid current input before Save, blocked by invalid/composing input. Same-object drafts/errors survive Layout/Assembly; actual property changes refresh. Hidden controls cannot edit.

Reference/Value text inspectors show only text/X/Y and an owning Component properties action. Display coordinates to four decimals without materializing/snapping untouched text. Net name Enter uses blur commit/Escape accepted text. Linked Sim.Params has one editable Value with hidden mappings retained. Waveform voltage sources whose Value remains the generic symbol name display their stored Sim.Params in its place unless a separate visible native parameter caption already exists. Custom Values and external model captions remain literal; display alone never rewrites native fields or invents source settings.

Choosers use the [shared centered dialog dimensions](#dialogs-and-native-actions): search/results left on a secondary surface, actual symbol/footprint/3D preview right. Keep both independently scrollable and stack them when the dialog content width falls below 620 px. Symbol choosers use a 44:56 results-to-detail split. Footprint and Model use a 40:60 split. In the stacked view, the results list has a bounded scroll area and the main dialog body scrolls through the preview and details. Library source and category controls appear above the search row, with 12 px of space below the header. In the symbol chooser, join the input and Search button in one outline spanning the first two category-row columns. Align the resource icons and Pin filters trigger with the last column. A short divider separates the icons from Pin filters. Show the number of applied pin conditions on the trigger and their values on hover. Open a compact panel below the trigger, keeping it inside the viewport. The [catalog filters](docs/LIBRARIES.md#catalog-service-and-chooser) apply to the whole search. When the panes stack, put the filter group on its own row. Align the field, Search and filter group at the same height and center the 16 px icons. The warehouse button requires price and stock together. Only footprint searches with a target symbol show Pin match. Keep the same icons when pressed and use a contrasting neutral fill. Give each button an accessible name and tooltip. Omit the warehouse filter for KiCad. The model requirement stays pressed and locked when choosing a model. Toggle a pressed filter again to remove that condition. Below 460 px, Footprint and Model move the filter group below Search. Project drawings omit the group. Result counts remain available to assistive technology without a visible counter. The detail area groups actual fields under Basic information, Symbol details, Package, 3D models and Description. It omits unavailable sections and never fabricates data. List KiCad, HQ Online · NextPCB and JLCPCB · EasyEDA in the shared Library source field, followed by Category level 1 and Category level 2. Show the store as Source and the drawing provider as Library in online details. The three fields share one row. Below 600 px, Library source fills the first row and the category fields share the second. KiCad namespaces occupy the first category level. The second field is disabled when there are no real descendants. Online sources use their actual provider tree. Changing the root clears the descendant selection. All subcategories selects the root. The descendant field includes deeper categories with breadcrumb labels and their actual IDs. [Libraries](docs/LIBRARIES.md#nextpcb-online-catalog) owns the hierarchy and selected-ID contract. JLCPCB starts browsing eligible parts across its catalog with All categories and an empty query. The JLCPCB attribution card follows the component details and uses the same border, corners and padding as the Package and Description cards. It shows JLCEDA/EasyEDA Official Library and both official website links. A trailing chevron opens the English terms in a keyboard-scrollable reader. The chevron starts collapsed and has an accessible name. Enter activates a focused link or disclosure outside IME composition. Switching sources retains each source's query, category and completed results/selection/preview for the mounted chooser. Following [LibrarySearch's search and selection flow](https://github.com/a1659746547/LibrarySearch), all sources retain accepted rows, selection, preview, count and appended pages while the keyword is edited or cleared. Search, non-composing input Enter or a resource filter change submits the keyword. All categories remains selected initially. HQ Online blank All browsing loads storefront suggestions from category 1737. Keyword searches under All omit the category filter. Explicit choices survive component selection, query resubmission, clearing and source restoration. Submitted requests start immediately. Initial loading uses the Signal E; loaded rows remain during paging, and awaiting text shows no loader. New searches clear the previous count. With no rows, the browser spans both panes and centres one empty state without column headers. A finished search gives a short prompt to adjust the filters. Keep the loader visible through empty pages until matches arrive or the catalog ends. An initial-page failure shows Unavailable. An append failure retains the accepted rows, count and preview for retry. Search, category and detail request failures appear at the left of the footer. Confirmed unsupported footprints show the reason in the preview. The Symbol chooser also exposes reasons in its disabled preview tabs’ tooltips. A failed search page, selected preview or category request offers Retry beside the error at the left of the footer. Symbol results use single-line Name, Package, Footprint, Model and Datasheet columns and a 34 px minimum row height. Only NextPCB and JLCPCB add Price & stock. Sorting by Price & stock pauses while browsing KiCad. Click a column heading or activate it with Enter or Space to sort the loaded rows, reverse the order, then return to catalog order. Name and Package sort naturally. Pin the opaque header to the top edge of the scroll area and keep keyboard selections fully below it. Keep the active heading highlight inside its column and reserve the sort indicator space so titles do not shift. Center the read-only indicators in fixed 24 px columns. At the default split, KiCad shares the omitted Price & stock column and its gap equally between Name and Package. Drag the divider between Name and Package or use Left and Right Arrow on it to redistribute the two text columns. Home or double-click restores the default. Escape cancels a drag. Retain the chosen split across searches and source changes within the open chooser, limited by the available width. Resizing keeps the sort, selected result and preview. Use icon headings for the visible statuses at every width, with full hover and accessible names. A checked box indicates available and an empty box indicates unavailable. Show a muted three-dot wave for pending checks in the current batch, with static dots under reduced motion. Reserve the dash for unknown results with no check pending. Include the same status in hover and accessible text. Asset columns sort available first, then unavailable; unknown values stay last in either direction. A footprint link or model reference does not guarantee that its geometry can be displayed. Load checkbox states with each accepted symbol page using the bounded [catalog asset checks](docs/LIBRARIES.md#catalog-service-and-chooser); never infer availability from a package name. HQ Online and JLCPCB publish only rows that meet all active filters. Keep those rows visible if a later check fails and mark unfinished checks unknown until retry. Price and stock come from the storefront before the drawing checks begin. Keep confirmed cells visible as other checks finish. The Checking details count tracks rows with no pending indicators. Appending a batch leaves completed rows unchanged. Preserve selection as statuses and ranking update, and allow Place only after the selected detail is valid. During an EasyEDA access pause, JLCPCB keeps verified storefront results scrollable and shows a dash for unchecked drawings. Required drawing filters keep their current position for retry. Datasheet indicates a supported manufacturer or supplier PDF reference. The warehouse check requires both a verified USD price and positive stock. Its hover text distinguishes the two observations, names the source and includes the check time when known. The selected preview uses the checked Footprint and Model states. Drawing details never replace those columns. Pending checks continue independently of selection. Paging adds results to the active sort; sorting preserves selection, preview, search and paging state. Composition and repeated key activation cannot sort. Library namespace and manufacturer stay in the selected details. All retain complete hover text. Manufacturer/package also appear in selected details when supplied. Checked NextPCB pages keep exact matches first and prioritize verified priced results within each group. Other online results retain provider order. When results arrive without a selection, the first row is selected automatically. Load the selected row's details and initial CAD preview without a separate action; cancel obsolete detail requests. Symbol previews across all sources share one preview area. While the selected component detail loads, show the preview loader. Present **Symbol**, **Footprint**, **Model** and **Datasheet** together when the detail request finishes. When catalog drawings fail, the Datasheet tab still follows its own availability. A linked footprint is read on demand by its catalog ID. Grey out confirmed unavailable previews and keep the usable Symbol or Footprint selected. Unsupported linked packages retain the symbol assignment and valid placement. The Model tab loads its mesh only when opened. Standalone Footprint results show name and library on separate lines. The detail shows the full ID and 2D footprint preview. Model assignment uses the shared chooser frame, searches catalog entries with model references and shows the interactive 3D preview. The model selector appears when the entry offers multiple variants. Datasheet and Price are component details in the Symbol chooser. Standalone previews open directly on the selected geometry. Submitting an exact model filename selects its matching variant. Confirmation becomes available once the selected model index has a verified preview. A failed assignment keeps the current selection and preview available for retry. A confirmed unavailable model cannot be assigned and is disabled in the model selector. Keep the model selector usable when another variant can be previewed. Symbol and footprint previews support drag to pan, pointer-centred wheel zoom, two-finger pan and pinch, and a top-right Fit action. A focused 2D preview accepts arrow keys to pan, Plus/Minus to zoom and 0 to fit; composition cannot operate these keys. Wheel events over the drawing zoom only that preview; the rest of the detail pane remains scrollable. Each visited Symbol, Footprint and Model tab retains its own camera while hidden, including pan, zoom and 3D orientation. Hidden models stop rendering; revisiting the same tab does not reload the mesh. The three previews use the same top-right Fit button and 16 px icon; Fit resets only the current preview. A different drawing, unit or model starts fitted. Cameras are presentation-only; inspector thumbnails remain static. Component 3D previews show the model geometry with orbit, zoom and retry after temporary loading errors. Selected rows use neutral fills; preview tabs use inset rounded controls. The search placeholder includes packages. Every library accepts recognized package codes such as `0603` directly. Bundled search ranks exact/prefix/name/keyword/description matches with stable ties; category menus cap 280 px. Prefetch the next page automatically as the list approaches its end. When the catalog has fixed the page order, allow scrolling past pending optional checks. Keep the current selection and scroll position while appending. Late checks update existing cells only, and cancelled checks leave a dash. Footprint rows remain at least 34 px. Close or Escape dismisses the chooser. The rightmost action is Place for symbol or footprint placement, Assign for footprint assignment, and Update for component models. Loading and composition block repeat retry actions.

The symbol chooser uses the shared loader for initial catalog loading and
component previews. Show the verified batch count as `completed / total` below
the status when the catalog supplies a total. During an append, the compact scan,
status and count share one row at the end of the results list.

Search/list arrows highlight. Input Enter submits search; result Enter or double-click confirms only loaded current valid detail. Composition/repeats/pending/stale entries cannot search or confirm. Place prepares the selected symbol’s linked online assets before arming placement. A left click commits the preview and the prepared native assets as one edit. Assign rechecks current unplaced target and rejects unavailable targets without stale previews. Keep unit/2D/3D tabs; licenses belong to About.

The PDF navigation sidebar defaults to 108 px inline and 128 px expanded.
Drag its right divider or use Left and Right Arrow on the divider to resize
it, up to half of the reader width. Home or double-click restores the default.
Escape cancels an active drag. Keep the chosen width when reopening the sidebar
or changing reader modes. Opening and closing ease over 180 ms and retain the
reading position and the sidebar's selected view. Reduced motion makes the
change immediate. Thumbnails show actual page previews, highlight the current
page and jump to their page on selection. The other sidebar view shows the
internal outline. Use the shared compact Dialog for the print range.
[Libraries](docs/LIBRARIES.md#component-datasheet-preview) owns the reader
operations and limits.

Selected NextPCB and JLCPCB symbols show **Price** last in the detail
pane, after any CAD attribution. Keep the card out of the loading view
while the preview opens or retries. Price checks run in parallel. Show
the card with the loaded details or the catalog information if the
drawing fails. Omit pricing for KiCad. Show USD per
unit beside the heading and identify **HQ Online** or **JLCPCB assembly**
opposite it. Keep the compact refresh button focusable during loading,
block duplicate requests and add **Retry** after errors. Show each tier
once. [Libraries](docs/LIBRARIES.md#component-pricing) defines the sources.
Show the Signal E scan beside the pending message in the Price status row.
Each offer shows the manufacturer when supplied
and a compact table of quantity thresholds and right-aligned unit prices.
Use tabular numbers and a muted header. Stock sits below its price tiers on
the right. Show check time on the left below the last offer or empty result.

The **Datasheet** tab opens the document alongside the other symbol preview tabs.
Disable it for a missing or unsupported reference and explain why on hover. The
reader uses the shared neutral surfaces and controls, with a white page on a
scrollable canvas. Both views read from the
[selected component's catalog source](docs/LIBRARIES.md#component-datasheet-preview).
The toolbar centers the editable page number and total. Enter goes to the
entered page when it is within the document. Escape discards a pending edit.
Sidebar and Find controls sit on the left, and document actions sit on the
right. Fit width is the default.
Download status appears on a compact row in the reader, and print preparation
shows its page count and scan in the print dialog.
Ctrl/Command plus wheel zooms around the pointer. With the page focused,
Page Up/Down and Home/End navigate, plus/minus change zoom, and 0 fits the width.

Ctrl+F, Command+F and the reader toolbar's Find button open the compact
[Find bar](#panel-find) over the upper-right of the reader. The sidebar
continues to show thumbnails or the document outline. Enter submits the
query and reveals the first match. The bar shows the current match and total,
with previous and next controls. Enter and F3 advance through submitted
matches, and Shift reverses direction. With Find focused, Escape closes the
bar and restores focus. Opening Find again selects its query.

The four-corner **Open in window** button expands the reader inside the same
chooser and keeps its header. The trailing **Exit full screen** button returns
to the inline reader. Both use the shared toolbar icon-button style. Page,
zoom and reading position carry between views.
The header's Close button dismisses the chooser. Escape does the same when
Find does not have focus and there is no pending page number edit. Switching
drawing tabs retains their cameras and the current document's reading state.
Missing PDFs and retryable load failures have distinct states. IME composition
blocks control activation.

## Rule and version history

The mode-row **Rules** button is the project rules entry. It opens the [shared full dialog](#dialogs-and-native-actions) on the current editor's **Schematic**, **Layout** or **Assembly** tab. Source opens Schematic. Left Arrow and Right Arrow cycle the tabs. Home and End select the first and last tab. IME composition, including key code 229, blocks tab activation.

Each tab shows **Severity levels** with a checklist icon on the left and **Numerical limits** with a number-input icon on the right. The number-input icon shows a `1` and up and down arrows inside a field outline.

- **Schematic** groups severity settings under Pin & net checks, Wiring & markers, and Symbols & pins. Its **Numerical limits** section displays “No settings available.”
- **Layout** groups severity settings under Copper connectivity, Outline & keepouts, Footprint courtyards and Component placement. Numerical limit groups are Component placement, Copper & tracks, Holes & vias, Board edge and Silkscreen. The Component clearance row pairs its 0 mm default with its own severity selector and shares the project draft.
- **Assembly** shows the severity for **No model assigned** under **3D models**. Its **Numerical limits** section displays “No settings available.”

Narrow dialogs stack the columns in that order. Very narrow dialogs scroll horizontally to show complete rows. Keep group headings, body-size labels and editing controls on one line, with the label at the start and the controls at the end of each row. Each group sorts rows by current draft severity in the order Error, Warning and Off. Rows with equal severity keep their original order. Severity selectors and their menus use the same red circle and amber triangle as the reports. Numeric fields show two decimals and retain full precision. Board threshold fields sit beside their severity selectors. [Design rules](docs/DESIGN-RULES.md#running-and-locating)

The tabs share one project draft. The footer's Reset to default action opens a compact confirmation. The confirmation explains the reset and offers Close, Cancel and Reset. Cancel receives initial focus. Confirming Reset stages the default rule settings and replaces the current draft. Cancelling retains the draft and returns focus to Reset to default. Done applies the project's validated draft and closes Rules. If a threshold is invalid, Done selects Layout and keeps Rules open. Active IME composition keeps Rules open. Dismissing the dialog retains unapplied drafts in the current session.

The editor footer’s Error/Warning summary toggles a non-modal Rule popup above the status bar at the left of the editor. The popup aligns with the footer Rule control at a 4 px leading inset, sits 8 px above the footer and shrinks from a maximum width of 384 px. A complete current report with zero findings fits its content up to 240 px or 45 vh, whichever is smaller. When it fits its content, focus moves from the resize grip to Close Rule if needed. Other states start at up to 240 px and retain their adjustable height. The invisible top edge uses the vertical Agent divider cursor. Schematic and Source show ERC, Layout shows DRC, and Assembly shows ARC (Assembly Rule Check). The header has icon-only Run/Recheck, Full screen and Close Rule actions. The Run or Recheck action retains its icon. Visible checks show the Signal E scan beside their status in the report. Opening focuses Close Rule. Full screen fills the schematic canvas, PCB canvas, Assembly preview or Source content region edge to edge with square corners. The Agent conversation, editor toolbar, docks and status row remain available. Exit full screen and Escape restore the docked size. Locating a finding restores the docked report before revealing the canvas. Close Rule in either mode and Escape while docked return focus to the footer summary when available. [Design rules](docs/DESIGN-RULES.md#running-and-locating) owns refresh and result freshness.

A complete current report with zero findings shows an accent-coloured check and “No violations”. Counts appear in the footer. The report shows a Partial report label when applicable. Each category title shows its highest severity with a red error icon or amber warning triangle. Findings are compact, indented rows with neutral bullets. A separator with a small gap on each side distinguishes categories. Each locatable row is a single button that supports pointer and Enter/Space activation. Rows with no location target are read-only. Report text and identifiers wrap within the popup. Reports scroll vertically with arrow-key support after Tab focus. Accessible names retain the full diagnostic, and descriptions include the individual severity.

Findings with the same rule ID or diagnostic code share one heading at their first report position. Each finding keeps its own row, severity and locate target. Single findings show the name within the row. ERC shows component references, pin numbers and net names when available. DRC shows networks, layers and objects with any measured value and its minimum. ARC shows the component reference or layer when available. Runtime failures can include actionable details. Grouped findings without other details use their location or a numbered finding label.

Activating an issue row keeps Rule open and selects the issue in its editor. ERC and DRC pan to the objects and briefly mark the issue. ARC selects and frames the footprint in Assembly.

Git opens from the button between List and Rule in the shared mode-row project actions, using the [shared centered dialog dimensions](#dialogs-and-native-actions). Its header follows the shared window style with a Close button. Escape and backdrop click close it and return focus to the opener. The underlying editor mode stays selected. Its left sidebar has independently scrolling changed files above the Worktree/local version history. The Changes heading shows the file count and aligns with the comparison toolbar at the editor dock header height. File and version rows use the same 30 px minimum height as Source files. File rows show the native path and an A/M/D status. The upper Changes section contains a retained commit message field and full-width charcoal Commit button above the file list. Control+Enter or Command+Enter in the field commits through the same action; IME composition, including key code 229, blocks it. History follows the file list directly, with a sticky heading and a linear local-commit timeline. Changes uses up to 58% of the sidebar height to keep History in view. The right side shows the comparison directly. History refreshes on opening and after Commit. Hovering a restorable file row or focusing it reveals a restore icon at its right edge. Activity and confirmation appear in the footer when present. Version rows show the commit message, with local time and short hash available in a tooltip and accessible description. Matching messages include the short hash in their visible labels. Selected rows use a stronger neutral fill than hover. Before first Save, explain that versions are separate from project files and show a labelled Save project button. Offer Load older versions below a paginated history.

Worktree compares the latest version to the current validated project. Selecting a version compares the next older version to it. The oldest version compares against Worktree. Compare from can select another version or Worktree. The default schematic comparison shows equal Before/After canvases with synchronized world pan, zoom and Fit. The difference counts sit in the top-right corner. The view controls sit in the bottom-right corner. Wires and junctions follow the editor’s drawing metrics. Unchanged schematic artwork is gray. Added objects are green, removed objects red and changed objects ochre. Colours apply directly to the native geometry, text and symbol labels. The legend shows nonzero counts or a neutral empty state. Selecting a changed file opens paired native-text excerpts with line numbers, red removals and green additions. The selected filename and status sit above the paired text views. Each pane names its revision beside Before or After and shows the file encoding when it differs. Keep the line numbers and plus or minus markers visible while scrolling horizontally. Pure insertions and deletions leave the unchanged side neutral. Each code pane scrolls independently with excerpt line ranges outside the scrolling region. The file comparison has a centered icon/title/description empty state when no files differ. The four display controls use the same Schematic, Layout, Assembly and Source icons as the editor. Restore version sits immediately to their right and uses the same restore icon as file rows. Layout shows equal read-only Before/After PCB panes with synchronized pan/zoom/Fit and saved copper; Assembly shows the snapshot board, component models and Model CAD with independent orbit/zoom/Fit in each pane, without editing tools or properties. Missing PCBs are explicit, and Assembly resource failures offer retry. Selecting a changed file switches to Source. All modes retain the selected revision pair; graphical previews load on first use and retain their cameras across mode switches. Git selection, display, camera and commit message draft survive closing and reopening the window. Opening Git validates pending Source through the shared Source apply gate; invalid drafts remain in Source. Browsing comparisons never edits designs. [Version history](docs/VERSION-HISTORY.md) owns restore/persistence.

## Layout editor

Entry validates pending Source and retains the board, clean state, camera, selection and tools. On first entry, Layout fits the drawing to the measured viewport and reads existing copper for display. Viewing does not synchronize packages or refill zones. [Layout](docs/LAYOUT.md) owns board authority, schematic synchronization, connectivity and collision rules.

Layout and Assembly show pending or failed footprint synchronization after a
schematic edit. Entering either view retries a failed preparation. Assembly
shows the error and Retry above the preview, keeping the scene mounted and
the camera in place. Source and close gates disable Retry. IME composition
cannot activate it.

### Visualization and selection

Appearance pins Layers/Objects/Nets/Tags tabs with Selection below. Layer rows activate a board layer and each eye independently controls visibility. Objects has Footprints, Pad numbers/net names, Airwires, Zone outlines, Filled zones. Filled zones shows saved copper fills; its swatch uses the board's copper-layer fill colours and opacity, split into bands for multiple layers. Layout and Assembly share one Nets list in board order. Both use the small UI text, 26 px minimum row height, 34 px name inset and right-aligned 30 px eye controls with 15 px icons. Clicking a net name highlights that net and replaces the previous highlight; clicking the highlighted name again clears it. The active row uses the same selected fill as Layers. Its eye independently controls that net's airwires. Search/conditional clear icons stay pinned above aligned name/count/visibility columns. Omit the All nets row, separate highlight buttons and zero counts. Keyboard clearing returns focus to search when the clear button has focus.

The Selection grid pairs All items with Locked items, Footprints with Text, Tracks with Vias, Pads with Graphics, and Zones with Rule areas. Graphics includes dimensions. All supported object categories, including Pads, default checked, so All items starts checked without a mixed state. Locked items defaults unchecked and remains independent of All items. Filters permit pick-through without hiding/unlocking. Every supported object category has a Locked checkbox at the right of its identity/title row in Properties, including individual pads and mixed selections. Locked properties remain readable with edits and deletion disabled. Enable Locked items to select and unlock an object. Pad-local locks protect pad edits within the footprint; a locked footprint also prevents pad inspection/editing unless locked picking is enabled. Lock changes retain fills and commit once through Core/native undo. Pads inspect individual footprint terminals or mechanical holes; Vias select independent plated connections through all copper layers.

The [Layout selection rules](docs/LAYOUT.md#layers-labels-and-selection) govern layer stacking and picking. Selecting a different layer cancels M/D/G and marquee gestures while retaining selection and Properties drafts. Outside routing, layer keys activate the corresponding layer. Within routing they request a via transition. Display changes never edit native board data.

### Object Properties

Layout object details use the shared Properties tab strip with 30 px icon targets at rest and single-word names. The selected tab uses the Properties surface, rounded top corners and outward curves at its base. It joins the content area across the divider, with a neutral strip behind the tabs and actions. Tab names use the editor view's slide and fade. Reduced motion shows the name immediately. The row stays within the dock and native titles retain the full names. General opens first. Only the selected panel is visible and opened panels retain drafts when switching. Left/Right, Home and End select tabs. Locked objects still allow tab navigation for inspection.

Linked footprints share Schematic's identity strip, Reference/Value, field table and Footprint chooser, with Delete at the right edge of the Properties action row. Linked components share the field editor across Schematic, Layout and Assembly. Edit simulation parameters in Schematic Properties and participation in Setup. PCB X/Y/rotation/side use the shared form. A rejected replacement retains the current assignment and board; an accepted replacement preserves pose, side, tracks and matching pad/net associations. Board-only footprints use the same spacing and preview their actual artwork without a schematic link.

| Object             | Editable fields and visible distinctions                                                                                                                                                                                                                               |
| ------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Pads               | Show surface-mount/plated/non-plated type, owner, pin, schematic net and physical layers. Edit local position/rotation, shape, size, drill and supported mask/paste/thermal overrides; blank overrides inherit. Type, layer membership and pin identity are read-only. |
| Vias               | Show through type/copper span; edit net, position, diameter and drill.                                                                                                                                                                                                 |
| Tracks             | Show net, layer, width and paired start/end coordinates in General. Omit the derived length readout.                                                                                                                                                                   |
| Graphics           | Native geometry, layer, stroke/fill and text. Selected footprint text shows its local position and text style. Reference and Value content follows the owning component or mechanical footprint.                                                                       |
| Zones / rule areas | Zone bounds and fill rules; individual rule-area exclusions. Preserve corners/cutouts without exposing coordinate lists.                                                                                                                                               |

Use shared control typography, surfaces and dimensions with soft section dividers and wrapping metadata. Valid edits commit once; invalid/rejected inputs, composition and hidden-dock drafts remain intact.

### Placement, routing and copper

With [Layout shadow suggestions](#settings-and-appearance) enabled, marquee-select
footprints outside the board to see [suggested positions](docs/LAYOUT.md#placement-suggestions)
inside the board as translucent footprints with dashed guides from their current positions.
The drawing footer shows **Tab to apply placement** while the suggestion is
visible. With canvas focus, Tab applies it once. Escape dismisses it with the
usual selection handling. Tab keeps its normal focus behavior outside an
applicable suggestion, and IME composition cannot apply it.

Place footprint opens an independent component/library chooser with 2D/3D previews. Confirmation starts canvas placement; cancelling a reopened chooser retains the current placement preview. Route tracks uses a compact upper-left nonmodal horizontal panel prefixed by Track width, followed by width, via diameter and drill in mm, with pinned Close. The Net-prefixed via strip retains net and size controls. Parameters scroll horizontally when constrained. Close/deactivation/tool changes cancel drawings but retain settings; modal suspension retains blocked drafts. Number Escape restores accepted value/canvas focus; selector Escape closes options first.

Draw rectangle and Draw polygon share the same closed-region workflow. Their compact Net-prefixed strip presets net and layer, with only a far-right × close action. The layer starts from the selected layer or active copper layer; choosing a layer reveals it and selects its display priority. Net defaults to Unassigned, is optional on copper and disabled on other layers. Both tools retain these presets. Width is set after drawing in Properties; new copper regions use 0.2 mm minimum width and other regions use 0.05 mm line width. Rectangle uses opposite corners; polygon uses at least three vertices and closes with first-corner click, Enter or double-click. Both commit one complete region, select it and restore canvas focus. Copper layers create an unfilled native zone with the chosen net; other layers create an unfilled native polygon. Properties can subsequently change net/layer and fill. Switching net or layer, unrelated revisions or cancellation discards the whole draft, retaining the tool. Escape clears a draft before idle Escape exits; Backspace removes the last polygon corner. Hidden-layer drafts cannot commit. Same-layer endpoints attract within eight screen pixels; Shift bypasses attraction and Ctrl/Cmd bypasses the grid. Preview and commit use the same layer and snapped geometry. Edge.Cuts previews share the 0.05 mm display minimum without altering native width. Failed commits retain the draft for retry.

Selected rectangular Edge.Cuts polygons and four-line frames expose eight resize handles plus X/Y/Width/Height Properties. Corners resize two axes; edge handles resize one, keeping opposite edges fixed. Four-pixel jitter stays clean. Release commits the exact geometry preview once; Escape, tool/layer changes and lost capture cancel. Preserve native UUIDs, line widths and untouched copper; background calculation updates real copper during motion, then authoritative recalculation shares the geometry transaction at placement. Other outline shapes retain graphic editing. Selected board zones also expose box handles and X/Y/Width/Height; scale their polygon and holes together, retaining net/layer/rules and automatically updating existing fills.

X starts routing at hovered visible assigned copper's exact anchor/net/layer; empty/hidden/bypassed starts only activate the tool. Snap within eight screen pixels to compatible pads/vias/tracks, retaining off-grid anchors. Shift bypasses object snap, Ctrl/Cmd grid snap. Preview/click/Enter/double-click share validation; Enter includes live head. Via transitions are one transaction with Backspace rollback. Different net/current layer cancels all; routes keep obstacles fixed, pours do not obstruct and accepted copper edits automatically update existing fills in the same undo edit.

Successful zone completion selects it and restores canvas focus. Rejection retains the draft and focus. Fill enables and saves supported contours explicitly. During gestures eligible for automatic refill, a renderer Worker calculates fills and SVG paths while pointer geometry stays immediate. Keep one calculation active and replace queued positions with the latest pose. Current-generation completed frames advance copper during continuous movement. Temporary conservative masks cover only the displacement since the latest solved frame, so old gaps and new expansions update during motion. Preview frames and masks remain presentation only. While Core prepares copper for the submitted pose, retain the pose, show Calculating copper and accept Escape to cancel. A submitted Properties field waits for acceptance before Save and keeps a rejected input for correction. A failed calculation preserves the accepted board. Cancellation, hiding, pending Source and revision changes discard background results. Fills retain 80% opacity, holes and clearances. Airwires estimate pad, track, via and saved-fill contacts, with unfilled boundaries contributing no contacts.

Closed-region interiors are fallback click targets behind precise pads, tracks and strokes, respecting layer visibility, selection filters and cutouts. Copper zone Properties opens General with net, layer and available bounds in paired X/Y and Width/Height rows. The Fill tab groups clearance and minimum width above thermals, priority, pad connections and island settings. Rule area exclusions, pour clearance and available bounds also appear in General. Omit zone-corner and cutout coordinate lists while preserving their native geometry.

Fillet corners opens a shared dialog for one selected polygon graphic, copper zone or rule area. Radius uses the engineering quantity field and updates an isolated preview. Apply commits that exact valid candidate in one whole-project undo edit; Cancel leaves the region unchanged. Invalid inputs remain retryable, stale project revisions block Apply and composition cannot apply or discard the draft. Only simple convex outer rings are supported; excessive radii and cutout intersections reject unchanged. Rounded regions remain native polygons within 0.01 mm of circular arcs; IDs, cutouts and other region metadata are retained. Existing enabled saved fills refresh through the ordinary Core transaction.

The Properties action row contains a Fill/Refill icon for the selected copper zone. It enables and calculates that zone in one validated undo edit, retaining its effective clearance and contours. Unassigned nets and invalid or open board geometry block filling. Omit the Filled checkbox from the zone header. There is no toolbar fill action. Other layers use the native graphic fill flag. Unfilled copper exposes Fill in that row. See [Layout](docs/LAYOUT.md#saved-zone-fills) for automatic updates and fill validation.

### Picking, movement and camera

Point picks follow [Layout's geometry and layer ranking](docs/LAYOUT.md#layers-labels-and-selection). When similar silk, pad and track candidates survive ranking together, a stationary click opens Choose layout object at the pointer. A press that moves more than four screen pixels on a footprint body, pad, silkscreen or courtyard moves that footprint and does not open the menu. Escape dismisses the menu and restores canvas focus. Choosing applies the original selection modifier. Right click reuses an already selected candidate when it is among the choices, opening its action menu. Hover-based tools use the same ranking with a deterministic winner. Alt retains direct picking of eligible saved fills. Embedded zones select their footprint. Require more than four screen pixels before moving. Dragging selected targets retains selection. An already selected track or via under the pointer keeps that drag.

Marquee modifiers match Schematic. M/rotate/flip commit the exact preview, with selection before hover. Duplicate in the canvas menu and Ctrl/Cmd+D apply the shared Layout copy operation to the current selection. Pointer Move and M keep unselected tracks fixed. On a footprint-only selection, D or the canvas-menu Drag action carries the connected track ends. [Footprint Move and drag](docs/LAYOUT.md#connected-footprint-drag) preview the requested pose and display saved pours throughout the gesture. D/mouse track drag uses connected 45-degree geometry with Shove; G handles free-angle joints/bends. Shove may reroute unlocked neighbours; pads/vias/locked tracks stay fixed. D/mouse drag assembles an eligible unbranched same-width H/V/45 chain and keeps its remote terminals fixed. Exact native pickup and the current grid determine the requested line. Multiple selected spans of one chain share the nearest picked leader and retain its cursor vertex. Replan contracting leads and local obstacle detours at each cursor position, rejoining the requested spine after each obstruction. Retain original IDs/order/widths and append fresh elbow IDs; final clearance and connectivity checks govern both paths. Independent groups retain bounded rigid translation. If replanning fails, an illegal cursor displays the freshly validated legal boundary; release commits that displayed boundary. Lock-only edits retain fills. Off-grid values remain exact until edited; invalid drafts persist. U expands visible/filter-eligible connected copper without editing it.

Layout Selection contains object eligibility controls, with no mouse-drag behavior, obstacle-mode or drag-clearance settings. Track dragging uses the fixed 0.25 mm routing clearance and never opens a floating settings card. Manual routing uses Walk Around with 45-degree segments and the configured track width, including starts from existing tracks. Source copper supplies the net; Appearance and layer keys select the active copper layer. Track width and via sizes survive completion/cancellation; changed via sizes affect future vias while placed draft vias retain their exact dimensions. Settings alone never dirty the project.

Palette uses front/back copper, yellow/pink silk, gray fabrication outlines and magenta/teal front/back courtyards. Courtyard strokes and layer swatches share these colours. Locked objects use brightness-aware purple paint, including footprint artwork, captions and pads; selected locks change contrast within that purple. Keep the canvas free of lock icons. Exports omit lock paint. Board edges use charcoal on light canvases and white on dark canvases. Board and footprint edge artwork use a 0.05 mm display minimum and retain wider native strokes. Display widths never change native geometry or hit targets. Zone outlines use 0.08 mm dashes without native-width changes. Coincident board copper-zone edges on the same layer share one dashed stroke, including partial overlaps. Each zone retains its full selection geometry. Captions above pads; number/net switches default on; source-hidden fields remain. Selection retains hue/width/drills/fill opacity and never exports.

Grid is 0.1/0.2/0.25/0.5/1 mm or Off, default 0.5. Retired spacing values are rejected. Dots coarsen by powers of two to six screen pixels while snap/status/origin remain exact; output images derive their own density. The canvas-menu Fit board action and Space/Home fit the board; Ctrl/Cmd+Home fits visible objects. These camera bindings remain available during thermal probing. Middle/right drag pans; a stationary right click opens canvas actions. Camera scale uses CSS 96 px/in, independently of monitor calibration.

### Analysis dock

Use control-sized labels, units and readings in plugin sidebars. Keep instructions
out of the panel body. Offer optional details on the relevant controls and keep
progress, actionable errors and warnings that qualify a result visible.

Layout Thermal, Layout Parasitics, EMC Analysis and Power Integrity open above the
[editor disclosures](#properties-visualization-and-selection) in the shared
Layout sidebar. They share the fixed title and Close row, a scrolling body
with 8 px vertical and 12 px horizontal insets, and a fixed action footer.
Parasitics and EMC use the editor dock tabs. Opening one panel switches away
from the other at the same width. Close or the active plugin action closes
the panel and returns the dock to its ordinary layout.

The Layout, Pulsim and SPICE footers use a surface background, a soft top divider,
2 px vertical and 12 px horizontal insets and an 8 px gap. Their minimum
height follows the editor status row and dock title (35 px at the default
text size). They can grow with text and
feedback. Status sits to the left of the right-aligned actions.
Use quiet 30 × 30 px icon buttons with accessible names and hover labels for
Run and Check (a shared rounded, filled play triangle), Stop (Square),
and Recheck and Retry (circular arrow). When Check needs an assignment,
put the requirement in its accessible description and keep the action name
as its hover label.
During a pending EMC check the status row shows the Signal E scan. Parasitics runs
automatically and exposes its Retry analysis icon after a failed calculation.

Power Integrity keeps source pads, load pads and model parameters in the
scrolling body.
The Copper model group includes **Mesh pitch** in millimetres. An empty field
shows **Auto**. DC results display the largest nominal pitch of the solved
copper sheet mesh when one was used.
**Import from SPICE** opens a shared compact dialog for the source voltage
traces, time interval, and current trace and direction for each selected load.
Loading values returns to the editable source and load fields. Pad selection
stays in the dock. Each completed load shows its voltage and drop, with the
outcome of an explicitly entered minimum. Below-zero load voltage calls out
the limit of the constant-current assumption. The canvas field control offers
voltage drop and return rise, current density, and track and via current. The
two field maps color one copper layer at a time and show the numeric range of
the visible values. The field scale, analysis results and quantity inputs show
two decimal places and their units. Engineering units keep small values readable,
and editing and solving retain the underlying precision. Hovering over modeled
copper shows the selected layer, pointer coordinates and current field value
below the scale. The readout clears off modeled copper and during editing or
camera movement. Layout layer and net visibility still apply. The overlay clears
during editing previews and stays outside captures.
Closing the dock restores focus to its toolbar action. [Power Integrity](docs/LAYOUT.md#power-integrity)

### Layout Parasitics

The dock opens in Net. Tabs follow the order Net, Tag, Terminal.
All three tabs show Selection and Parameters. The PCB net field in Net lists assigned
nets and can be seeded from the current copper selection. The canvas picks one
assigned net from visible eligible tracks, vias, fills or pads using the usual
selection filters. The overlap chooser lists eligible net names. The selected
net receives the canvas highlight. Ordinary object selection and editing
pause while the dock is open. Middle or
right drag, wheel zoom, Fit and layer navigation remain available in all three tabs.
An unseeded Net field shows Select a net. The current choice automatically
extracts its copper R/L network.

Terminal picks two distinct assigned pads or through vias on the same net
using the canvas selection filters. The canvas marks them as 1 and 2. A
different eligible terminal starts a new pair after measurement. Terminal 1
and Terminal 2 identify the selected pads or via coordinates in Selection
alongside their PCB net.

Tag offers a color-coded component tag selector. It follows the selected
Visualization tag until the user picks or clears a tag in the dock. Results
lists the net, endpoints and R/L values for each [tagged route](docs/LAYOUT.md#measuring-tagged-routes).
Disconnected pairs display Airwire. Select a row to isolate its connection,
then select it again to restore the full tag. Leaving the tab releases the
path focus. The dock leaves the project's Visualization choices unchanged.

All three tabs share Parameters. Frequency occupies a full row above the paired
Copper thickness and Via plating fields. It starts at 0 Hz in each panel
session and uses the standard frequency unit selector.
Numbered pads use `reference.number` labels such as `C1.1` in the diagrams,
branch tables, pad lists, Terminal picks and overlap chooser.

The dock shows the Signal E scan labeled Calculating… while analysis is pending.
All three tabs use icon buttons for Clear selection, Copy SPICE subcircuits and
Import as Child Sheet. The import action uses an arrow entering a document
and retains its icon during import. Copy feedback uses the shared footer status
area. Clear selection and canvas Escape clear the active tab's selection.
Net and Terminal share the same Connections diagram and table styles. Use Layout
pad centers, via centers and retained junctions to choose each branch’s
direction. Give the visible lines equal lengths where possible. Allow for
loops, label clearance and the available space. Bend obstructed connections
around labels where space permits.
Lines represent electrical connections. Only the Layout canvas shows the actual
copper geometry. The table uses R (mΩ) and L (nH). Hovering or focusing a row highlights its line.

Net shows Connections directly below Parameters. It groups pads and physical
trace junctions by electrical connectivity.
A shared junction has a name, PCB coordinates and copper layer. Parallel rows
identify reduced parallel paths. Islands too large for the reduced diagram
list their connected endpoints. Isolated pads
have their own group. A completed result with no branches says no connections
between pads.

Terminal shows a Branches count of one for the measured route. Equivalent
resistance is the two-terminal value across all copper paths at the selected
frequency. Route length is the distance along the shortest path.
The single Connections row shows the resistance and partial inductance of that
path.

Copy SPICE subcircuits and **Import as Child Sheet** require a completed result
tied to the current board, revision, selection, geometry and frequency. Copy
uses the complete modeled islands in Net and the selected route in Tag or Terminal.
Import checks project capacity, adds a block to the current sheet, opens the
new child in All and fits the imported network. On-grid rows and columns size
to their symbols, values and endpoint labels. Net adds one series R/L pair per
reduced connection. Tag and Terminal add the pair for the selected measured route.
Copy remains available above the import limit.

A changed selection, thickness, frequency or accepted revision clears the
obsolete result and recalculates when the active tab's inputs are valid.
Switching tabs cancels the inactive request and keeps each tab's picks for
the same accepted board.
A board edit clears terminal picks. IME composition pauses analysis and blocks
clipboard and import actions. Errors remain visible until the inputs change or
a new request starts. Closing the panel, leaving Layout, deactivating the
project, pending Source, project close or plugin disable ends the panel session
and cancels its pending analysis. [Copper R/L networks](docs/LAYOUT.md#copper-rl-networks)

## Assembly view

### Toolbar and retained view

In Assembly and Model, place the 17 px Create sketch icon first, followed by
a divider. Modeling commands use icons with tooltips and accessible names. The idle CAD group contains 2D drawing, 3D primitives and Solid modifications, followed by separate Measurement and History groups.

- Use the existing File menu for handoff between editors. Disable Save, Save as and Close project while a project save is in progress. A busy file notice names the file and asks the user to close it in the other editor.
- Assembly primitives are Box, Cylinder, Sphere and Cone. **Create sketch → Extrude and cut** starts the stock and cutter workflow. Keep profiles and local history in the drawing workflow. Review the final dimensions and appearance in Properties. For existing solids, General offers the supported sketch actions. Geometry edits individual machining parameters in place, starting on the selected feature. Keep the name and footprint in General and the material, color and opacity in Appearance.
- Assembly keeps the main toolbar in place throughout sketch editing. Group phase commands and settings in one or two rows in the upper-left tool sheet. Keep additional fields and errors reachable on narrow canvases. Component Model switches its toolbar by phase. Show the Sketch mark in the accent color where space permits. Pair a pencil with a partial profile for Sketch. Draw the profile tools with construction points, center marks or tangent edges so the silhouettes read at 17 px. Highlight the selected face of the XY, XZ and YZ cubes. Give each phase one primary action. Use a single word for actions. Give each command a descriptive accessible name and tooltip. Where the toolbar is narrow, replace the text with a single icon and retain the accessible name and tooltip. During a contour operation, Update takes the place of Finish and the tool sheet close button cancels just that operation. Show Extrude with the profile actions after the profile is finished. Show only Views and Objects during plane setup, profile review and extrusion. Prevent project history changes during feature editing.
- Solid modifications offers Treat edges and Boolean operations. List Union, Difference and Intersection directly. Keep each command, its fields and confirm/cancel icons in a single upper-left row aligned with Layout tools. Omit a separate title, logo and captions. Keep the main toolbar and sidebar in place. Omit persistent tool instructions while keeping validation errors visible. The canvas menu offers Fillet, Chamfer, Move, Rotate, Duplicate, Delete and Pan when available.
- Menus expose currently available actions. Pan remains available with pending Source or Properties drafts; Interaction is selected only when no tool or Pan is active. There is no STEP export toolbar button.

Retain camera, projection, visibility and scene across view/project/Home; hidden views pause rendering and consume current data on reveal. Orthographic projection and silkscreen default on. Loading real STEP replaces approximate packages without resetting the camera; model resource diagnostics use the shared Error/Warning categories, and preview failures remain errors. Component loading shows the actual processed component count and current reference. In editable Assembly, loading and export progress occupy the flexible center of the bottom status row between the rule summary and Grid, without a canvas-top status overlay. Read-only and standalone previews without an editor footer retain inline progress. Visualization tab changes retain the scene and in-flight loading progress. A failed CAD preview shows a dismissible notice at the bottom right. Re-entering Assembly or showing CAD again retries the failed geometry. Unrelated bodies keep their own results. EMC uses its [pinned offline models](docs/LIBRARIES.md#step-access-and-previews). Clicking an exposed board surface in Assembly selects Board and reveals Board thickness (mm), edited through the same validated PCB transaction and project undo. Layout does not show board thickness when nothing is selected. Board picks respect occlusion and the body selection filter. The thickness draft remains mounted while docks/views are hidden; pending Source/close/stale board state blocks writes. Board/copper/mask/silk reflect thickness, cutouts and drills; copper fills use 80% opacity. [Layout](docs/LAYOUT.md) owns supported models and CAD geometry.

Fit uses visible world bounds, including transparent covers and excluding hidden/suppressed objects, with a finite empty fallback. Fit and Isometric view use the equal-axis isometric direction, native Z up, and clear inertia. Space on the active canvas invokes Fit once per press; inputs, overlays, composition and held pointer gestures retain keyboard ownership. Projection changes preserve pose, orbit target and target-plane scale. Zoom/PNG preserve the camera. A lower-left three-dimensional ruler shows native X/Y/Z axes with thin rounded axis strokes and one small circular labelled endpoint per axis in muted red/green/blue. Its origin stays fixed in the lower-left overlay while its axes scale around that intersection. The overlay sits 4 px above the drawing bottom and occupies 112 × 116 px with a fixed centered millimetre value below the axes, 18 px above the drawing bottom and sharing Layout scale typography. It rotates with the camera and selects preferred engineering lengths that keep its arms between 28 and 42 px before projection at the camera target plane, including extreme zoom levels; zoom, projection and resize update its scale without moving the number. The ruler stays outside picking, Fit and image export. Editable Assembly reports model and preview results through the ARC popup and the shared footer counts. Preview errors retain their Retry actions. [Design rules](docs/DESIGN-RULES.md#assembly-checks) owns ARC settings and diagnostic coverage.

### Visualization and selection

Visualization has Views/Objects/Nets/Tags tabs, initially Views, retained through hiding and navigation. Arrow keys and Home/End navigate tabs. Only the active panel is exposed. Nets uses the Layout controls. Keep the full list height when highlighting a network. Show trace warnings and errors inline. Net inspection is local to Assembly.

In Views, six equal buttons surround a matching Isometric button. Place Top and Bottom directly above and below it, Left and Back at the upper left and right, Front and Right at the lower left and right. This arrangement follows the projected directions of the Assembly ruler. Each 20 px cube highlights the face seen from the named direction using the active profile’s Accent color. Isometric uses three shades of that color to distinguish the top, front and right faces. Hover and keyboard focus lift the highlighted faces slightly without moving the camera. Reduced motion makes the change immediate. Keep all seven labels visible and stack them below the cubes when space is tight.

Place Ortho, Render and Explosion in one row of three equal-width buttons below the view presets. Center the icons above the labels and tint each pressed button with the accent color. Ortho toggles orthographic projection and remains available alone during 3D feature editing and in Model. While Render is on, show Samples, Scale and Rotation in three compact rows below the buttons. Align these rows and Distance on the same label, ticked ruler and right-aligned value columns. Use the pointer cursor over clickable ticks and the thumb. Keep the rulers stationary when toggling either group. When both groups are open, scroll Views just enough to expose the distance control without moving the canvas. Drag to preview a Render value and release to apply it. Escape cancels the drag. Keyboard adjustments apply immediately. Full lighting and colour controls remain in Settings → Render. The viewport uses WebGPU for interaction, selection, live preview and final presentation. Assembly, library model previews and standalone STEP drawings keep their canvas and view on automatic device recovery. A persistent failure displays the cause in the bottom-right notice. Re-enter Assembly to retry. Render defaults off. Enabling it starts progressive path tracing as described in [Layout](docs/LAYOUT.md). The editable view remains navigable during shader preparation. Camera gestures use a live studio preview and retain the same framing as the accumulating image. Preserve visible features behind clear acrylic in both the editor and Render. Preparation, sampling and export progress appear in the center of the bottom status row. Errors use the bottom-right notice. Completion clears the render status text while retaining the image and pressed toggle. The button retains its busy state during model import and preparation. A Render request waits for component and advanced CAD imports before creating its tracing scene. Import progress remains visible. Re-enter Assembly to retry failed imports. Camera and display changes restart accumulation, while hidden views pause it. Starting a CAD tool or creating an unapplied CAD geometry draft switches Render off to reveal the editable preview; enabling Render requires an idle CAD view. PNG export waits for the completed current image and cancels retryably when its view or basis changes. The setting survives navigation within the mounted project and remains independent of native design data and undo. Presets retain orbit target, zoom and projection. The Objects tab has independent eye controls for CAD solids, Components, Board body, Copper, Solder mask and Silkscreen, followed by Reference plane. The final Reference plane row uses a 14 px grid icon, the same spacing and no separate divider. The original XY reference plane below the PCB defaults visible. Its visibility is retained per project through view/sidebar switches, without changing camera, native content or undo. Copper jointly controls tracks, pads, vias and filled copper zones across all copper layers. Each control covers both board sides and defaults on. Shared 14 px swatches use the rendered board material palette: laminate beige, copper gold, the current mask tint and silk off-white. Selecting the PCB shows a Solder mask row below Board thickness in Properties. The color field aligns with Board thickness and matches its width and height. The Green preset and Reset to default restore the original solder mask tint. Enter or leaving the input previews a valid tint. Escape restores the current tint in the input. Components use the neutral estimate colour; CAD solids uses current solid colours, or the material palette when empty. Toggling visibility retains camera and geometry, updates Fit/picking/annotation visibility, and stays outside native data, undo and recovery. These actions keep Visualization expanded. The [Explosion button](docs/LAYOUT.md#exploded-presentation) defaults off. Show the Distance ruler only while Explosion is on. Its right-aligned value and unit share a compact readout with no idle outline or divider. Focus reveals the shared quantity editor. Keep an invalid distance draft when hiding the controls. Component separation automatically uses transformed model surface area on either side of the PCB; no component-side selector is shown. Multiple models of one footprint share a direction. Ambiguous or unavailable geometry retains the footprint side. This is a bounded geometric estimate, without collision or disassembly validation. Zero restores the assembled pose while keeping the controls open. Positive distance separates the stack vertically. It separates each native copper layer, mask and silkscreen in physical Z order around the fixed board core, then components. CAD solids, including enclosure panels, retain their original assembly positions and geometry. Internal copper on four-layer boards uses evenly spaced display depths, without claiming stackup accuracy. Exploded solder mask retains the assembled lacquer tint and lighting over a dedicated opaque board-colored backing with the same apertures. It does not switch to the brighter raw lacquer color. The backing is hidden at zero distance; pad/drill apertures remain open. Explosion changes only retained presentation; camera, visibility, picking, Fit and measurements follow the displayed positions. It is excluded from native files, undo, recovery and STEP. Board thickness and project Undo/Redo remain available while exploded; accepted edits rebuild the physical layers and component bases using the current thickness while retaining explosion distance, selection and camera. Other geometry editing resumes at zero distance; drafts/active tools block changing explosion settings.

Assembly Selection uses the shared two-column checkbox grid. All items supports mixed state. Left-click toggles a category. Right-click a category to isolate it, as in Schematic. Use Solids for CAD bodies and component instances, Faces for CAD surfaces and Edges for all CAD edges including straight lines and curves. Show a single CAD solids visibility row with an eye, without a count or expandable list.

Filter changes exit Pan, clear only ineligible selections and cancel conflicting tools. Edge treatments pick eligible edges; Boolean tools pick eligible bodies; finishing/cancelling restores ordinary picking. Creation never enables filters or selects ineligible results. Busy commits and unapplied Properties drafts block filter changes. Depth and transparent-cover occlusion still apply.

### Sketches and grid

Sketch starts with XY/XZ/YZ and an Offset in millimetres along the plane normal from the model origin. Each plane defaults to 0 mm in a new sketch. Valid typing updates a translucent plane surface, boundary/axes and the status bar plane/coordinate readout immediately. Invalid input hides the preview and disables Start. Choose a plane in the Assembly tool sheet or the Model toolbar. Assembly plane setup keeps Close and omits the collapse button. Keep Offset, Profile and Close in the upper-left tool sheet. Its heading shows the active tool and workplane during drawing. Preserve the visibility of the right sidebar and the inspected object. Show its Properties above the profile list. When there is no inspected object, guide the user through drawing and finishing a profile in the empty state. Pause conflicting edits while a CAD tool is active. Mark the Properties heading with a small lock and keep saved field values readable in the muted text color. Remove the lock when the tool ends. Keep the Visualization and Selection headings in 2D and replace their contents with sketch controls. Keep the underlying view and its drafts mounted. Draw on plane uses Start. Hexagon and Hexagon with bore accept millimetre dimensions and Use. Starting aligns the retained camera orthographically to that plane and enables rectangle, circle or closed polygon drawing on the shared canvas. The workplane stays fixed during drawing. During drawing, closing the settings hides the fields and preserves the commands and draft. Reopen it from the Sketch icon or by choosing a drawing tool. Exit beside Finish discards the current sketch and returns to the previous view. The status bar shows the snapped local preview cursor with X/Y, X/Z or Y/Z labels matching the plane. Leaving drawing clears the coordinate readout. Finished profiles and extrusion show their own mode names.

Keep the current assembly visible behind the orthographic drawing. Use the shared canvas colors, accent selection, thin grid and crosshair. Align view and Space refit the workplane. In Visualization, use eye controls for Grid, PCB layers, Components and CAD solids, followed by the Opacity ruler. Draw component → Model shows Grid and the available Pads, Imported models and CAD solids. Omit Opacity when there are no references. Selection uses the shared checkbox grid for Grid snap and Drill snap, or Pad snap when a footprint has pads. A snap ring identifies the current target. Respect an explicit disclosure choice across feature changes. Keep the primary action pinned. As the toolbar narrows, shorten the Sketch mark to its icon and collapse the primary action to its accessible icon. At the smallest widths hide the mark and scroll the other tools horizontally.

Keep the drawing free of persistent dimension labels. Measure sketch temporarily replaces the editing controls with Profile and Points in the upper-left tool sheet. Show one measurement at a time. Done restores the previous settings and local draft. [Layout](docs/LAYOUT.md#model-cad) defines target selection, snapping and editing.

Machining profiles use the same canvas and tool sheet. Choose shapes in the toolbar and change the plane in the heading when supported. Pair the coordinate and size fields. Omit a one-item profile list. Give longer lists the unused space when Properties is empty or collapsed. List only in-plane dimensions during sketching. Include depth in the 3D machining list and Geometry selector. During feature work in Model, show the selected solid name in the Properties heading. Use Profiles for the list when Properties already identifies the solid. Show each slot or countersink on one row. Number only repeated shapes. Omit profile, selection and vertex totals. Show the plane when the list spans multiple planes and highlight the matching outline on hover or focus. Up and Down move between rows, Home and End reach the first and last, and Enter selects. Show the selected profile, the other cuts on that plane and dashed reference edges. Finish returns to the 3D profile. Edit sketch reopens the drawing and retains typed values. The user can set a feature locally, continue with another cut or commit the part.

Show **Angle** in degrees on rotatable XY cuts and list nonzero angles with the profile dimensions. Rotate the measurement lines with the cut and keep the text upright. For a single cut, place **Pattern** beside the angle or the other dimensions. A linear or circular pattern reveals the instance count and step or pivot fields in tab order. Highlight the original and its copies together, measure the original first and keep one active row until the pattern is applied. Use the same sketch history and input composition guards for these fields. On wide canvases, let the tool sheet grow to fit Measure and Align beside the machining commands, Exit and Finish.

- After the first closed contour, Next contour chooses Union, Difference or Intersection for each next contour. Draw the outer region first, then choose Difference and draw circles or other closed contours for cutouts. Up to six ordered contours share one workplane and extrusion depth. Changing drawing tools retains completed contours; Undo sketch edit cancels the current stroke or restores the previous contour/edit state, while Clear sketch clears the draft and can itself be undone. Local sketch history retains up to 32 states. The resulting region outline is a bounded display tessellation; circular contours remain analytical in the accepted recipe. There is no dedicated Hole tool or Holes property.
- New blank sketches start with Rectangle. Reopening a profile starts in Select profile. Pick a contour on the canvas or from the profile list. Highlight its original outline in the accent color and retain trimmed portions of other inputs as dashed references. Edit contour groups its dimensions with its Boolean operation. Only contours after the first expose an operation. Dragging translates it in 0.5 mm increments. The center fields use the active workplane axes. Width and Height resize rectangles and scale polygons about their center, while Diameter resizes circles. The preview retains contour order and corner treatment. Across flats keeps a regular hexagon symmetric. Update records size, center and operation together as one local undo step. Field Escape restores the value at focus, and canvas Escape cancels the adjustment. Pointer cancellation restores the values from before that drag. Apply or cancel staged changes before switching contours or finishing the sketch.
- Edit sketch corners offers Fillet and Chamfer for a closed rectangle or polygon. Treat edges uses the same icon menu in 3D. Both match the Schematic electrical marker menu, with a corner triangle on the trigger and an icon beside each choice. Selecting a command starts it in the upper-left tool sheet. Type changes the treatment during editing. Switching type keeps selected corners or edges and the entered value. Select the contour and a corner on the canvas within eight pixels, or use the profile list and Corners selector for one/all corners. The selected contour and original indexed corners are highlighted. Radius or distance updates a local outline preview. Update accepts that exact valid draft. The header close action discards the adjustment. Show Remove corner treatment only for a treated contour. Only convex, non-collinear corners are supported; circles have no corners. Overlapping or excessive treatments remain retryable errors. Unapplied or invalid operations block Finish. Field Escape restores its focus value; canvas Escape cancels the operation first, and IME Enter/Escape cannot apply or discard it.
- Finish ends drawing for new and existing sections. Restore the previous 3D view and projection, keep the outline in its workplane, and offer Fit profile. Space invokes the current Fit command. Fit profile and Fit extrusion center the feature below the open tool sheet and leave room for the depth handle. Hide the drawing's profile list and show the 3D visualization drawer again. Keep distance, direction and depth handles out of the 2D editor.
- Extrude starts a separate 3D operation from that profile. Reuse an existing solid's saved depth. Show section limits and a draggable depth arrow on the canvas. Enter exact values in the upper-left tool sheet. Cancel returns to the finished profile. Edit sketch resumes drawing. Profile validity does not depend on extrusion distance. Create adds one solid in one undo edit. Update replaces the edited geometry in place. Unfinished planes/profiles remain local drafts.
- Drawing owns the left pointer. Escape cancels an active stroke and retains completed profiles and the inspected object. Plane setup, finished profiles and extrusion allow 3D orbit.
- Rectangle and Circle accept either drag-and-release or two clicks. The first click retains an anchor and live pointer preview; coincident points or a flat rectangle remain unfinished without a solid-validation error. The second valid point completes the profile. Escape clears an unfinished gesture; Finish requires a valid completed profile.

Ordinary Assembly interaction, completed profiles and extrusion show a finite XY reference plane 0.05 mm below the PCB bottom face. It uses theme-aware minor/major grid lines, a boundary and thicker axis strips without letter annotations: X is red and Y green. Ground height follows PCB thickness, independent of CAD bodies, component models and board visibility. The ground grid, axis intersection and symmetric plane edges are fixed to the PCB outline center and size, independently of component or CAD bounds and of zoom-dependent grid density; this display reference leaves native coordinates unchanged. Plane setup replaces the ground with its translucent workplane boundary/axes; sketch drawing uses a grid aligned and anchored to that workplane. Finish restores the ground. Footer Grid remains available and offers 0.5/1/2/5/10 mm or Off, default 0.5 mm. Off hides reference grid lines while retaining the plane surface and axes, or hides sketch grid lines while drawing. The independent Reference plane switch hides its surface, lines and axes together. Spacing is independent of Schematic/Layout; visibility is shared. Display lines coarsen by powers of two with zoom. Grid changes preserve camera/geometry and CAD's 0.5 mm snapping. The ground stays outside picking and Fit; its finite display bounds extend camera clipping separately from physical bounds. PNG export retains the visible ground and omits transient workplanes.

### Solid and edge editing

When nothing is selected, use the shared empty state in Properties. Open Solid properties on General. Group Name, Footprint, sketch and cut commands, Move, Rotate 90°, Duplicate, Position and Rotation in that order. Show only supported commands. Geometry collects dimensions, editable operands, treatments, machining parameters and the separate Locate solid action. On machined Boolean bodies make stock and recognized cuts selectable in Feature. Show editable dimensions and local cut coordinates for the selected profile. Highlight that cut on the solid while its fields are valid. List Result and the individual Boolean operands in the same Feature selector. Show the selected operation or dimensions directly. Changing tabs preserves the camera. Appearance contains the material and display fields. For [panels](docs/LAYOUT.md#panel-labels), show a compact Panel labels section with Add, a selector for multiple names, the active terminal name with Pick label position and Remove, two coordinate fields, height and quarter-turn rotation. Use contrasting strokes on a dark backing, preserving solid selection and the view. Retain the active fields on invalid or stale input. Components use the shared component Properties editor, including Footprint and Model assignment. Drafts and stale errors survive hiding. Field Escape restores only edits since focus while retaining other drafts, tool and selection. Pan cancels tools and Annotation but retains inspection, drafts and previews. Placement or duplication reveals the new solid's Properties without stealing focus and replaces component inspection. Tool start and cancellation retain inspection.

Use amber for hover and blue for selection. Keep the line thin under zoom
and leave a wider target for picking. Display the selected edge or face and
its measurements as read-only Properties. Avoid repeating tooling there.
Treat edges accepts a preselected edge, a face perimeter or a canvas pick.
Focus and select the radius or distance. Preview changes before confirmation.
Additional picks toggle edges on the working solid in the canvas. Omit
edge selectors and chips from the command row.

Boolean Target and Tool follow ordered canvas picks or the two labeled selectors in the tool sheet. Show each body name on one line. Offer Swap and Remove. Never infer the second operand. Use owning solids explicitly for face and edge selections. Union/Difference/Intersection show the exact prepared result and replace both bodies in one undo edit. Boolean dimensions are a read-only conservative envelope. Invalid, empty, stale or cancelled results cannot commit.

M picks up; R/Shift+R rotates local Z while retaining dimensions. Immediate Enter commits the current validated preview once. Pointer XY snaps 0.5 mm; numeric XY remains exact through navigation until ordinary pointer movement. Wheel/middle/right navigation remains available during placement; left orbit pauses. Explicit Cancel restores Properties/canvas focus; automatic Source/revision/deactivation cancellation does not steal it. Placement settings use the shared single-row strips with pinned Cancel and translucent previews. Box and Cylinder placement show only dimensions (Length/Width/Height or Diameter/Height) and Close, with no title prefix or name field. All dimensions fit without horizontal scrolling; narrow canvases wrap fields. Name, position, rotation, material and opacity are edited in Properties after placement. Move identifies the solid and shows live position, rotation and Apply. Enter from a valid pose field also confirms the move. Position and Rotation stay visible in solid Properties.

Custom CAD solids expose the shared Color field in Properties alongside material and opacity. Color is an independent per-body RGB override; Use material color clears it. Preview follows the retained local draft. Completing a color edit commits one validated undo edit. IME cannot apply or reset the draft. Primitive placement retains dimensions only.

Enter, leaving a field, or Save commits a valid solid draft once. Choices commit on selection. Sketch opens the local profile on the main Assembly canvas. In Geometry, Sketch addresses the chosen operand. Duplicate offsets 5 mm in XY with fresh IDs. Move/rotate/delete share whole-project undo. Sketch Difference creates cutouts before extrusion. Unapplied Properties drafts block conflicting actions and export. Unsupported edges/overlaps fail unchanged. Exports omit previews/selection.

Solid Properties offers **Footprint** below Name. **None** leaves a
solid independent. The dropdown lists references with package details and
board coordinates. Selecting an option commits the link.
[EMC Flyback](docs/EMC-FLYBACK.md#enclosure-cad) uses editable solids for the
channel, cover and hardware. Independent bodies stay separate in STEP unless
explicitly combined. Arbitrary CAD programs, imported/Boolean topology editing
and whole-assembly simulation are unsupported.

## Source editor

### File navigation

The project-file sidebar groups actual disk paths into nested folders, initially collapsed, including newly discovered folders. Sibling folders precede files; both use case-insensitive natural name order. Toggling folders retains state without selecting files or applying drafts; selecting a file reveals its ancestors. Rows show basenames, full-path accessible descriptions, neutral hover and keyboard focus fills, and a soft accent fill on the active file. Filter files matches the full relative path case-insensitively and lists files with their parent directory below the name. Up and Down move between the filter and visible rows. Escape clears the filter and returns focus to the field. Filtering preserves folder expansion, selection, drafts and editor history.

The file list defaults to 24% of the Source body, between 144 and 224 px. The divider retains at least a 144 px file list and 160 px code area when space permits. Arrows resize, Escape cancels a drag and Home/double-click resets. Width persists across view changes without disturbing drafts, histories or folder state.

### File editing and previews

Open the selected actual native text in local CodeMirror JSON/S-expression/plain highlighting. Each file retains history, selection, scroll and invalid drafts. The toolbar shows icon-only Copy and Apply buttons. For ordinary files, a labelled Save file button replaces Apply. The accessible description distinguishes validation of all pending native edits from writing one ordinary file. File switching retains pending edits. Apply/Save/leaving Source validates the complete pending set as one undo edit. File offers Discard changes in Source, with a compact confirmation for pending native Source or the selected ordinary file. IME blocks applying and discarding. Errors remain editable in a bounded error-tinted region. External replacement resets history while view switches retain it. [Format](docs/FORMAT.md) owns validation and preservation.

Source lists the current project directory with its actual filenames, including empty folders and `footprints`, `models`, `datasheets`, `spice` and `thermal`. Native files keep validated editing. Ordinary text files, including `.scad` with OpenSCAD highlighting, are editable with Save file; project Save also saves pending text files. Each file retains its draft across selection, refresh and view changes. Binary files show metadata; large text shows a bounded read-only prefix with a truncation status. File offers Refresh project files in Source. Source reveal and window focus also reload the directory. Browsing preserves pending drafts. Ordinary file edits stay outside design undo, recovery and automatic Agent presentation; pending changes participate in project close review.

Datasheet PDFs appear at their actual paths. OpenPE does not create a separate
datasheet JSON file in the project. Selecting a PDF opens the local document viewer in the code area.
There is no virtual reference group. Native drafts survive file browsing.

### Code presentation

Use line numbers/folding/brackets/two-space indent, semantic syntax, three-depth bracket colours/matching underline. Symbolic fold controls retain concise hover labels and accessible names. Indent lines or 8% rainbow blocks retain whitespace dots/tab arrows without decorating string contents. Line numbers and whitespace are enabled; lines do not wrap. Presentation never enters copied/saved text. Source uses independent code typography; Escape then Tab can leave focus.

Hidden clean Source defers presentation until reveal; drafts/explicit observations remain current. Export applies valid drafts first; picker cancellation retains those accepted edits/undo while preserving destination/baseline.

## Simulation and Layout Thermal

Shared analysis docks and footers follow the [plugin design specification](docs/PLUGINS.md#analysis-docks-and-footers).

### Pulsim settings

The Schematic Plugins group offers Pulsim and SPICE independently. Selecting
one replaces the other in the sidebar and bottom waveform area. Preserve
source, control, PWM and probe drafts through panel changes, including
invalid values. Show the derived network and group the analysis controls
into collapsible sections. Keep unavailable bindings visible until the user
reassigns or removes them. Show measurements only for a matching completed run.
Use the shared waveform controls with units per trace and suppress crowded
minor tick labels in small plots. [Pulsim](docs/PULSIM.md) owns timing,
measurement windows and retention.

### SPICE settings and probes

SPICE Settings opens above the [editor disclosures](#properties-visualization-and-selection) in the shared Schematic sidebar. Opening and closing preserve the drawing's zoom and position. Duration defaults to ms and Max. time step to µs. Select compatible display units for positive finite timing values. The active simulation profile defines the fields shown.

In a saved project, place the shared **Keep full waveforms** checkbox below the transient fields. Show a short explanation of compact storage, full output for Power Integrity or the pending replacement of a full record. Disable it during lookup, Run or pending Source edits.

Below the settings, show **Project models** only when the current deck uses a declared project library. Wrap long filenames and expose the SHA-256 digest on hover. Use a checkmark and **Saved result loaded** for a verified restore. Clear that status on a new run, a project change or a pending Source draft.

Use **Properties → Setup → Tags** for independent #SPICE and #Pulsim participation. Keep both system rows visible with fixed names and colors, without edit or delete actions. Custom tags retain their normal commands. In Schematic, show each plugin tab only for tagged components when that plugin is enabled. The Pulsim tab edits shared gate PWM settings and available initial currents and node voltages. Keep global sources, controls, probes and timing in the analysis panel. Keep wrapping actionable errors above Run/Stop in the footer.

Saved SPICE, Pulsim and Layout Thermal results show the Signal E scan with reading or preparing text to the left of Run in the fixed settings footer. Loading feedback paints before large-result preparation and clears with its request. The Layout Thermal header omits the Completed label.

Interaction editing and Annotation remain usable. Plain eligible clicks probe; drags/wires/placement never probe. Probes may precede Run; without probe/restore, results reserve no waveform space. Restore opens an initial trace. Live samples retain requested full-duration axis; explicit Stop retains Stopped · Partial results, failure/automatic cancellation discards previews.

### Waveforms and result lifetime

Waveform initially caps at 48% drawing height/340 px, leaving 120 px schematic. The top divider uses the same vertical resize cursor as Rule and supports resize/keyboard/Escape/reset. Header is 40 px with cursor A visible by default, a single Add/Remove second cursor toggle for initially hidden B, one linked-cursors toggle default on, Add/Layout. The second-cursor icon uses two measurement lines and a plus sign. There is no cursor A toggle. Hidden cursor times persist and background cannot create them.

Plots have zoom in/out/region, previous/next, auto/time range. Automatic axes add one faint grid line with a matching numeric tick label halfway between major ticks on both axes for a denser default grid; explicit tick spacing uses only the requested grid lines. Auto layout fits area; explicit 4×3 picker retains empty cells/adds rows; minimum 220 × 128 px. Right-drag pans one history entry; region selection supports one axis under six pixels; Control+wheel or Command+wheel scales time. Trackpad pinch still arrives as Control+wheel. Axis editors open 8 px from the clicked tick or the keyboard-focused axis centre, flipping above and clamping to the viewport when needed. The 232 px panel uses three compact Min/Max/Step rows with separate numeric inputs and unit dropdowns, five significant digits (more only for a narrow range), Autoscale and Apply. Untouched fields retain exact underlying values. Editors validate engineering units/finite bounds/ticks and two samples minimum; IME Enter/Escape cannot apply or dismiss drafts.

Each trace has independent view/history (64 changes); cursor linking only syncs times. Cursor A initially follows the latest available sample in the visible range; manually moving it retains the chosen time across live updates. Cursor B initially targets 0 s and stays there as new samples arrive; hiding and showing it retains its chosen time. Cursors snap native samples, retain identity on crossing and display clamped value/unit labels without visible A/B markers. Reprobes deduplicate. Presentation never enters circuit undo; result replacement resets view history.

Within Schematic Interaction/Annotation, runs and results stay. Closing settings or leaving the active Schematic cancels active work, retains completed or explicitly stopped sessions and discards automatic partials. Setup edits retain the previous result until Run. Circuit or sheet changes and pending Source invalidate it. Restore is read-only and cannot overwrite newer setup. [Simulation](docs/SIMULATION.md) owns run and probe behavior when the sidebar is hidden, supported profiles and identities.

### EMC Analysis

EMC Analysis opens in the [Layout analysis dock](#analysis-dock). Setup,
Findings and Checklist organize the review. Setup declares current net roles
and optional reference copper, explicit decoupling/connector assignments and
editable engineering budgets. Advanced
bindings and limits use compact disclosures. Opening from selected tracks/vias
can seed their single common net. Invalid drafts stay editable while open.
Findings group by check, filter by severity and expose measured evidence,
confidence and remediation.
Available occurrences select and center exact current tracks, vias, footprints
or pads without closing the panel; hidden/filtered targets remain unavailable.
Checklist decisions and reason-required exceptions remain explicit and do not
remove findings or upgrade missing evidence. Report downloads retain the current
board/revision, intent, limits, coverage, decisions and exception reasons.
Coverage stays partial, with scope details and no EMC pass/certification. Editing inputs,
changing revision, hiding or disabling the panel invalidates obsolete work.
Composition, including 229, blocks actions and Escape. Close returns focus to
the toolbar trigger. [EMC Analysis](docs/EMC.md) owns measurements and coverage.

### Layout Thermal

Component power controls automatically choose compatible SI units such as W, mW or µW from the current value, including after SPICE import and saved-result restoration. Zero stays in W. Idle values use three significant digits; editing retains the complete input and holds its unit through focus and composition. Explicit unit choices stay retained, and invalid drafts remain visible. Display conversion never changes canonical watts, imported precision or solver inputs.

All editable quantities use the shared value and unit control. Show only the parameter name in visible labels and include the unit in accessible input names. Component power cells outline the value and unit control alone. Use a two-column grid with 12 px column gaps, 8 px row gaps and a 24 px reference column separated from its control by 6 px. Space categories 12 px apart with 4 px below their headings.

Layout Thermal uses the [Layout analysis dock](#analysis-dock) and retains its
feature session. Opening the panel checks solver availability. The footer
contains Run/Stop and shows Export temperature map PNG for a completed current
field on desktop. **Heat resource** puts the source selector beside its
heading. In Manual, the component power fields sit below the same heading and
use the [shared grouping and disclosure behavior](#spice-settings-and-probes).
Each footprint has an independent power input in W. Click an eligible
reference to select and center its footprint in Layout. SPICE shows the source
selector alone. Switching sources retains the manual list's unit choices and
disclosure state. Run imports the current verified SPICE losses before solving
when SPICE is selected. [SPICE heat inputs](docs/THERMAL.md#spice-heat-inputs)

The **Mesh size** field follows layer thicknesses and defaults to mm.
Enter or leaving the combined control applies a valid value.
[Mesh resolution](docs/THERMAL.md#mesh-resolution)

Fields overlay existing Layout coordinates/camera. A compact upper-left card contains Show temperature, Component outlines, Probe, Front/Back, the field scale, four flat statistic rows and five hottest references without a heading. Selecting a reference or clicking a component in the field highlights its visible body above the raster and displays its reference/PCB temperature at the bottom of that card. Hottest-reference, selected-component and probe rows share a 31 px minimum height including their separator and 4 px vertical padding, with no extra first-row or selected-row gap. Interaction inspects components without dragging their geometry while the field is visible. Probe uses a small crosshair/dot at constant screen size and shows its temperature in the same card; node identity/XYZ remain accessible diagnostics. The canvas contains highlights/markers without floating text labels. Holes/outside triangles stay transparent; clicks probe actual solved nodes. Retain camera navigation, no duplicate mini-map/junction-temperature claim. Desktop Run requires Save; fields/settings never dirty design. [Layout Thermal](docs/THERMAL.md) owns physics/resources/records.

## Annotations

Schematic, Layout and Assembly share the Interaction or Annotation choice within each open project. Source hides the switch and preserves the choice. Switching views keeps marks on their originating drawing. Exiting Annotation or choosing an interaction tool returns the project to Interaction. Analysis picking and pending Assembly edits retain their own tool restrictions.

Annotation uses six icons for element, rectangle, freehand, visibility,
clear and exit. Omit the status caption, count and list button. Keep
numbered pins keyboard-reachable and clamp the nonmodal input to 340 px.

- Schematic and Assembly element annotations use blue outlines following visible geometry, including curves/irregular shapes; captures retain the outline without a rectangular element frame.
- Layout element annotations share Interaction's geometry colour, contrast, widths and opacity. They do not add a blue bounds box.
- Element drag rectangles share the view's selection paint and directional dashes. Explicit rectangle/freehand annotations retain blue region marks.

Comment text stays local until Add, Update or Enter accepts it into the Agent composer. Shift+Enter inserts a newline; Escape discards the unaccepted local draft. Composition cannot commit.

Accepted comments queue without auto-submission, up to four immutable screenshot attachments in the originating session. Preserve IDs/properties/view/fingerprint and stale previews; Source blocks capture/hidden geometry cannot contribute. Send submits pending attachments. Retry reuses only the attachments from the chosen message. Marks never edit/dirty/undo/export geometry.

Schematic and Layout annotation element picks and object membership follow Selection eligibility. Layout element picks share Interaction's point ranking and three-screen-pixel surface tolerance. Element marquees share its directional geometry and layer eligibility. The element tool creates no annotation when a click or marquee finds no eligible objects. Changing filters clears ineligible live highlighting and rejects captures started under older eligibility. Saved screenshots and comments remain previewable. Explicit rectangle/freehand tools may capture regions without eligible elements.

Schematic/Layout marks follow world geometry. In Assembly Annotation mode, left-click or drag to annotate. Right-drag to orbit the same target without changing the zoom or leaving Annotation mode. Show a grabbing cursor during rotation and stop on release or Escape. Scroll over the drawing or a pin to zoom as in Interaction mode. Ignore wheel input during a drag and keep scrolling in the comment editor and list local to those controls.

Assembly captures the current camera and hides screen-space marks when the camera, projection or display changes. Images and comments remain available. Returning to the matching view restores the marks. Never cross-render views. Use centered 32 px crosshair and ordinary grabbing on pan.

With Solids enabled in Assembly Selection, click a visible CAD solid with the element tool to attach that solid and its rendered outline. The click resolves the front visible object using Assembly's depth-ordered picks. Rectangle and freehand tools continue to capture screen regions. A saved solid attachment retains the original solid ID, name and captured properties when its appearance or geometry changes.

## Dialogs and native actions

Use shared Dialog/Select, not browser alerts/ordinary native messages. Modal HTML makes background inert. On desktop, dim below the titlebar and blur only the clipped application content, excluding the caption from filter sampling even at fractional display scales. Retain the titlebar's seam-covering paint during modal display to match the native controls' rounded physical-pixel edge. The caption and native window controls retain a consistent sharp boundary without a blurred dark band. Without a desktop titlebar, use a dimmed, blurred full-viewport backdrop. Anchored panels have transparent backdrops. On-demand dialog modules show a cancellable shared modal while loading, preserving background input blocking and focus return. Full settings and editor windows use the shared `Dialog` dimensions from `--dialog-width` and `--dialog-height` in `app/globals.css`, initially 1000 × 720 px. Library choosers, List, Git, Rule, Settings and component-model browsers use this full mode. Compact dialogs fit their content height. Save/close confirmations, rename forms, plugin confirmations and other short actions use `compact` at 360 px. About uses `compact` with `wide` at 560 px, including while loading. Centered dialogs leave 24 px on each side of the available viewport below the desktop titlebar. Anchored contextual panels retain their intrinsic or content-specific dimensions and an 8 px viewport margin. All modes share 10 px corners, 12 px insets, fixed headers and footers, and scrolling content. Use the shared sizing modes and common header/footer chrome.

Every popup window, including Git, Settings, About, library choosers, confirmations, annotations and waveform-axis editors, resizes from all four edges and all four corners. The header places Close in the upper-right corner. Resize targets stay invisible, with the corresponding edge/corner cursors and no special bottom-right mark. Dragging the titlebar moves the window with its current size and focus. Keep it inside the viewport and below the desktop titlebar. Escape or pointer cancellation restores the position before a drag, while IME composition cannot cancel it. Dragging an edge changes that dimension; dragging a corner changes both. The opposite edge or corner stays fixed, including windows initially placed above or near an anchor. Keep the existing minimum widths and a 160 px minimum height, capped to the available viewport; anchored windows retain an 8 px margin. Content scrolls inside the resized window. Arrow keys resize by 16 px, Home/double-click resets the original size and placement, and Escape cancels the current resize without closing the window. IME composition, including key code 229, cannot resize or reset through keyboard input. Retained dialogs keep their chosen size and position when reopened; viewport changes clamp them back into view. Window sizing is presentation state and never changes design data. `scripts/check-dialog-resize-ui.mjs` covers the shared resize, movement and cancellation gestures.

Shared headers and footers use secondary surfaces and soft rules. Each single-row band matches the editor mode bar height (`--workspace-header-height`, normally 44 px including the outer frame pixel). Center controls with 12 px horizontal and at least 4 px vertical padding. Allow extra height for wrapped actions and titles. Headers use the heading typography token and 20 px command icons in a 28 px framed slot. Empty states use bounded, padded secondary surfaces.

Right-aligned dialog footer actions use visible labels, including secondary
actions such as Cancel and Reset to default. The local plugin command dialog
pairs its Run label with the [shared Run icon](#analysis-dock). Buttons share the
30 px minimum control height and grow to fit their labels. The row can wrap in
narrow windows.
Compact headers use an unframed 20 px icon. Compact text actions share a
seven-em minimum width, including while busy. Editing footers use text for the
rightmost action and 30 × 30 px icon buttons for the other actions. Analysis
footers follow the [analysis dock](#analysis-dock) rules. Give each action a short
native `title` and an accessible name.
Keep status, progress and errors visible beside the actions. Confirmations identify
the affected document or item in a plain content row. The title, item name and
one-line summary share a text column. Header and item icons sit in a shared
column. Narrow windows provide the complete summary through its native tooltip.
Longer consequences, such as plugin removal details, expand below it.

OS pickers grant access with English titles and format-specific filters. Open project accepts KiCad project and PCB files through the [native reader](docs/FORMAT.md). File Export offers Schematic netlist (XML) for an open project. With a PCB it also lists Board outline (DXF), Gerbers, Excellon drill files, Stencil Gerbers, JLCPCB, BOM and CPL. OpenSCAD model appears when Model CAD solids exist. Save/Save as own native KiCad project files. Selecting an export validates Source, compiles the requested format and then opens its native picker. Invalid geometry or unsupported output fails visibly before the picker. Cancellation is silent and retains applied Source. Export preserves the destination and baseline.

Routine Workbench actions complete silently, including copy, cut, save, export and draft recovery. Project action errors and warnings appear inline in the app header with a dismiss control. Contextual validation and confirmations appear with their own controls.

The Windows setup wizard uses a compact, DPI-aware native frame, Segoe UI,
neutral surfaces and the Home circuit texture. Header and sidebar icons use
square Signal E rasters at the window's display scale. Short instructions
guide users through folder selection, progress and completion. The finish page
offers an unchecked Launch OpenPE option.

## Settings and appearance

**Settings → Workspace → OpenPE harness** is a switch. It starts on in Workbench. Turning it off opens the chat-only Raw KiCad view with the current Agent and model selection. Turn the switch on in the Raw KiCad header to return to Workbench. Choose one or more KiCad files with the native picker before sending. Show the selected filenames beside Agent detection and selection. Changing the files or Agent starts a new raw conversation and retains the composer draft. Leaving the mode clears the raw selection and conversation. The regular workbench retains its open projects, conversations and drafts. Raw replies display as plain text. Raw KiCad shares the bottom Agent question panel, status and submitted answers described in [Agent conversation](#agent-conversation). The composer keeps model and effort controls, Send and Stop. Keyboard and pointer actions respect IME composition.

Settings uses the [shared centered dialog frame](#dialogs-and-native-actions), a category sidebar that takes 24% of the body within 100–176 px, a 640 px content maximum and a fixed footer. Below 680 px, Appearance, Workspace and Render controls stack below their labels. Render light colours stay beside their labels with intensity below. Below 440 px the category tabs keep their text and omit their icons. The right-aligned footer shows a secondary Apply button followed by the primary Done button. Appearance and Render put Reset before Apply. Apply saves valid Appearance and Render drafts and keeps the current category open. Done performs the same checks and closes Settings on success. Closing with Escape or the header button discards only pending drafts. Appearance Reset saves the default appearance, clears local appearance drafts and keeps Settings open. Workspace, Render, Agent and editor canvas preferences retain their values. Categories distinguish hover from selection; Appearance groups aligned label/field rows in quiet cards with standard control corners. All categories retain their mounted state when switching categories. Agents is the last category and lists all Agent marks/names/states in softly bordered rows without installation small print. The header shows a single refresh icon with **Detect agents** as its tooltip and accessible name. Show the CLI version and selectable path when known. In desktop Settings each row has a folder button to choose a trusted CLI. Mark a chosen path **Custom** and show a reset arrow to restore automatic detection. Both operations take effect immediately after successful verification or reset. Disable competing actions during lookup and native selection. A cancelled choice leaves the row unchanged. Display picker errors in the Agents panel and keep a missing custom path visible with its diagnostic and reset action. Long paths wrap and narrow dialogs stack the actions below the details. Runtime-unavailable diagnostics remain in accessible descriptions. About pairs the OpenPE title with an unframed 20 px Signal E mark. Its body shows the tagline “AI-Native Workbench for Power Electronic Engineer” and the build version from `package.json` on the next line. Its Close action stays in the header. Third-party licenses use a bordered disclosure with stable readable source names and load on first expansion; expanded content scrolls within the dialog.

The Settings categories appear in the order Appearance, Workspace, Render and Agents. Appearance, Workspace and Render share aligned control cards. Dropdown triggers, number fields and color controls match in height and share a 128 px default width. They grow with larger text and stay within the available space. Font family menus display family names and match their triggers. The Source indentation menu sizes to its options. Agent workflow groups the follow-up message mode, desktop notifications and OpenPE harness. The compact mode trigger opens a wider popup explaining when Queue sends a message and which inputs Steer can deliver. Layout contains Layout shadow suggestions. Assembly preview contains the three local geometry limits for editable and read-only Assembly views. Workspace also contains [Highlight transparency](docs/LAYOUT.md#assembly-tag-inspection) for Assembly. Three sliders show right-aligned percentages. Moving right increases transparency. The reset icon in the heading restores all three defaults.

Render groups image quality, studio colours and lighting on one page. Each studio lamp pairs its intensity slider and percentage with a colour field. In this dialog, Render edits and Reset stay local until Apply or Done. Invalid colour text in either Render or Appearance blocks both actions and opens the affected category. See [Assembly rendering](docs/LAYOUT.md#assembly-rendering-and-lifetime) for the controls and limits.

Theme, Accent color, Background and Foreground are drafts scoped to the open Settings dialog and their profile. Color presets, custom adjustments and valid HEX entries update the dialog's fields. Use theme color clears the individual override. Apply and Done save the combined palette in one appearance update. Invalid HEX text stays editable and keeps Settings open. Escape in a HEX field restores its last accepted dialog value. IME composition cannot accept HEX input or activate Apply or Done.

Light, Dark and System choose the mode. The OpenPE theme uses the brand and
canvas colours in the tables above. Graphite uses blue. Paper pairs warm ivory
with brown ink in Light mode and deep brown with cream ink in Dark mode.
Its accent is muted olive green in both modes.
Presets clear colour overrides. Six-digit inputs and shared colour pickers customise
the active profile's paint. Contrast runs from 0 to 100 and defaults to 60.
It adjusts derived text and rules. Schematic symbol references, values, fields, pin text, notes
and the Codex mark follow the actual canvas or panel brightness. Appearance
is presentation state.

Interface font families are System, Bahnschrift, Arial and Georgia. Content can inherit the interface font. Code font families are System, Consolas and Courier New. Styles are Regular, Medium, Bold and Italic. Text size accepts whole pixels from 12 to 20 and applies on Enter or blur. It sets the interface and content sizes together and sets code one pixel smaller with a 12 px minimum. Advanced fields adjust the interface from 12 to 20 px and content and code from 12 to 28 px independently. Typography does not change exported geometry.

**Layout shadow suggestions** is an application-wide switch under Workspace.
It defaults off and takes effect when the setting is saved.

Advanced starts collapsed and includes translucent sidebar opacity (40–100%, default 85%), full-width Home with a capped composer, and Source indentation styles. Smart punctuation defaults off and only transforms newly typed prose, preserving paste, code, units, Source and history. The default appearance follows system motion preferences and uses one profile across light and dark. Saved motion overrides and separate profiles remain in effect until Reset. When separate profiles are saved, edits apply to the active theme.

Colour/number Escape discards local draft and keeps Settings open; elsewhere normal close. Load separately from projects, disable before ready, retain unreadable preferences on failure.

## Plugins page

See the [plugin design specification](docs/PLUGINS.md#page-and-categories) for the overview, categories, details and lifecycle controls.

## References

- [Open Design architecture](https://github.com/nexu-io/open-design/blob/main/docs/architecture.md) and [tokens](https://github.com/nexu-io/open-design/blob/main/apps/web/src/styles/tokens.css) are research references.
- [KiCad schematic painter](https://docs.kicad.org/doxygen/sch__painter_8cpp_source.html) and [PCB painter](https://docs.kicad.org/doxygen/pcb__painter_8cpp_source.html)
- [Local design research and provenance](references/README.md)
