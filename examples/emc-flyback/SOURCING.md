# EMC Flyback · Component selection

**嘉立创EDA/EasyEDA官方库（JLCEDA/EasyEDA Official Library）** · [JLCEDA](https://lceda.cn/) · [EasyEDA](https://easyeda.com)

See [JLCEDA-NOTICE.txt](JLCEDA-NOTICE.txt) for the full catalog attribution and [NOTICE.txt](NOTICE.txt) for hardware provenance. Library rights remain with their respective owners.

## How to read the inventory

[SOURCING.csv](SOURCING.csv) lists every reference once across the complete drawing set. 84 reference positions have 50 distinct order codes. The last identity check was on 2026-12-23 UTC. These are selection records, not stock, price or assembly guarantees.

In OpenPE, select the JLCPCB catalog in the component chooser. Search by the exact LCSC Part # and compare the manufacturer, part number and package. A row marked LCSC uses the OpenPE LCSC pricing provider by exact manufacturer part number. Package text is left blank when the provider gives no package.

The native symbol and its linked footprint carry the order code. The KiCad footprint column identifies the installed KiCad land pattern. Alternate library pin counts can include mounting pegs, shared terminals, exposed pads and test features. Inspect pin one, lead forming, ratings, polarity and clearances before hardware use.

Simulation-only parts, mounting holes, copper features and unspecified DNP positions have no order code. Valued DNP options keep their selection for reference. Off-board accessories are listed separately from placement data.

## Assembly notes

Q1 uses IRF520NPBF in the bottom-mounted TO-220 site. The original drawing uses an IRF540N symbol with the same G/D/S order. U3 is TL431AIDBZR in SOT-23. Keep the case contact at MH5 distinct from the four mounting holes.

The right-angle Cliff jacks have one electrical connection and four mechanical pins. The [Keystone miniature test points](https://www.keyelco.com/category.cfm/Test-Points-color-keyed-Thru-Hole-Mount/Miniature-Style/id/747) use 1 mm mounting holes. Pin numbers in alternate CAD libraries may include the mechanical pins.

This is an unqualified study for offline simulation and inspection. The enclosure and markings are illustrative.
