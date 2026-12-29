import { useCallback, useMemo, useState, type ReactNode } from "react";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { findRecordId } from "@/lib/space/workspace.functions";
import { RecordActionsProvider, type ActionTarget, type RecordActions } from "./actions";
import { LogActivityDialog } from "./LogActivityDialog";
import { OutcomeDialog } from "./OutcomeDialog";
import { RecordWorkspace } from "./RecordWorkspace";
import { useSpace } from "./SpaceProvider";

/** Hosts the Record Workspace and the two action dialogs once, so any screen can open them without losing its place. */
export function WorkspaceHost({ recordId, onRecordChange, children }: { recordId: string | null; onRecordChange: (id: string | null) => void; children: ReactNode }) {
  const { t } = useSpace();
  const findFn = useServerFn(findRecordId);
  const [log, setLog] = useState<{ target: ActionTarget; type?: string } | null>(null);
  const [outcome, setOutcome] = useState<ActionTarget | null>(null);

  const openRecordByPhone = useCallback(
    (phone: string) => {
      void findFn({ data: { phone } }).then((r) => (r.id ? onRecordChange(r.id) : toast.error(t("ws.not_found"))));
    },
    [findFn, onRecordChange, t],
  );
  const api = useMemo<RecordActions>(
    () => ({
      openRecord: (id) => onRecordChange(id),
      openRecordByPhone,
      logActivity: (target, type) => setLog(type ? { target, type } : { target }),
      recordOutcome: (target) => setOutcome(target),
    }),
    [onRecordChange, openRecordByPhone],
  );

  return (
    <RecordActionsProvider value={api}>
      {children}
      <RecordWorkspace leadId={recordId} onClose={() => onRecordChange(null)} />
      <LogActivityDialog target={log?.target ?? null} {...(log?.type ? { initialType: log.type } : {})} onClose={() => setLog(null)} />
      <OutcomeDialog target={outcome} onClose={() => setOutcome(null)} />
    </RecordActionsProvider>
  );
}
