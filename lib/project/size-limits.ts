export const MAX_PROJECT_BYTES = 8_000_000;
export const MAX_NATIVE_PCB_BYTES = 20_000_000;
export const MAX_NATIVE_PCB_SNAPSHOT_BYTES = 48_000_000;
// In JSON, the serialized snapshot's backslashes and quotes may be escaped a
// second time. Reserve separate space for the request's settings and identity.
export const MAX_PROJECT_REQUEST_BYTES = 2 * MAX_NATIVE_PCB_SNAPSHOT_BYTES + 2 * 1024 * 1024;
export const MAX_PROJECT_NODES = 300_000;
export const MAX_NATIVE_PCB_NODES = 3_000_000;
export const MAX_SAVED_PCB_FILL_VERTICES = 400_000;
export const MAX_BOARD_ZONES = 4_096;
export const MAX_BOARD_FOOTPRINTS = 2_000;
