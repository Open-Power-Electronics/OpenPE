export type SpiceImportTrace = { vector: string; label: string };

export type SpiceImportCatalog = {
  resultId: string;
  startS: number;
  endS: number;
  voltages: SpiceImportTrace[];
  currents: SpiceImportTrace[];
};

export type SpiceImportSelection = {
  resultId: string;
  startS: number;
  endS: number;
  positive: string;
  negative: string | null;
  loads: { index: number; vector: string; reverse: boolean }[];
};

export type SpiceImportedInputs = {
  sourceVoltageV: number;
  loads: { index: number; currentA: number }[];
};
