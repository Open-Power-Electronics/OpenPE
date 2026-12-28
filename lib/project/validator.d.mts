type ProjectValidator = {
  (data: unknown): boolean;
  errors: { instancePath: string; message?: string; params: Record<string, unknown> }[] | null;
};
export const validateEditor: ProjectValidator;
export const validateDocument: ProjectValidator;
