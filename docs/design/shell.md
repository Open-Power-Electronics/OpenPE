# Application shell and settings

[Documentation](../README.md) · [Design](../../DESIGN.md)

The shell frames each project and its Agent conversation. See [Home](../projects/home.md) for opening projects and [conversations](../agent/conversations.md) for session navigation.

[Dimensions](#dimensions) · [Caption, rail and File menu](#caption-rail-and-file-menu) · [Editor modes](#editor-modes) · [Conversation and right docks](#conversation-and-right-docks) · [Independent windows and status](#independent-windows-and-status) · [Settings and appearance](#settings-and-appearance) · [About](#about-openpe)

## Dimensions

| Area | Dimensions |
| --- | --- |
| Minimum/review windows | 1100 × 740 / 1480 × 920 and 1120 × 760 px |
| Desktop caption/app header | 30 / 52 px |
| Rail | 44 px; 36 px targets; 20 px icons; 2 px gaps |
| Conversation list | 264 px popup / 224 px pinned column |
| Conversation/editor headers | 44 px, growing together with typography |
| Editor inset/toolbar/status | 12 px / shared 35 px minimum for both rows |
| Toolbar controls | 30 px square; 17 px icons; 10 px corners |

## Caption, rail and File menu

The 30 px charcoal desktop caption contains Back, Forward and the File/Edit/View/Help menus. In the editor, Toggle sidebar sits at the left of the caption immediately before Back. Windows and Linux use a hidden title bar with native overlay controls. macOS uses `hiddenInset` traffic lights at (12, 8); caption content starts 78 px from the left, that strip is not a drag region, and clicks there pass through to the buttons. Menu labels stay light over a subtle dark hover/open surface in every theme.

Omit long title/logo there but retain native identity and close protection. Browser/non-overlay surfaces omit the caption. Back/Forward covers Home, active Schematic/Source and files opened from an answer, with pending-Source validation. Blank caption space is draggable; controls are not. Command shortcuts accept Control or Command through `lib/command-modifier.ts`. The macOS application menu provides Hide and Quit. Command+Q uses the Quit role, which closes the window through the same unsaved-work review as the close control.

Closing the last window quits on macOS as well: the single window owns the service, grants and history, and there is no windowless session to reopen.

### Project header

The 32 px Signal E mark aligns with the rail and opens Home by pointer or keyboard. Its accessible name is Open Home. In the editor, the project name follows the mark's column after a 4 px gap. Use semibold type at the shared heading size (16 px by default) and truncate long names to one line with an ellipsis. On Home and Plugins, the mark sits above the rail. With the compact header, the Home panel leaves a 12 px gap below the caption or the top of the browser viewport, matching its right and bottom margins.

Plugins starts immediately below the caption or at the top in a browser. The browser File menu sits below the mark. When a file is selected, expand the header across the window with the project name and a Close project button. Save/Save as/Export/Close remain available in File. The mode switch and Close project sit at the far right after the optional File menu. Both use compact borderless 30 px controls with a 6 px gap, a transparent resting surface and centered 16 px icons.

The mode switch shows a pencil and ruler labelled Draw component in the project editor and a canvas frame with an editing pencil labelled Edit project in component drawing.

Close project uses a standalone X in the error colour. Center the 9–10 px cross in the 16 px icon box so it stays visually lighter than the mode switch. Hover or keyboard focus reveals the matching label to the left through the shared 180 ms width and 140 ms fade transitions. Close retains its right inset as either label expands. Reduced motion reveals labels immediately. Hover, focus and pressed fills follow the icon colour. Keep accessible names without duplicate native tooltips and retain the protected project-close flow.

### File, Edit, View and Help

File groups New project and Open project, the desktop-only [Import Altium Designer…](../projects/README.md#altium-designer-import) command, the available Recent, Examples, Reference circuits and Local projects submenus, then Save, Save as, Export and Revert project to last save. Source adds [file actions](../projects/source.md#file-editing-and-previews) before Close project, which appears last in its own group. The submenus use Home's Recent history and example catalog order. Opening preserves other projects' drafts and activates an already-open example. Caption and fallback File share the same menu definition and current actions.

Edit groups Undo and Redo, Cut/Copy/Paste/Delete, then Select all and Find. A schematic selection adds Duplicate, Move, Rotate, Mirror horizontally and Mirror vertically. Settings appears last. Keep shortcut metadata available to assistive technology and disable actions that the current target cannot use. Edit operates on the last focused workspace field or drawing. Text fields and Source keep their own editing and undo history. Schematic Cut uses the existing selection removal and project clipboard. It publishes the clipboard only after the removal commits. Layout and Assembly use their available drawing commands. Control or Command with Z, X, C, V, A and F invoke the corresponding commands. Ctrl+Y and Ctrl/Cmd+Shift+Z redo design edits. Delete acts on the current editing target and Ctrl/Cmd+, opens Settings. Composition blocks Edit shortcuts and menu activation.

View groups Home and Plugins, the editor views and the left and right panel controls. Help opens [About OpenPE](#about-openpe). Caption menus share typography, muted icons and chevrons with distinct highlighted and selected fills. Selection menus reserve space for the selection check. Hover, click or Right opens children. Left or Escape returns one level before Escape closes the root menu.

### Editor shortcuts

Use Control or Command for the Ctrl combinations below. The active project handles each key once. Dialogs, open menus and input composition block background commands. In split view the active pane owns the view and dock shortcuts.

| Shortcut | Action |
| --- | --- |
| Ctrl+Shift+S | Show or hide the left conversation panel |
| Ctrl+Shift+B | Show or hide the active right dock, including Draw component |
| Ctrl+Shift+E | Show or hide the file list when Source is active |
| Ctrl+1 through Ctrl+4 | Select Schematic, Layout, Assembly or Source in the active pane, in that order |
| Ctrl+5 through Ctrl+7 | Open List, Git or Rules, in that order |
| `Ctrl+\` | Split the editor or close the active pane and keep the other view |
| Ctrl+S | Save |
| F12 | Save as |

View and split shortcuts follow the same [Source validation](../projects/source.md#file-editing-and-previews) as the corresponding buttons. Toggling panel visibility keeps pending drafts.

### Project rail and context menus

The Home, editor and Plugins rails start with a house icon labelled Home, followed by New project, Open project, Plugins and scrollable project entries. Highlight Home on the Home screen. The Home button and header mark share the same navigation and preserve the project and its drafts. In the editor without a desktop caption, place Toggle sidebar at the top of the rail with 4 px before Home. Leave 4 px between project groups. The project divider has 8 px of space on each side. Update available appears above Agent and Settings when present.

Keep the rail 44 px wide and its 36 px buttons centred while scrolling. Use 20 px folder icons without lettering. Show an open folder for the active project and closed folders for all others. Switching projects through a folder or conversation closes the previous folder and opens the new one together over 200 ms. Keep the tab fixed as the front edge moves. Switching conversations within one project leaves the folder still. Reduced motion switches immediately. For folders with visible conversations, use a 36 × 28 px folder button and 36 × 24 px conversation buttons directly below it. Centre the first ring 26 px below the folder centre. Connect them along the same vertical axis with a 1 px line that leaves a gap around each ring and stops at the last conversation in each project.

Project context menus start with New session and Show conversations, followed by Pin/Unpin. Pinned projects and their conversations sort before other projects, retaining opening order within each group; unpinning restores opening order. A pinned folder uses the same Accent color as a pinned conversation ring. Its entire rounded project group, including all subordinate conversation rings, has one continuous accent tint that strengthens on active, hover and focus states.

Project pinning persists in workspace recovery without changing the active project, conversations, native files or dirty state. Rail controls retain full accessible names and descriptions.

Home, the editor and Plugins use the same rail. Hovering or focusing an action reveals its name without moving the rail or page content. Resting on a project shows its name and [conversation list](../agent/conversations.md#conversation-list) together in one popup. Keyboard focus on a folder shows its name alone. If the current project's conversations are already visible in a pinned column, its folder also shows only the name on hover.

The shared [name popup](foundation.md#copy-keyboard-and-focus) floats 10 px to the right of its icon or conversation ring, vertically centred. It leaves the control available for clicking.

Omit redundant Workbench/Components/Quick guide links.

A folder group follows the file actions in the project context menu. **Choose project folder…** opens the system folder dialog for the [project folder](../agent/composer.md#project-folder). Until the project is saved, disable it with the note Save this project first. Once a folder is chosen, the group adds **Show project folder**, which opens it in the system file browser, and **Stop using project folder**, which gives it up. Neither changes the folder on disk. If the folder cannot be found or opened, say so in the operation error.

The Agent popup anchors 8 px right, bottom-aligned/clamped, with a 264 px width, 8 px padding, 10 px outer/row corners and 2 px gaps. Readable rows scroll within the viewport. The Settings rail button opens Settings directly without an intermediate menu.

For [eligible desktop installations](../DEVELOPMENT.md#desktop-updates), show a softly tinted green download button immediately above the Agent icon on Home, Plugins and in the editor. Activating the button starts the download and opens a shared compact progress dialog. Closing the dialog dismisses progress while the download continues, and the rail button reopens it. The dialog closes before the [restart review](../architecture/lifecycle.md#desktop-update-and-restart). Cancelling that review leaves the rail action available. Download failures show an inline error and allow retry.

## Editor modes

In a single editor the mode row places project actions at the right. The actions use 30 px targets with 4 px gaps. List, Git and Rules appear in that order. Views with a right dock add Toggle right sidebar. Source keeps its [file list toggle](../projects/source.md#file-navigation) above the tree. Rules opens the active project's rule configuration. The error/warning summary in the editor footer opens the current check report. Draw component and Close project sit one row above in the application header. The application header and project rail identify the project, and the project rail shows unsaved changes.

File and the project context menu offer Close project. The four Schematic/Layout/Assembly/Source modes occupy a left-aligned row immediately above the drawing tools. Schematic uses one connected RC circuit pictogram with a resistor, capacitor and ground, shared with Git's schematic comparison. Assembly uses an isometric component above a board, shared with Git's assembly comparison and Assembly checks. Both use the same neutral outline weight as Layout's CircuitBoard and Source's Code2 icons.

Leaving Source validates pending native drafts through the shared apply path. Invalid drafts remain visible and block navigation.

### Split editor

In a single editor, select **Split editor** on the mode row after Rules and before any right sidebar control. A short divider separates the project actions from the split button. Its icon shows two separate, equally sized windows with matching header bars and a lightly shaded right window. It shares the sidebar button’s stroke weight and circular hover and focus treatment. The current view stays on the left. Schematic opens alongside Layout. Starting in Layout, Assembly or Source opens Schematic on the right. Both panes show the same project and share its design undo history.

Each pane has all four tabs, its own toolbar and a separate status bar. Selecting a view already open opposite swaps the two views. Click or focus content to activate its pane. Both selected tabs share the surface below. The active pane uses the accent color for the selected icon and label. Edit commands, Find in Preview, rule checks and view navigation follow the active editor. Moving from Source to another editor also runs [Source validation](../projects/source.md#source-transactions).

Use one rounded frame with matching header backgrounds and a 1 px vertical divider. The divider has a 9 px hit area and a centered grip. Drag it or use Left and Right to resize by 16 px, keeping 280 px per pane where space permits. Escape cancels a drag. Home or double-click restores equal widths. Each tab strip switches to icons independently as space narrows. Below 270 px of available header content, tabs can shrink to 30 px with 2 px gaps.

While split, hide the split button and move List, Git and Rules to the project header. Drawing docks start collapsed and can be toggled separately for each view. A short divider separates the dock toggle from the pane close button when both are present. The close icon mirrors the two panes and marks the pane to close with an X. Hover and keyboard focus fill that pane with the error colour, leaving the other outline neutral.

**Close left pane** or **Close right pane** returns the opposite view to full width and restores the single editor's dock preference. The project stays open.

### Shared tab geometry

The four project modes, Properties, Layout and Assembly Visualization, component drawing and library previews share one tab treatment. Horizontal tabs have 8 px top corners and outward base curves that span 18 px on each side and 10 px vertically. Reserve 18 px on both ends of a strip for those curves. Keep one continuous divider below the tabs and adjacent actions.

| Target | Minimum height | Spacing |
| --- | --- | --- |
| Horizontal tabs | Varies by panel | Minimum width 44 px, gaps 6 px, horizontal padding 12 px. Text may shrink or wrap within the panel. |
| Editor modes | 36 px | In the shared header row described below. |
| Properties, Visualization, drawing and previews | 30 px | Vertical padding 4 px and strip-top padding 2 px. Drawing and assignment-preview strips have a minimum height of 34 px. |
| Settings categories | 38 px | Vertical padding 8 px and row gaps 4 px. Rotate the tab treatment toward the content pane. |

Project and component drawing mode strips share the tint in light mode and mix the editor surface with black in dark mode. Their selected tabs match the content below, with semibold icons and text in the profile accent. Properties and Visualization tabs retain their surrounding content background.

Library-preview and Settings strips use the standard panel background. Their selected tabs mix 45% surface with 55% tint and use the same base curves and semibold accent text. Inactive tabs are transparent. Hover and focus use a subtler neutral fill and accent text over 180 ms. Reduced motion makes transitions immediate.

### Header sizing and overflow

Conversation and editor headers share a minimum height of 44 px and grow together with interface typography. The mode row includes the top border in that height, with 4 px top, 18 px leading and 8 px trailing insets. View tabs stretch to the bottom divider. Clip fills and curves within the mode frame without negative margins or an outward bottom shadow. Project actions retain a 4 px bottom inset.

Center the 17 px view and project-action icons vertically. Show all four project view icons and semibold labels together. Tighten horizontal padding as space decreases. When the strip can no longer fit the labels and project actions, hide all four names together and show the name on hover. Keep tab positions stable across selection and focus in both sizes. Use the accent and joined surface to identify the active view. Properties tabs retain the compact reveal treatment.

- Properties tabs align left with their fields, without a leading strip inset or a base curve extending past the first tab. Every Layout selection exposes General, including vias, board-only footprints, board outlines and mixed selections. Empty selections retain the ordinary empty state. Locked objects keep tabs and actions accessible while their property fields remain disabled.
- Visualization tabs use content-based widths and keep complete labels on one line. Larger typography or narrower available space scrolls the strip horizontally while retaining complete labels. The strip clips vertical overflow from tab bases and its divider without creating a vertical scrollbar.

## Conversation and right docks

Toggle sidebar stays in place and retains keyboard focus when hiding or showing the mounted conversation, composer and divider. Sidebar toggles share one rounded outline, mirrored to match the side of the panel, including the PDF reader. A full-height divider marks an open panel. When closed, the divider shortens and moves toward the outer edge. Keep the button transparent at rest with a circular surface on hover and keyboard focus. Respect reduced motion and ignore repeated activation keys and input composition.

The rail keeps its width when the conversation is hidden and the editor starts at its right edge.

Use 6 px hollow rings with a 1 px stroke for inactive conversations. Mark the current conversation with a 4 px filled dot and a 1 px outline offset by 1 px. Conversation rings switch directly across projects. Selecting a conversation reveals its panel. Each project and its rings share a softly tinted rounded group with a hover/active fade and ring-entry animation, disabled for reduced motion. Project and conversation menus share spacing, separators and hover surfaces; Close project and Delete conversation use red text/icons with an error-tinted hover.

Conversation context menus provide Rename, Pin/Unpin, Archive and Delete conversation; pinned rings sort first and use a green outline. Archive hides the conversation without removing its messages/draft; the project context menu restores archived conversations. Running conversations must be stopped before Archive/Delete. Removing the active or last visible conversation selects another or creates an empty one. Custom conversation names and pin/archive flags persist in workspace recovery; conversation management never changes native design or undo.

Home and Plugins omit the sidebar toggle.

The conversation transcript and composer use a 4 px right inset beside the 8 px divider, giving a combined 12 px visible gap to the editor. The conversation defaults to 30% of the width available to it and the editor, after any pinned [conversation list](../agent/conversations.md#conversation-list). The transparent divider supports pointer and keyboard resizing and retains the chosen proportion as the window changes, subject to 328 px conversation and 560 px editor minimums. The horizontal resize cursor appears over the gap and during a drag. Escape cancels the current drag. Double-click restores the default proportion.

In a single editor, Schematic, Layout and Assembly split into two bordered regions with an 8 px Properties gutter. Their top edges sit flush against the tab strip and share its single divider. The mode row owns the rounded top frame and its side edges. Each drawing region and dock owns its own side and lower borders. The enclosing editor has no additional border, background or shadow across these regions. Exposed lower corners use the shared 10 px radius.

Collapsed dock headers omit their lower rule, sharing the next header's top rule or the dock's bottom border; the first Properties header shares the mode divider when it sits at the top. The left region contains editing tools, drawing and its status row. The right dock uses the shared panel shadow. It contains the retained Properties, Visualization and Selection sections and the active editor plugin panel when one is open. Grid stays at the right edge of the drawing status row.

Full-height right docks exist in Schematic/Layout/Assembly. Toggle right sidebar sits at the right of the mode row, before Close pane in split view, and controls the visibility of the entire dock. Its pressed state uses a quiet hover surface. Omit it in Source/Home/Plugins and views without a dock. Hiding retains per-project selection, drafts and preferred widths. Pending Source permits visibility controls. Dock resizing preserves drawing positions in screen pixels. Window resizing keeps the Schematic and Layout drawing centers and pixels/mm.

| Dock/panel | Default/minimum width |
| --- | --- |
| Schematic Properties | 300/280 px |
| Layout Appearance | 300/280 px |
| Assembly Properties | 300/280 px |
| List window | Shared dialog/340 px |
| Visualization/Selection | Current sidebar width |

All three drawing docks default to 300 px and resize up to 480 px, retaining at least 160 px drawing space. The full-height Properties gutter is the resize hit area, with a quiet 2 × 32 px grip centered horizontally and vertically. The grip strengthens on hover, focus or drag and uses the shared 24 px horizontal resize cursor. The dock keeps the same gutter grip and preferred width with or without a plugin panel. Headers/footers stay fixed. Arrow keys resize by 16 px, Home/double-click resets and Escape cancels a drag. Schematic and Layout share a preferred width per project so the drawing edge stays fixed when switching between them. Assembly retains its own preferred width. Hiding a dock preserves its width setting. Cancellation, deactivation and unmount release the divider resize cursor.

## Independent windows and status

List, Git and Rules share window sizing, headers, footers and resize behaviour. Each window repeats its project-action icon in the header. Rules uses the clipboard check icon and groups Reset and Done at the right of the shared footer. [Dialogs and native actions](controls.md#dialogs-and-native-actions)

List uses the shared centered dialog dimensions with a scrolling body below its fixed header.

EditorStatusBar uses shared surface/top rule, 4 px vertical/10 px horizontal padding: the compact Error/Warning rule summary left, live drawing coordinates centered across the drawing footer in medium-weight interface text with tabular numbers, view controls and actual draft/recovery state right. In narrow drawing footers, coordinates stay between Rule and Grid on the same row. Long coordinate text truncates with an ellipsis. If the controls exceed the footer width, the row scrolls horizontally and brings the focused control fully into view.

Assembly loading/export progress temporarily occupies the center while active. Schematic, Layout and Assembly use the same 26 px minimum-height, 10 px corner treatment for Rule and Grid, with a quiet neutral fill and a hairline border.

The center shows plain coordinates with an extra 8 px between the two axis readings. Rule and Grid strengthen their borders and fill on hover, focus and while expanded. Use the [shared rule counters](../rules/controls.md#counts-and-completeness) and [report refresh rules](../rules/README.md#automatic-and-manual-checks) in every editor. Assembly reports plane-aware cursor coordinates during sketch drawing. All three editors keep their status row inside the left drawing region.

The right dock extends beside that row to the region bottom; hiding the dock expands the drawing and footer together. Draft status and preview errors precede Grid. The last control has a 4 px right inset matching the vertical inset. Assembly keeps [Grid](../assembly/controls.md#ground-and-workplane-grids) available in every tool. The Grid trigger pairs a 14 px grid icon with the current spacing or Off in medium-weight tabular text.

Clicking the control or using the shared Select keyboard controls opens a content-sized menu with compact tabular labels and the current value selected. The menu sits 8 px above the status bar and 8 px in from the drawing region’s right edge, at the same height as the Rule popup. It scrolls vertically when space is limited. All three editors share this treatment.

Omit completed Draft saved and Connectivity captions. Source places the rule summary beside its line/column readout without an extra row; its right-side format/encoding readout omits indentation width. Pointer/camera readouts update independently of retained drawing.

Workbench operation messages appear in a compact non-modal popup inset 8 px from the active status bar’s right edge. Leave 8 px above the status bar. The popup follows the drawing area when the right sidebar opens, closes or resizes. Its width fits within the status bar’s width. On Home, anchor the popup to the lower-right corner. Keep focus on the current control when the popup appears. Wrap long messages and let their text scroll inside the popup. Keep the latest message available until dismissed or cleared by the originating operation. The short entrance transition follows the shared motion preference.

## Settings and appearance

The [Settings dialog](../../components/SettingsDialog.tsx) opens on Appearance → Theme. Opening from chat goes directly to Agents. Categories and tabs mount on first visit and retain pending values and scroll positions until close. Preferences load separately from projects. Disable controls until their values are ready and preserve unreadable preferences on failure.

| Category | Tabs and controls |
| --- | --- |
| [Appearance](#appearance) | Theme, [Fonts](#fonts) and [Home](#home) |
| [Workspace](#workspace) | [Schematic](#schematic), [Layout](#layout), [Assembly](#assembly) and [Render](#render) |
| [Agents](#agents) | Agent workflow, notifications, harness mode and provider connections |

Settings uses the [shared centered dialog frame](controls.md#dialogs-and-native-actions), a category sidebar that takes 24% of the body with a text-aware minimum of at least 100 px and a 176 px maximum, a 640 px content maximum and a fixed footer. Below 680 px, settings controls stack below their labels. Render light colours stay beside their labels with intensity below. Below 580 px the category tabs keep their text and omit their icons. The right-aligned footer shows a secondary Apply button followed by the primary Done button.

Distinguish hover from selection in the sidebar. Use Up and Down to change categories, Left and Right to switch tabs and Home or End to reach the first or last item in the focused list. All categories share aligned label and field rows in quiet cards with standard control corners. Keep one label per setting. Use accessible descriptions for additional guidance and show errors beside the affected controls. Dropdown triggers, number fields and colour controls use the same height and a 128 px default width. They grow with larger text and remain within the available space. Font menus match their triggers and display family names. The Source indentation guides menu sizes to its options.

### Applying settings

**Apply** checks the Theme palette and Render drafts and leaves Settings open. **Done** performs the same checks and closes on success. Invalid colour text blocks both actions and opens the affected tab. Escape in a colour or number field discards that local draft and keeps Settings open. Elsewhere, Escape or the header close button dismisses Settings and discards pending drafts. Changes already saved remain in effect. During IME composition, Enter cannot accept HEX input or activate Apply or Done.

Keep **Reset** at the top right above the scrolling content. It restores the active tab and keeps Settings open. Theme, Fonts, Home, Schematic and Layout reset independently. Assembly restores preview limits and highlight transparency. Render Reset stays local until Apply or Done. Editor grids, schematic layers and render rulers keep their values. In Agents, Reset restores Queue and turns off smart punctuation and notifications while preserving conversation pinning, harness mode and provider paths.

### Appearance

On **Theme**, the compact **Mode** selector changes the appearance immediately. Choose System, Light or Dark. **Theme**, **Accent color**, **Background** and **Foreground** remain drafts scoped to the current profile until Apply or Done saves the palette in one update. A preset clears existing colour overrides. Use a colour picker or six-digit HEX entry for custom colours. **Reset** inside a colour picker clears that colour’s override. Invalid HEX text stays editable and Escape restores the field’s last accepted value.

The OpenPE theme uses the brand and canvas colours in the [visual foundation](foundation.md#drawing-and-data-colours). Graphite uses blue. Paper pairs warm ivory with brown ink in Light mode and deep brown with cream ink in Dark mode. Its accent is muted olive green in both. Contrast ranges from 0 to 100 and defaults to 60. It adjusts derived text and rules. Schematic references, values, fields, pin text, notes and the Codex mark follow the actual canvas or panel brightness.

The **Interface** group controls contrast and translucent sidebar opacity (40–100%, default 85%). The default appearance follows system motion preferences and uses one profile across light and dark. Saved motion overrides and separate profiles remain in effect until Reset. When separate profiles are saved, edits apply to the active theme.

#### Fonts

Interface font families are System, Bahnschrift, Arial and Georgia. Content can inherit the interface font. Code font families are System, Consolas and Courier New. Styles are Regular, Medium, Bold and Italic. **Base text size** accepts whole pixels from 12 to 20 and applies on Enter or blur. It sets the interface and content sizes together and sets code one pixel smaller with a 12 px minimum. Typography fields adjust the interface from 12 to 20 px and content and code from 12 to 28 px independently. Typography does not change exported geometry. Under **Code**, **Source indentation guides** chooses Lines or Blocks.

#### Home

**Content width** previews **Centered** and **Full width** using the selected column count. Both keep the composer centered at the same [maximum width](../projects/home.md#home-layout). **Cards per row** uses six compact radio previews for the [shared column count](../projects/home.md#project-cards-and-recent). Each shows two rows of cards. Mode and both Home groups share the accent border and check mark for the selected preview. Use arrow keys to change the selection within each group.

### Workspace

#### Schematic

**Left button drag** controls dragging in Schematic and Layout. Choose Drag any object, Drag selected objects or Draw selection rectangle. [Layout footprint picks](../layout/controls.md#picking-movement-and-camera) also allow direct footprint drags in either drag mode. **Show subsheet previews** controls the [child drawings inside sheet blocks](../schematic/README.md#sheet-titles-and-thumbnails).

#### Layout

**Show placement suggestions** enables [off-board placement previews](../layout/placement.md#placement-suggestions) across projects. It defaults off and takes effect when the preference is saved. **Show scale bar** controls the distance scale in the [Layout canvas](../layout/README.md#layout-tools-and-navigation).

#### Assembly

**Preview limits** sets the [three local geometry limits](../assembly/README.md#board-meshes-and-preview-limits) in editable and read-only views. [Highlight transparency](../assembly/README.md#assembly-tag-inspection) has three sliders with right-aligned percentages. Move right to increase transparency.

#### Render

Group studio colours and lighting on one page. Adjust samples, resolution and light rotation in the Assembly editor under Views → Render. Pair each lamp’s intensity slider and percentage with a colour field. See [Render settings and output](../assembly/rendering.md#render-settings-and-output) for controls and limits.

### Agents

**Agent workflow** groups smart punctuation, [Queue and Steer](../agent/composer.md#queued-messages-and-steering), [desktop notifications](../agent/README.md#steering-settings-and-notifications) and **OpenPE harness**. Smart punctuation defaults off and only transforms newly typed prose in the composer, preserving paste, code, units, Source and history. The mode menu matches the trigger width. Accessible option descriptions explain message timing and which inputs support Steer. Turn off OpenPE harness on desktop to enter [Raw KiCad chat](../agent/README.md#raw-kicad-chat).

**Providers** shows provider marks, names and states in a single card with row dividers. Keep installation details in [provider discovery](../agent/README.md#provider-discovery).

The Providers heading shows a single refresh icon with **Detect agents** as its tooltip and accessible name. Show the CLI version and selectable path when known. In desktop Settings each row has a folder button to choose a trusted CLI. Mark a chosen path **Custom** and show a reset arrow to restore automatic detection. Both operations take effect immediately after successful verification or reset. Disable competing actions during lookup and native selection.

A cancelled choice leaves the row unchanged. Display picker errors in the Agents panel and keep a missing custom path visible with its diagnostic and reset action. Keep the name, version and path on one row. Truncate long paths with an ellipsis and show the full path on hover. Narrow dialogs stack actions below the details. Runtime-unavailable diagnostics remain in accessible descriptions.

## About OpenPE

About pairs the OpenPE title with an unframed 20 px Signal E mark. Its body shows the tagline “AI-Native Workbench for Power Electronic Engineer” and the build version from `package.json` on the next line. Its Close action stays in the header. Third-party licenses use a bordered disclosure with stable readable source names and load on first expansion. Expanded content scrolls within the dialog.
