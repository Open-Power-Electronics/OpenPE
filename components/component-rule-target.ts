export type ComponentRuleTargetPick = {
  kind: 'component' | 'pad';
  targetIds: readonly string[];
  onPick: (targetId: string) => void;
  onCancel: () => void;
};

export type StartComponentRuleTargetPick = (
  request: ComponentRuleTargetPick,
) => (() => void) | undefined;

export type ComponentRuleTargetPicker = {
  kind: ComponentRuleTargetPick['kind'];
  accepts: (targetId: string) => boolean;
  select: (targetId: string) => boolean;
  cancel: () => void;
};
