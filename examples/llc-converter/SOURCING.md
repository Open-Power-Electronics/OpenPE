# LLC Converter · Component selection

**嘉立创EDA/EasyEDA官方库（JLCEDA/EasyEDA Official Library）** · [JLCEDA](https://lceda.cn/) · [EasyEDA](https://easyeda.com)

See [JLCEDA-NOTICE.txt](JLCEDA-NOTICE.txt) for the full catalog attribution and [NOTICE.txt](NOTICE.txt) for hardware provenance. Library rights remain with their respective owners.

## How to read the inventory

[SOURCING.csv](SOURCING.csv) lists every reference once across the complete drawing set. 201 reference positions have 92 distinct order codes. The last identity check was on 2026-12-23 UTC. These are selection records, not stock, price or assembly guarantees.

In OpenPE, select the JLCPCB catalog in the component chooser. Search by the exact LCSC Part # and compare the manufacturer, part number and package. A row marked LCSC uses the OpenPE LCSC pricing provider by exact manufacturer part number. Package text is left blank when the provider gives no package.

The native symbol and its linked footprint carry the order code. The KiCad footprint column identifies the installed KiCad land pattern. Alternate library pin counts can include mounting pegs, shared terminals, exposed pads and test features. Inspect pin one, lead forming, ratings, polarity and clearances before hardware use.

Simulation-only parts, mounting holes, copper features and unspecified DNP positions have no order code. Valued DNP options keep their selection for reference. Off-board accessories are listed separately from placement data.

## Assembly notes

U11 uses [Infineon 2EDR8259XXUMA1](https://www.infineon.com/assets/row/public/documents/24/49/infineon-2edr8259x-datasheet-en.pdf) in a 14-pin package. The original drawing used 16 pins, including two absent positions. The output-side pins, copper and model now match the fitted driver.

C4 uses [Vishay VY1332M59Y5UQ63V0](https://www.vishay.com/docs/28537/vy1series.pdf#page=2), 3.3 nF, Y1, 15 mm maximum diameter, 10 mm inline lead spacing. The surrounding components and fan-out were moved. D8/D15/D16 are the unidirectional [Bourns CDSOD323-T15](https://www.bourns.com/docs/Product-Datasheets/CDSOD323-TxxC.pdf), with cathode at the protected node.

C_start1 uses [YMIN SLA3R8L4060820](https://www.ymin.com/uploads/files/20230506/c214df47b1e0cf42ef6b85c0d31cf0c5.pdf), 40 F at 3.8 V in an 8 × 20 mm can. This replaces 25 F. Charge time and pulse-current compatibility remain unverified. M1 is the external 12 V SF6025SM12 fan. The JP1 model joins 1 to 2. J5 and J5.1 are the board and cable halves of the XT60 pair.

F1 fits the two F1.1/F1.2 clips. JP1, NT1/NT2 and the test pads are copper. Q3/Q4 retain the staggered lead forming of the source board. Review [the upstream build notes](UPSTREAM-BUILD-NOTES.md), including the reported resonant-capacitor failure. Do not energize this study.

**T1 is a custom assembly.** Use the [winding sheet](T1-WINDING.md) and [inspection record](T1-INSPECTION.csv). Only the two core halves T1.1 and T1.2 have catalog codes. The two printed bobbins, isolator, litz stock T1.3–T1.5 and finished transformer require separate fabrication or sourcing. Keep the project’s transformer directory with the drawings.

This is an unqualified study for offline simulation and inspection. The enclosure and markings are illustrative.
