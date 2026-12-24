# Battery Balancer · Component selection

**嘉立创EDA/EasyEDA官方库（JLCEDA/EasyEDA Official Library）** · [JLCEDA](https://lceda.cn/) · [EasyEDA](https://easyeda.com)

See [JLCEDA-NOTICE.txt](JLCEDA-NOTICE.txt) for the full catalog attribution and [NOTICE.txt](NOTICE.txt) for hardware provenance. Library rights remain with their respective owners.

## How to read the inventory

[SOURCING.csv](SOURCING.csv) lists every reference once across the complete drawing set. 230 reference positions have 35 distinct order codes. The last identity check was on 2026-12-23 UTC. These are selection records, not stock, price or assembly guarantees.

In OpenPE, select the JLCPCB catalog in the component chooser. Search by the exact LCSC Part # and compare the manufacturer, part number and package. A row marked LCSC uses the OpenPE LCSC pricing provider by exact manufacturer part number. Package text is left blank when the provider gives no package.

The native symbol and its linked footprint carry the order code. The KiCad footprint column identifies the installed KiCad land pattern. Alternate library pin counts can include mounting pegs, shared terminals, exposed pads and test features. Inspect pin one, lead forming, ratings, polarity and clearances before hardware use.

Simulation-only parts, mounting holes, copper features and unspecified DNP positions have no order code. Valued DNP options keep their selection for reference. Off-board accessories are listed separately from placement data.

## Assembly notes

U201 uses BQ79616PAPRQ1. The 64 signal and supply pins and exposed pad 65 are retained. The connector numbers follow the board-side mating orientation. Preserve the pin 1 marks and verify the harness independently.

J201 and J401 use [M80-500 series](https://content.harwin.com/asset/d4ebb836-b6ed-4f77-9fa4-5aa8f7c8ae78/DRG-01208-Technical-Drawing-Datasheet-M80-500-pdf.pdf) signal holes. J501 and J502 use [M80-5T10442MC](https://www.harwin.com/products/M80-5T10442MC). All four use 0.70 mm holes at 2 mm pitch. Check the polarising key and row numbering against [Harwin C005, Appendix 1](https://content.harwin.com/m/af82fc432c606a31/original/C005-C005XX-Component-Specification-Datamate-M80-and-M83-Series-2-00mm-4-00mm-pitch-High-Reliability.pdf#page=6) before making a harness.

Use the wide-terminal RCL1225 resistors for the fitted bleed paths. R603 uses ERA3AEB184V (180 kΩ, 0.1%). Optional links and alternate input components are listed as DNP. Do not populate every catalogued part simultaneously.

This is an unqualified study for offline simulation and inspection. The enclosure and markings are illustrative.
