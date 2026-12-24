# EMC Flyback mounting hardware

OpenPE builds `M3_8mm_StandOff_Assembly.step` from the three mounting solids
in `scripts/emc-flyback-model-cad.ts`. Dimensions follow Chengmin Li's
[EMC Flyback demo](https://github.com/ChengminLi/AI-PCB-layout/tree/e1b9a64ac9ac306647fa30094932fb792d17e373/examples/emc-flyback-demo)
under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).

The 8 mm hexagonal support has a central bore. Both screw heads are
simplified, with no shafts or threads. The three solids share a local axis.
Z = 0 lies on top of the 1.6 mm board. MH1–MH5 use the same geometry with
zero offset, zero rotation and unit scale. Assembly retains the material
and color of each editable CAD solid.
