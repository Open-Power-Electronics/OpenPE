# LM25017 Fly-Buck

[All examples](README.md#catalog) · [Project](../../examples/references/lm25017-wson8-flybuck/lm25017-wson8-flybuck.kicad_pro) · [Schematic](../../examples/references/lm25017-wson8-flybuck/lm25017-wson8-flybuck.kicad_sch) · [Layout](../../examples/references/lm25017-wson8-flybuck/lm25017-wson8-flybuck.kicad_pcb) · [SPICE](TESTBENCHES.md#home-profiles-and-verification-scope) · [Datasheets](../components/datasheets.md#coverage)

Compare a directly regulated rail with a secondary winding and its own return.

## Design review

On the primary, follow U1 through L1 to C8 and J2 (VOUT1 and GND). On the secondary, follow L1 through D2 to C7 and J3 (VOUT2 and GND2). Compare the R5/R6 feedback divider with C5 and the network around R4. Inspect the two returns separately in Layout.

## SPICE experiment

V1 supplies 24 V with a 100 µs rise time. R7 and R8 each provide a 100 Ω load. Check both [final-20% means](TESTBENCHES.md#output-checks), V(VOUT1) at 6.4–7.1 V and V(VOUT2) at 6.1–6.8 V. The [coupled winding and latch models](#coupled-windings-and-controller-latch) approximate the controller and magnetics.

### Coupled windings and controller latch

LM25017 uses C5 = 10 nF and a 100 µs input rise and fall time. The 1:1 magnetic approximation uses 100 µH per winding and a default coupling of 0.99. Edit inductance in **Value** and coupling in **Simulation → Coupling (unitless)** (`simulation.coupling`).

LM25017's original PSpice model has an instantaneous cross-coupled NOR latch.
`plugins/spice-simulation/host/spice-lm25017.mjs` verifies the pinned model ID and SHA-256 before deriving
a private controller with explicit event state and 1 ps transitions. It retains
the original set/reset output gates, 1 kΩ / 50 pF timing networks, other model
elements, physical terminals and external circuit. This is an approximation of
the ideal latch, not a vendor-issued model or proof of PSpice equivalence. It is
selected by verified component model identity, independent of project names,
directories and reference designators. Source model bytes remain unchanged and
the executed derivative participates in the result identity. The opt-in native
latch regression checks initialization, set/reset priority and held state.
