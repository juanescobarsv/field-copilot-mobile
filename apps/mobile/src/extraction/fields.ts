import type { FieldFrame, FieldName } from "@field/shared";

export type FieldState = {
  value: FieldFrame["value"];
  confidence: number;
  evidence: string;
  edited: boolean;
};

export type FieldsState = Partial<Record<FieldName, FieldState>>;

export function applyFieldFrame(state: FieldsState, frame: FieldFrame): FieldsState {
  if (state[frame.name]?.edited) return state;
  return {
    ...state,
    [frame.name]: {
      value: frame.value,
      confidence: frame.confidence,
      evidence: frame.evidence,
      edited: false,
    },
  };
}

export function editField(
  state: FieldsState,
  name: FieldName,
  value: FieldFrame["value"],
): FieldsState {
  const prev = state[name];
  return {
    ...state,
    [name]: {
      value,
      confidence: prev?.confidence ?? 1,
      evidence: prev?.evidence ?? "",
      edited: true,
    },
  };
}
