import { createContext, useContext } from "react";

export interface ActionTarget {
  leadId: string;
  name: string | null;
  appointmentId?: string | null;
  appointmentDate?: string | null;
}

export interface RecordActions {
  /** Open the Record Workspace (deep-linkable). */
  openRecord: (leadId: string) => void;
  openRecordByPhone: (phone: string) => void;
  logActivity: (target: ActionTarget, type?: string) => void;
  recordOutcome: (target: ActionTarget) => void;
}

const noop: RecordActions = { openRecord: () => {}, openRecordByPhone: () => {}, logActivity: () => {}, recordOutcome: () => {} };
const Ctx = createContext<RecordActions>(noop);
export const RecordActionsProvider = Ctx.Provider;
export const useRecordActions = () => useContext(Ctx);
