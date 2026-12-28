import assert from 'node:assert/strict';
import type { Project } from '../../lib/project/model';
import { projectSchematicPages } from '../../lib/kicad/project';
import {
  buildSpiceDeck,
  defaultTransient,
  spiceCircuitForPages,
} from '../../plugins/spice-simulation/domain/spice';

export const circuitFor = (project: Project) =>
  spiceCircuitForPages(projectSchematicPages(project));
export const deckFor = (project: Project) => {
  const d = circuitFor(project);
  return buildSpiceDeck(d, defaultTransient(d));
};
export function sheetFor(project: Project, reference: string) {
  const pages = projectSchematicPages(project).filter(({ circuit }) =>
    circuit.parts.some(({ ref }) => ref === reference),
  );
  assert.equal(pages.length, 1, reference + ' must identify one sheet');
  return pages[0].circuit;
}

export const exampleChildren: Record<string, string[]> = {
  'emc-flyback': [],
  'pfc-boost-stm32': [],
  'usb-c-buck-boost': [
    'digital-control',
    'output-switch',
    'power-bridge',
    'regulation',
    'usb-input',
    'user-interface',
  ],
  'bldc-inverter': [],
  'battery-balancer': ['balance', 'batterypositive_to_8V8', 'bq79616', 'cells', 'com', 'testbench'],
  'llc-converter': [
    'bias-protection',
    'harness',
    'llc-control',
    'precharge',
    'resonant-stage',
    'Synchronous Rectification',
  ],
};
export function nativeDesignFiles(stem: string) {
  return [
    stem + '.kicad_pro',
    stem + '.kicad_pcb',
    ...[stem, ...(exampleChildren[stem] ?? [])].map((name) => name + '.kicad_sch'),
  ].sort();
}
