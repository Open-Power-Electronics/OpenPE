import { emptyCapabilityInput, type CapabilityHost } from '../api/capabilities';
import {
  assemblyRuleIds,
  pcbDesignRuleIds,
  ruleSeveritySchema,
  schematicRuleIds,
  type RuleSeveritySettings,
} from './design-rule-checks';

type RuleSeverityPorts = {
  available: (write: boolean) => true | string;
  get: () => RuleSeveritySettings;
  configure: (input: Partial<RuleSeveritySettings>) => RuleSeveritySettings;
};

export function registerWorkbenchRuleCapabilities(host: CapabilityHost, ports: RuleSeverityPorts) {
  const read = host.register({
    id: 'workbench.rules.get',
    owner: 'host',
    kind: 'query',
    description: 'Read the applied ERC, DRC and ARC severity overrides for this mounted project.',
    inputSchema: emptyCapabilityInput,
    available: () => ports.available(false),
    handler: () => ports.get(),
  });
  const configure = host.register<Partial<RuleSeveritySettings>>({
    id: 'workbench.rules.configure',
    owner: 'host',
    kind: 'command',
    mutation: 'session',
    review: 'optional',
    description:
      'Set the applied ERC, DRC or ARC severity overrides used by the Rule UI and subsequent checks. Each supplied map replaces that kind’s overrides, and an empty map restores defaults.',
    inputSchema: {
      type: 'object',
      properties: {
        erc: ruleSeveritySchema(schematicRuleIds),
        drc: ruleSeveritySchema(pcbDesignRuleIds),
        arc: ruleSeveritySchema(assemblyRuleIds),
      },
      minProperties: 1,
      additionalProperties: false,
    },
    available: () => ports.available(true),
    handler: (input, { signal }) => {
      signal.throwIfAborted();
      const state = ports.available(true);
      if (state !== true) throw new Error(state);
      return ports.configure(input);
    },
  });
  return () => {
    configure();
    read();
  };
}

export function registerModelCheckCapabilities(
  host: CapabilityHost,
  ports: {
    available: () => true | string;
    read: (boardId: string) => unknown;
    locate: (boardId: string, footprintId: string, signal: AbortSignal) => Promise<boolean>;
  },
) {
  const identity = { type: 'string', minLength: 1, maxLength: 200 };
  const read = host.register<{ boardId: string }>({
    id: 'workbench.rules.model',
    owner: 'host',
    kind: 'query',
    description:
      'Read current Assembly Rule Check (ARC) codes and counts with the applied project severities, without opening a preview.',
    inputSchema: {
      type: 'object',
      properties: { boardId: identity },
      required: ['boardId'],
      additionalProperties: false,
    },
    available: ports.available,
    handler: ({ boardId }) => ports.read(boardId),
  });
  const locate = host.register<{ boardId: string; footprintId: string }>({
    id: 'workbench.rules.locateModel',
    owner: 'host',
    kind: 'command',
    mutation: 'session',
    description:
      'Locate a footprint reported by Assembly checks in the active Assembly view. Opens Rule and selects the footprint without changing the design.',
    inputSchema: {
      type: 'object',
      properties: { boardId: identity, footprintId: identity },
      required: ['boardId', 'footprintId'],
      additionalProperties: false,
    },
    available: ports.available,
    handler: async ({ boardId, footprintId }, { signal }) => {
      signal.throwIfAborted();
      if (!(await ports.locate(boardId, footprintId, signal)))
        throw new Error(
          'Open Assembly and choose a current, selectable footprint from its checks.',
        );
      return { boardId, footprintId };
    },
  });
  return () => {
    locate();
    read();
  };
}
