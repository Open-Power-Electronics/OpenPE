// Static imports let one scoped tsx graph share its own kernel and caches.
export {
  installOpenPEKernel,
  layoutKernel,
  schematicKernel,
  assemblyKernel,
} from '../../../lib/kernel/runtime.ts';
export { schematicConnectivity } from '../../../lib/schematic/connectivity.ts';
export { runSchematicERC } from '../../../lib/schematic/erc.ts';
export { projectPhysicalNetGroups } from '../../../lib/project/net-groups.ts';
export { filledZonePolygons } from '../../../lib/pcb/polygons.ts';
export { linkPCBPadGroups } from '../../../lib/pcb/connectivity.ts';
export { ownProjectData } from '../../../lib/project/immutable.ts';
export { fillCopperZones } from '../../../lib/pcb/fill/solve.ts';
export { serializePCB } from '../../../lib/pcb/board.ts';
export { createAssemblyScene } from './assembly-scene.mjs';
export { buildModelBoard } from '../../../components/assembly/model-board-geometry.ts';
