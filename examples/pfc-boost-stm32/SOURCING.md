# Boost PFC · Component selection

**嘉立创EDA/EasyEDA官方库（JLCEDA/EasyEDA Official Library）** · [JLCEDA](https://lceda.cn/) · [EasyEDA](https://easyeda.com)

See [JLCEDA-NOTICE.txt](JLCEDA-NOTICE.txt) for the full catalog attribution and [NOTICE.txt](NOTICE.txt) for hardware provenance. Library rights remain with their respective owners.

## How to read the inventory

[SOURCING.csv](SOURCING.csv) lists every reference once across the complete drawing set. 82 reference positions have 47 distinct order codes. The last identity check was on 2026-12-23 UTC. These are selection records, not stock, price or assembly guarantees.

In OpenPE, select the JLCPCB catalog in the component chooser. Search by the exact LCSC Part # and compare the manufacturer, part number and package. A row marked LCSC uses the OpenPE LCSC pricing provider by exact manufacturer part number. Package text is left blank when the provider gives no package.

The native symbol and its linked footprint carry the order code. The KiCad footprint column identifies the installed KiCad land pattern. Alternate library pin counts can include mounting pegs, shared terminals, exposed pads and test features. Inspect pin one, lead forming, ratings, polarity and clearances before hardware use.

Simulation-only parts, mounting holes, copper features and unspecified DNP positions have no order code. Valued DNP options keep their selection for reference. Off-board accessories are listed separately from placement data.

## Assembly notes

L1 uses the [Murata 1422514C dimensions](https://docs.rs-online.com/6760/0900766b81675048.pdf#page=1), with 28.7 mm lead spacing and 1.3 mm holes. C11/C12 use [Panasonic ECWFA2J105J](https://industrial.panasonic.com/jp/products/pt/film-cap-electroequip/models/ECWFA2J105J) at 22.5 mm. R1 is a 330 Ω Vishay AC05 at 25.4 mm. The footprints, adjacent routes, copper and fit models follow those choices.

K1/K2 are [Songle SRD-12VDC-SL-C](https://s3.amazonaws.com/snapeda/datasheet/SRD-12VDC-SL-C_Songle_Relay.pdf#page=2) with 12 V coils. The five 1.3 mm holes use the Form C arrangement. The AC marking does not establish a DC interruption rating at this bus voltage. Do not energize this study.

A1 is the external [LCKFB-DKX-STM32F103C8T6 board](https://item.szlcsc.com/24005615.html) C22396880. Its two 20-pin headers face the component side to mate with J5 and J7. The [kit guide](https://wiki.lckfb.com/zh-hans/dkx-stm32f103c8t6/beginner/) shows the loose headers. The carrier requires inverted installation with USB-C facing L1. Read [the pin map](A1-PINOUT.csv) from the USB-C end. Check the module revision and clearances separately. Leave USB and SWD disconnected.

U4 feeds 5 V to J7.18. The A1 regulator shown on page 2 of the C22396880 product sheet supplies the 3.3 V logic rail at J7.20 and J5.3. Leave the alternate U7 unpopulated to avoid driving the same rail twice. Its part number is retained as a DNP option. The available output current, headroom and thermal margins of the module require hardware review.

J5/J7 are the two Samtec socket rows. C3/C20/C21/C22/C27 and R2/R22/R37 are unspecified DNP sites. No electrical values or order codes are assigned to these eight sites.

This is an unqualified study for offline simulation and inspection. The enclosure and markings are illustrative.
