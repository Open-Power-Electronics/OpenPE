# Project Rules and check reports

[Documentation](../README.md) · [Design rules](README.md) · [Design](../../DESIGN.md)

See [design rule checks](README.md) for coverage, completeness and how to locate a finding.

[Project Rules dialog](#project-rules-dialog) · [Rule reports](#rule-reports) · [Counts and completeness](#counts-and-completeness)

## Project Rules dialog

The mode-row **Rules** button is the project rules entry. It opens the [shared full dialog](../design/controls.md#dialogs-and-native-actions) on the current editor's **Schematic**, **Layout** or **Assembly** tab. Source opens Schematic. Left Arrow and Right Arrow cycle the tabs. Home and End select the first and last tab. IME composition, including key code 229, blocks tab activation.

Each tab shows **Severity levels** with a checklist icon on the left and **Numerical limits** with a number-input icon on the right. The number-input icon shows a `1` and up and down arrows inside a field outline.

- **Schematic** groups severity settings under Pin & net checks, Wiring & markers, and Symbols & pins. Its **Numerical limits** section displays “No settings available.”
- **Layout** groups severity settings under Copper connectivity, Outline & keepouts, Footprint courtyards and Component placement. Numerical limit groups are Component placement, Copper & tracks, Holes & vias, Board edge and Silkscreen. The Component clearance row pairs its 0 mm default with its own severity selector and shares the project draft.
- **Assembly** shows the severity for **No model assigned** under **3D models**. Its **Numerical limits** section displays “No settings available.”

Narrow dialogs stack the columns in that order. Very narrow dialogs scroll horizontally to show complete rows. Keep group headings, body-size labels and editing controls on one line, with the label at the start and the controls at the end of each row. Each group sorts rows by current draft severity in the order Error, Warning and Off. Rows with equal severity keep their original order. Severity selectors and their menus use the same red circle and amber triangle as the reports. Numeric fields show two decimals and retain full precision. Board threshold fields sit beside their severity selectors.

The tabs share one project draft. The footer's Reset action opens a compact confirmation. The confirmation explains the reset and offers Close, Cancel and Reset. Cancel receives initial focus. Confirming Reset stages the default rule settings and replaces the current draft. Cancelling retains the draft and returns focus to the footer’s Reset button. Done applies the project's validated draft and closes Rules. If a threshold is invalid, Done selects Layout and keeps Rules open. Active IME composition keeps Rules open. Dismissing the dialog retains unapplied drafts in the current session.

## Rule reports

The Error/Warning summary at the left of the editor footer toggles a non-modal Rule popup. The popup sits 4 px from the drawing or Source region’s left edge and 8 px above the footer. Its width shrinks from a maximum of 384 px. A complete current report with zero findings fits its content up to 240 px or 45 vh, whichever is smaller. When it fits its content, focus moves from the resize grip to Close Rule if needed. Other states start at up to 240 px and retain their adjustable height.

The invisible top edge uses the vertical Agent divider cursor. The header has icon-only Run/Recheck, Full screen and Close Rule actions. The Run or Recheck icon stays visible during checks. Opening focuses Close Rule. Full screen fills the schematic canvas, PCB canvas, Assembly preview or Source content region edge to edge with square corners.

The Agent conversation, editor toolbar, docks and status row remain available. Exit full screen and Escape restore the docked size. Locating a finding restores the docked report before revealing the canvas. Close Rule in either mode and Escape while docked return focus to the footer summary when available. See [refresh timing](README.md#automatic-and-manual-checks) and [locating and cancellation](README.md#locating-and-cancellation).

### Counts and completeness

The shared [footer control](../../components/rules/RuleStatus.tsx) separates semibold Error and Warning counts with a hairline. A complete current report with zero errors uses the Accent color for its check and zero count. Warnings can still be present. The panel displays an accent check and **No violations** only for a complete current report with no findings.

| State | Indication |
| --- | --- |
| Positive counts | Errors use red. The warning triangle is amber for a positive count and gray for zero or unknown. |
| Missing or stale report | Omit unknown counts. The error icon is a neutral circle. Show **Not checked** before a first check. A stale report awaiting automatic refresh has no status label. |
| Checking | During visible checks, a spinner replaces each of the two footer icons. The report shows one spinner. The checking label is available to assistive technology only. Reduced motion keeps the spinners stationary. |
| Failed | Show **Check failed**. A failed [Assembly preview](README.md#assembly-checks) retains known errors. |
| Incomplete or truncated | Mark the panel **Partial report**. Zero errors use a neutral circle. Retain the issue counts without implying the checks passed. |

### Finding rows

Each category title shows its highest severity with a red error icon or amber warning triangle. Findings are compact, indented rows with neutral bullets. A separator with a small gap on each side distinguishes categories. Each locatable row is a single button that supports pointer and Enter/Space activation. Rows with no location target are read-only. Report text and identifiers wrap within the popup. Reports scroll vertically with arrow-key support after Tab focus. Accessible names retain the full diagnostic, and descriptions include the individual severity.

Findings with the same rule ID or diagnostic code share one heading at their first report position. Each finding keeps its own row, severity and locate target. Single findings show the name within the row. ERC shows component references, pin numbers and net names when available. DRC shows networks, layers and objects with any measured value and its minimum. ARC shows the component reference or layer when available. Runtime failures can include actionable details. Grouped findings without other details use their location or a numbered finding label.

Opening the report loads the panel on demand. A locatable row selects the [target in its editor](README.md#running-and-locating). IME composition blocks row activation.
