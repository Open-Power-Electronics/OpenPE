# Active-Clamp Forward · Component selection

**嘉立创EDA/EasyEDA官方库（JLCEDA/EasyEDA Official Library）** · [JLCEDA](https://lceda.cn/) · [EasyEDA](https://easyeda.com)

See [JLCEDA-NOTICE.txt](JLCEDA-NOTICE.txt) for the full catalog attribution and [NOTICE.txt](NOTICE.txt) for hardware provenance. Library rights remain with their respective owners.

## How to read the inventory

[SOURCING.csv](SOURCING.csv) lists every reference once across the complete drawing set. 0 reference positions have 0 distinct order codes. The last identity check was on 2026-12-23 UTC. These are selection records, not stock, price or assembly guarantees.

In OpenPE, select the JLCPCB catalog in the component chooser. Search by the exact LCSC Part # and compare the manufacturer, part number and package. A row marked LCSC uses the OpenPE LCSC pricing provider by exact manufacturer part number. Package text is left blank when the provider gives no package.

The native symbol and its linked footprint carry the order code. The KiCad footprint column identifies the installed KiCad land pattern. Alternate library pin counts can include mounting pegs, shared terminals, exposed pads and test features. Inspect pin one, lead forming, ratings, polarity and clearances before hardware use.

Simulation-only parts, mounting holes, copper features and unspecified DNP positions have no order code. Valued DNP options keep their selection for reference. Off-board accessories are listed separately from placement data.

## Assembly notes

Upstream BOM identifies a part from the original drawing. OpenPE revision identifies added parts and revised values. No order codes have been assigned for this design. Custom package envelopes use pad positions and approximate dimensions. The editable sources are in `sources/`.

This is an unqualified study for offline simulation and inspection. The enclosure and markings are illustrative.
