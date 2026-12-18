# Schematic hierarchy test fixture

`hierarchy.kicad_pro` has two first-level sheets and one nested sheet. Tests use
its native files to check hierarchy admission, netlist export, pin editing and
thumbnail rendering.

The circuit and sheet layout were drawn for OpenPE and are licensed under
[Apache-2.0](../../../LICENSE). The embedded `Device:R` and `Device:C` symbols come
from the pinned KiCad 10.0.0 starter library and retain the
[KiCad Libraries License and design exception](../../../resources/kicad/10.0.0/symbols/LICENSE.md).
