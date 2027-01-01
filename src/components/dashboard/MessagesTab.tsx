import { useMemo, useState, useEffect, useRef } from "react";
import { useInfiniteQuery, useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { ChatTemplatePicker } from "./templates/ChatTemplatePicker";
import { useServerFn } from "@tanstack/react-start";
import {
  Search,
  MessageSquare,
  Bot,
  User,
  UserCog,
  Send,
  Clock,
  Tag,
  X,
  Loader2,
  Pause,
  Play,
  ArrowLeft,
  Plus,
  Paperclip,
  Mic,
  StopCircle,
  Image as ImageIcon,
  FileText,
  Check,
  CheckCheck,
  AlertCircle,
  RefreshCw,
  PanelRightOpen,
  PanelRightClose,
  MoreHorizontal,
  Filter,
  PhoneCall,
  MessageCircle,
  CalendarPlus,
  ClipboardCheck,
  Workflow as WorkflowIcon,
} from "lucide-react";
import { toast } from "sonner";
import { resolveAudioFormat } from "@/lib/audio/formats";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { LeadPanel } from "@/components/dashboard/messages/LeadPanel";
import { StageBadge } from "@/components/dashboard/StageBadge";
import { useRecordActions } from "@/components/dashboard/space/actions";
import { useSpace } from "@/components/dashboard/space/SpaceProvider";
import { ClipboardList } from "lucide-react";
import { useIsMobile } from "@/hooks/use-mobile";
import { useAuth } from "@/hooks/useAuth";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import {
  listMessageThreads,
  syncInbox,
  listConversationMessages,
  sendHumanMessage,
  scheduleMessage,
  listScheduledMessages,
  cancelScheduledMessage,
  toggleHumanTakeover,
  listWorkflowStates,
  pauseLeadWorkflow,
  listWorkspaces,
  startConversation,
  uploadMessageAttachment,
  getSettings,
} from "@/lib/dashboard.functions";
import { LeadWorkflowManager } from "./LeadWorkflowManager";
import { ConversationTickets } from "./tickets/ConversationTickets";
import { cn } from "@/lib/utils";
import { useDashboardNav } from "@/lib/dashboard-nav";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

/** Compare phone numbers by their digits only, ignoring +, spaces, dashes, etc. */
const digitsOnly = (p: string) => (p ?? "").replace(/\D/g, "");

/** Render a short snippet of `text` centered on the first match of `term`, with the match highlighted. */
function MatchSnippet({ text, term }: { text: string; term: string }) {
  const q = term.trim();
  if (!q) return <>{text}</>;
  const idx = text.toLowerCase().indexOf(q.toLowerCase());
  if (idx === -1) return <>{text}</>;
  const start = Math.max(0, idx - 24);
  const end = Math.min(text.length, idx + q.length + 40);
  const before = (start > 0 ? "…" : "") + text.slice(start, idx);
  const match = text.slice(idx, idx + q.length);
  const after = text.slice(idx + q.length, end) + (end < text.length ? "…" : "");
  return (
    <>
      {before}
      <mark className="rounded bg-accent/40 px-0.5 text-accent-foreground">{match}</mark>
      {after}
    </>
  );
}

interface Workspace {
  id: string;
  name?: string | null;
  is_default?: boolean | null;
}

interface Message {
  id: string;
  phone_number: string;
  message_content: string;
  sender: string;
  received_at: string;
  attachment_url?: string | null;
  attachment_path?: string | null;
  attachment_mime?: string | null;
  attachment_kind?: string | null;
  delivery_status?: string | null;
  delivered_at?: string | null;
  read_at?: string | null;
  delivery_error?: string | null;
}

interface Conversation {
  phone_number: string;
  human_takeover: boolean;
  status: string;
  workspace_id?: string | null;
}

interface MessageThread {
  phone_number: string;
  lead_name: string | null;
  human_takeover: boolean | null;
  status: string | null;
  conversation_updated_at: string | null;
  last_message_content: string | null;
  last_message_at: string | null;
  last_sender: string | null;
  match_message_content: string | null;
  match_message_at: string | null;
  match_sender: string | null;
  stage: string | null;
  source: string | null;
  lead_id: string | null;
  tags: string[];
  next_appointment_at: string | null;
}

/** Avatar with initials, tinted deterministically from the name. */
function ThreadAvatar({ name, size = "md" }: { name: string; size?: "md" | "lg" }) {
  const initials = (name || "?")
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() ?? "")
    .join("");
  let hash = 0;
  for (let i = 0; i < name.length; i++) hash = (hash * 31 + name.charCodeAt(i)) >>> 0;
  const hues = ["bg-sky-100 text-sky-700 dark:bg-sky-950 dark:text-sky-300", "bg-violet-100 text-violet-700 dark:bg-violet-950 dark:text-violet-300", "bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300", "bg-amber-100 text-amber-700 dark:bg-amber-950 dark:text-amber-300", "bg-rose-100 text-rose-700 dark:bg-rose-950 dark:text-rose-300"];
  const tone = hues[hash % hues.length];
  return (
    <span
      className={
        "flex shrink-0 items-center justify-center rounded-full font-semibold " +
        (size === "lg" ? "h-10 w-10 text-sm " : "h-9 w-9 text-xs ") +
        tone
      }
    >
      {initials || "?"}
    </span>
  );
}

/** Short relative time: 5m, 3h, 2d… */
function relTime(iso: string | null | undefined): string {
  if (!iso) return "";
  const ms = Date.now() - new Date(iso).getTime();
  const m = Math.round(ms / 60000);
  if (m < 1) return "now";
  if (m < 60) return `${m}m`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h}h`;
  const d = Math.round(h / 24);
  return d < 7 ? `${d}d` : new Date(iso).toLocaleDateString();
}

/** Wait color since the lead's last inbound message: green fresh, amber aging, red stuck. */
function waitTone(thread: MessageThread): "ok" | "warn" | "late" | null {
  if (thread.last_sender !== "lead" || !thread.last_message_at) return null;
  const hours = (Date.now() - new Date(thread.last_message_at).getTime()) / 3600_000;
  if (hours >= 24) return "late";
  if (hours >= 2) return "warn";
  return "ok";
}

interface Scheduled {
  id: string;
  phone_number: string;
  message_content: string;
  scheduled_for: string;
  status: string;
}

interface MessagesTabProps {
  pendingConversation?: string | null;
  onPendingHandled?: () => void;
}

export function MessagesTab({ pendingConversation, onPendingHandled }: MessagesTabProps = {}) {
  const qc = useQueryClient();
  const { profile } = useAuth();
  const canPause = profile.role === "super_admin" || profile.role === "admin";
  const threadsFn = useServerFn(listMessageThreads);
  const threadMessagesFn = useServerFn(listConversationMessages);
  const schedFn = useServerFn(listScheduledMessages);
  const sendFn = useServerFn(sendHumanMessage);
  const scheduleFn = useServerFn(scheduleMessage);
  const cancelFn = useServerFn(cancelScheduledMessage);
  const takeoverFn = useServerFn(toggleHumanTakeover);
  const statesFn = useServerFn(listWorkflowStates);
  const pauseFn = useServerFn(pauseLeadWorkflow);
  const workspacesFn = useServerFn(listWorkspaces);
  const startFn = useServerFn(startConversation);
  const syncFn = useServerFn(syncInbox);

  // Audio format enabled by the super admin (Settings → Audio).
  const settingsFn = useServerFn(getSettings);
  const { data: settingsData } = useQuery({ queryKey: ["settings"], queryFn: () => settingsFn() });
  const audioFormat = resolveAudioFormat(
    (settingsData?.settings as { audio_delivery_format?: string } | null)?.audio_delivery_format,
  );


  // Pull history from the connected Chatwoot inbox(es) into the timeline.
  const syncMutation = useMutation({
    mutationFn: () => syncFn(),
    onSuccess: (res) => {
      const r = res as { imported?: number; error?: string | null; reports?: Array<{ error?: string; skipped?: string }> };
      if (r.error) {
        toast.error(r.error);
        return;
      }
      const failed = (r.reports ?? []).filter((x) => x.error);
      if (failed.length > 0) toast.warning(failed[0].error ?? "Some inboxes could not be synced");
      else if ((r.imported ?? 0) > 0) toast.success(`Synced ${r.imported} message(s) from the connected inbox`);
      else toast.info("Inbox is already up to date");
      qc.invalidateQueries({ queryKey: ["message-threads"] });
      qc.invalidateQueries({ queryKey: ["conversation-messages"] });
    },
    onError: () => toast.error("Inbox sync failed"),
  });


  const [search, setSearch] = useState("");
  const [active, setActive] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  // Workspace the human agent texts from (empty = lead's default inbox).
  const [sendWorkspace, setSendWorkspace] = useState("");
  const [scheduleOpen, setScheduleOpen] = useState(false);
  const [scheduleAt, setScheduleAt] = useState("");
  const bottomRef = useRef<HTMLDivElement>(null);
  const isMobile = useIsMobile();

  // New-conversation dialog state.
  const [newOpen, setNewOpen] = useState(false);
  const [newPhone, setNewPhone] = useState("");
  const [newName, setNewName] = useState("");
  const [newWorkspace, setNewWorkspace] = useState("");
  const [newMessage, setNewMessage] = useState("");

  // Filter which conversations show up in the list.
  type ResponderFilter = "all" | "unread_lead";
  const [responderFilter, setResponderFilter] = useState<ResponderFilter>("all");
  const SORT_RECENT = "recent" as const;

  // Pending attachment for the next outbound message.
  type PendingAttachment = {
    url: string;
    path?: string | null;
    mime: string;
    filename: string;
    kind: "image" | "audio" | "video" | "document";
  };
  const [pendingAttachment, setPendingAttachment] = useState<PendingAttachment | null>(null);
  const [uploading, setUploading] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const uploadFn = useServerFn(uploadMessageAttachment);

  // Voice-note recorder state.
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  // Right-hand lead context panel (info / notes / history).
  const [panelOpen, setPanelOpen] = useState(true);
  const recordChunksRef = useRef<Blob[]>([]);
  const [recording, setRecording] = useState(false);


  const { globalQuery = "", openBookings } = useDashboardNav();
  const threadSearch = (globalQuery.trim() || search).trim();
  const threadPageSize = 30;
  const threadQuery = useInfiniteQuery({
    queryKey: ["message-threads", threadSearch],
    initialPageParam: 0,
    queryFn: ({ pageParam }) =>
      threadsFn({ data: { search: threadSearch, limit: threadPageSize, offset: pageParam } }),
    getNextPageParam: (lastPage, pages) => {
      const loaded = pages.reduce((sum, page) => sum + (((page as { threads?: unknown[] }).threads ?? []).length), 0);
      return (lastPage as { hasMore?: boolean }).hasMore ? loaded : undefined;
    },
    // Only refresh the first page in the background so paginated results
    // stay stable while the user scrolls; older pages accumulate as the user
    // scrolls further so they can browse all matches without paging clicks.
    refetchInterval: 15000,
    refetchIntervalInBackground: false,
  });

  const { data: schedData } = useQuery({
    queryKey: ["scheduled"],
    queryFn: () => schedFn(),
    refetchInterval: 10000,
  });
  const { data: statesData } = useQuery({
    queryKey: ["workflow-states"],
    queryFn: () => statesFn(),
    refetchInterval: 8000,
    enabled: canPause,
  });
  const { data: workspacesData } = useQuery({
    queryKey: ["workspaces"],
    queryFn: () => workspacesFn(),
  });

  const scheduled = (schedData?.scheduled ?? []) as Scheduled[];
  const workspaces = (workspacesData?.workspaces ?? []) as unknown as Workspace[];

  const rawThreads = useMemo(
    () =>
      (threadQuery.data?.pages ?? []).flatMap(
        (page) => ((page as { threads?: MessageThread[] }).threads ?? []) as MessageThread[],
      ),
    [threadQuery.data],
  );

  const threads = useMemo(() => {
    const filtered = rawThreads.filter((t) => {
      if (responderFilter === "unread_lead" && t.last_sender !== "lead") return false;
      return true;
    });
    const sorted = [...filtered].sort((a, b) => {
      const at = new Date(a.last_message_at ?? a.conversation_updated_at ?? 0).getTime();
      const bt = new Date(b.last_message_at ?? b.conversation_updated_at ?? 0).getTime();
      return bt - at; // always recent first
    });
    return sorted;
  }, [rawThreads, responderFilter]);

  // Auto-load additional pages when the sentinel scrolls into view, or when
  // client-side filters hide most of what the server returned.
  const loadMoreRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const el = loadMoreRef.current;
    if (!el) return;
    const io = new IntersectionObserver(
      (entries) => {
        if (
          entries[0]?.isIntersecting &&
          threadQuery.hasNextPage &&
          !threadQuery.isFetchingNextPage
        ) {
          threadQuery.fetchNextPage();
        }
      },
      { root: el.parentElement, rootMargin: "400px 0px" },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [threadQuery]);
  useEffect(() => {
    if (
      threadQuery.hasNextPage &&
      !threadQuery.isFetchingNextPage &&
      !threadQuery.isFetching &&
      rawThreads.length > 0 &&
      threads.length < threadPageSize &&
      (responderFilter !== "all" || threadSearch.length > 0)
    ) {
      threadQuery.fetchNextPage();
    }
  }, [threads.length, rawThreads.length, responderFilter, threadSearch, threadQuery]);



  const activeDigits = active ? digitsOnly(active) : null;
  const { data: activeData } = useQuery({
    queryKey: ["conversation-messages", activeDigits ?? active],
    queryFn: () => threadMessagesFn({ data: { phone: active!, limit: 1000 } }),
    enabled: Boolean(active),
    refetchInterval: 5000,
  });

  // When another tab requests a conversation, open it (works on mobile too).
  // Match on digits so it opens regardless of how the phone is formatted in
  // leads/contacts vs. the message records.
  useEffect(() => {
    if (!pendingConversation) return;
    // Wait for the thread list so we can resolve the exact stored phone format.
    if (threadQuery.isLoading) return;
    const target = digitsOnly(pendingConversation);
    const match = threads.find((c) => digitsOnly(c.phone_number) === target);
    setActive(match ? match.phone_number : pendingConversation);
    onPendingHandled?.();
  }, [pendingConversation, threads, onPendingHandled, threadQuery.isLoading]);

  useEffect(() => {
    // On desktop auto-open the most recent conversation. On mobile keep the list
    // visible until the user taps a conversation. Never override a requested chat.
    if (pendingConversation) return;
    if (!active && !isMobile && threads.length) setActive(threads[0].phone_number);
  }, [threads, active, isMobile, pendingConversation]);

  const activeMsgs = ((activeData as { messages?: Message[] } | undefined)?.messages ?? []) as Message[];
  const activeConv = (activeData as { conversation?: Conversation | null } | undefined)?.conversation ?? null;
  const activePhone = (activeData as { phone?: string } | undefined)?.phone ?? active;
  const activeThread = threads.find((t) => digitsOnly(t.phone_number) === activeDigits) ?? null;
  const activeName = activeThread?.lead_name ?? activePhone ?? "";
  const takeover = activeConv?.human_takeover ?? false;
  const recordActions = useRecordActions();
  const space = useSpace();
  const activeScheduled = scheduled.filter((s) => digitsOnly(s.phone_number) === activeDigits && s.status === "pending");
  const workflowState =
    (statesData?.states ?? []).find(
      (s: { phone_number: string }) => digitsOnly(s.phone_number) === activeDigits,
    )?.status as "active" | "paused" | undefined;

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [activeMsgs.length, active]);

  // Default the composer's "send from" selector to the conversation's workspace
  // whenever the open conversation (or its stored workspace) changes.
  useEffect(() => {
    setSendWorkspace((activeConv?.workspace_id as string | null) ?? "");
  }, [active, activeConv?.workspace_id]);

  const send = useMutation({
    mutationFn: (message: string) =>
      sendFn({
        data: {
          phone: activePhone!,
          message,
          workspaceId: sendWorkspace || undefined,
          attachment: pendingAttachment
            ? {
                url: pendingAttachment.url,
                mime: pendingAttachment.mime,
                kind: pendingAttachment.kind,
                filename: pendingAttachment.filename,
              }
            : undefined,
        },
      }),
    onSuccess: (r) => {
      const res = r as { ok: boolean; error?: string };
      if (res.ok) {
        toast.success("Message sent");
      } else {
        toast.warning(res.error ?? "Sent but delivery may have failed");
      }
      setDraft("");
      setPendingAttachment(null);
      qc.invalidateQueries({ queryKey: ["message-threads"] });
      qc.invalidateQueries({ queryKey: ["conversation-messages"] });
    },
    onError: () => toast.error("Failed to send"),
  });

  const schedule = useMutation({
    mutationFn: (vars: { message: string; scheduledFor: string }) =>
      scheduleFn({ data: { phone: activePhone!, message: vars.message, scheduledFor: vars.scheduledFor } }),
    onSuccess: (r) => {
      const res = r as { ok: boolean; error?: string };
      if (res.ok) {
        toast.success("Message scheduled");
        setScheduleOpen(false);
        setDraft("");
        setScheduleAt("");
        qc.invalidateQueries({ queryKey: ["scheduled"] });
      } else {
        toast.error(res.error ?? "Failed to schedule");
      }
    },
    onError: () => toast.error("Failed to schedule"),
  });

  const cancel = useMutation({
    mutationFn: (id: string) => cancelFn({ data: { id } }),
    onSuccess: () => {
      toast.success("Scheduled message cancelled");
      qc.invalidateQueries({ queryKey: ["scheduled"] });
    },
    onError: () => toast.error("Failed to cancel"),
  });

  const startConv = useMutation({
    mutationFn: (vars: { phone: string; name: string; workspaceId: string; message: string }) =>
      startFn({
        data: {
          phone: vars.phone,
          name: vars.name || undefined,
          workspaceId: vars.workspaceId || undefined,
          message: vars.message,
        },
      }),
    onSuccess: (r, vars) => {
      const res = r as { ok: boolean; error?: string };
      if (!res.ok) {
        toast.error(res.error ?? "Failed to start conversation");
        return;
      }
      toast.success("Conversation started");
      setNewOpen(false);
      setNewPhone("");
      setNewName("");
      setNewWorkspace("");
      setNewMessage("");
      qc.invalidateQueries({ queryKey: ["message-threads"] });
      qc.invalidateQueries({ queryKey: ["conversation-messages"] });
      qc.invalidateQueries({ queryKey: ["leads"] });
      qc.invalidateQueries({ queryKey: ["contacts"] });
      setActive(vars.phone);
    },
    onError: () => toast.error("Failed to start conversation"),
  });


  const toggleTakeover = useMutation({
    mutationFn: (enabled: boolean) => takeoverFn({ data: { phone: activePhone!, enabled } }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["message-threads"] });
      qc.invalidateQueries({ queryKey: ["conversation-messages"] });
    },
    onError: () => toast.error("Failed to update"),
  });

  const pauseWorkflow = useMutation({
    mutationFn: (paused: boolean) => pauseFn({ data: { phone: activePhone!, paused } }),
    onSuccess: (res, paused) => {
      if ((res as { ok: boolean }).ok) {
        qc.invalidateQueries({ queryKey: ["workflow-states"] });
        toast.success(paused ? "Workflow paused for this lead" : "Workflow resumed");
      } else {
        toast.error((res as { error?: string }).error ?? "Failed to update workflow");
      }
    },
    onError: () => toast.error("Failed to update workflow"),
  });

  function handleSend() {
    const text = draft.trim();
    if (!active) return;
    if (!text && !pendingAttachment) return;
    send.mutate(text);
  }

  async function blobToBase64(blob: Blob): Promise<string> {
    const buf = await blob.arrayBuffer();
    const bytes = new Uint8Array(buf);
    let binary = "";
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) {
      binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
    }
    return typeof btoa === "function" ? btoa(binary) : Buffer.from(binary, "binary").toString("base64");
  }

  function classifyKind(mime: string): PendingAttachment["kind"] {
    if (mime.startsWith("image/")) return "image";
    if (mime.startsWith("audio/")) return "audio";
    if (mime.startsWith("video/")) return "video";
    return "document";
  }

  async function uploadBlob(blob: Blob, filename: string) {
    if (blob.size > 12 * 1024 * 1024) {
      toast.error("File too large (max 12 MB)");
      return;
    }
    setUploading(true);
    try {
      const base64 = await blobToBase64(blob);
      const res = (await uploadFn({
        data: { filename, mime: blob.type || "application/octet-stream", base64 },
      })) as { ok: boolean; url?: string; path?: string; mime?: string; filename?: string; error?: string };
      if (!res.ok || !res.url || !res.mime) {
        toast.error(res.error ?? "Upload failed");
        return;
      }
      setPendingAttachment({
        url: res.url,
        path: res.path,
        mime: res.mime,
        filename: res.filename ?? filename,
        kind: classifyKind(res.mime),
      });
      toast.success("Attachment ready");
    } catch {
      toast.error("Upload failed");
    } finally {
      setUploading(false);
    }
  }

  async function handleFilePick(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (file) await uploadBlob(file, file.name);
    if (fileInputRef.current) fileInputRef.current.value = "";
  }

  async function startRecording() {
    if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
      toast.error("Recording not supported in this browser");
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      // WhatsApp only accepts ogg/opus, mp4/aac, mpeg or amr audio — pick the
      // first container the browser can record that WhatsApp will play.
      const preferred = ["audio/ogg;codecs=opus", "audio/mp4", "audio/mpeg", "audio/webm;codecs=opus"];
      const mimeType = preferred.find((m) => MediaRecorder.isTypeSupported?.(m));
      const rec = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
      recordChunksRef.current = [];
      rec.ondataavailable = (ev) => {
        if (ev.data.size > 0) recordChunksRef.current.push(ev.data);
      };
      rec.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        const type = (rec.mimeType || mimeType || "audio/webm").split(";")[0];
        let blob = new Blob(recordChunksRef.current, { type });
        let ext = type.includes("ogg") ? "ogg" : type.includes("mp4") ? "m4a" : type.includes("mpeg") ? "mp3" : "webm";

        // Convert the recording into the format the super admin enabled.
        if (audioFormat.ext === "mp3") {
          const { encodeMp3 } = await import("@/lib/audio/encode-mp3");
          const mp3 = await encodeMp3(blob);
          if (mp3) {
            blob = mp3;
            ext = "mp3";
          }
        }
        if (ext === "webm") {
          // Chrome records WebM/Opus; WhatsApp only plays Ogg/Opus, so repackage
          // the same Opus frames into an Ogg container before uploading.
          const { webmOpusToOgg } = await import("@/lib/audio/webm-opus-to-ogg");
          const ogg = await webmOpusToOgg(blob);
          if (ogg) {
            blob = ogg;
            ext = "ogg";
          }
        }
        await uploadBlob(blob, `voice-${Date.now()}.${ext}`);
      };
      rec.start();
      mediaRecorderRef.current = rec;
      setRecording(true);
    } catch {
      toast.error("Microphone access denied");
    }
  }

  function stopRecording() {
    mediaRecorderRef.current?.stop();
    mediaRecorderRef.current = null;
    setRecording(false);
  }


  return (
    <div className={"-mx-4 grid h-[calc(100vh-9rem)] grid-cols-1 gap-3 px-2 sm:-mx-6 sm:px-3 md:h-[calc(100vh-10rem)] md:grid-cols-[minmax(240px,280px)_1fr] " + (active && panelOpen ? "xl:grid-cols-[minmax(240px,280px)_1fr_minmax(280px,320px)]" : "")}>
      {/* List */}
      <div
        className={cn(
          "flex-col overflow-hidden rounded-2xl border bg-card shadow-card md:flex",
          active ? "hidden" : "flex",
        )}
      >
        <div className="border-b p-3">
          <div className="flex min-w-0 items-center gap-2">
          <div className="relative min-w-0 flex-1">
            <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              placeholder={space.t("common.search")}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="h-9 min-w-0 pl-9"
              aria-label={space.t("common.search")}
            />
          </div>
          <Popover>
            <PopoverTrigger asChild>
              <Button size="sm" variant={responderFilter === "all" ? "outline" : "secondary"} className="h-9 shrink-0 gap-1.5 px-2.5" aria-label={space.t("inbox.filters")}>
                <Filter className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">{space.t("inbox.filters")}</span>
              </Button>
            </PopoverTrigger>
            <PopoverContent align="end" className="w-64 space-y-3">
              <p className="text-sm font-semibold">{space.t("inbox.filters")}</p>
              <label className="flex cursor-pointer items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={responderFilter === "unread_lead"}
                  onChange={(e) => setResponderFilter(e.target.checked ? "unread_lead" : "all")}
                  className="h-4 w-4 rounded border-border"
                />
                <span>{space.t("inbox.awaiting")}</span>
              </label>
            </PopoverContent>
          </Popover>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button size="icon" variant="outline" className="h-9 w-9 shrink-0" aria-label={space.t("nav.more")}>
                <MoreHorizontal className="h-4 w-4" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onSelect={() => setNewOpen(true)}>
                <Plus className="h-4 w-4" /> {space.t("a.new_conversation")}
              </DropdownMenuItem>
              <DropdownMenuItem disabled={syncMutation.isPending} onSelect={() => syncMutation.mutate()}>
                {syncMutation.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
                {space.t("a.sync_inbox")}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          </div>
          {responderFilter === "unread_lead" && (
            <div className="pt-2">
              <button
                type="button"
                onClick={() => setResponderFilter("all")}
                className="inline-flex h-6 max-w-full items-center gap-1 rounded-full bg-primary/10 px-2 text-[10px] font-medium text-primary"
                aria-label={`${space.t("inbox.awaiting")} — ${space.t("a.close")}`}
              >
                <span className="max-w-[180px] truncate">{space.t("inbox.awaiting")}</span>
                <X className="h-3 w-3 shrink-0" />
              </button>
            </div>
          )}
        </div>

        <div className="flex-1 overflow-y-auto">
          {threads.map((c) => {
            const preview = c.match_message_content ?? c.last_message_content ?? space.t("inbox.no_conversations");
            const name = c.lead_name || c.phone_number;
            const waiting = waitTone(c);
            const unread = c.last_sender === "lead";
            return (
              <button
                key={c.phone_number}
                onClick={() => setActive(c.phone_number)}
                className={cn(
                  "grid h-[88px] w-full grid-cols-[36px_minmax(0,1fr)_auto] items-center gap-2 border-b px-3 text-left transition-colors hover:bg-muted/40 focus-visible:outline-2 focus-visible:outline-primary",
                  activeDigits === digitsOnly(c.phone_number) && "bg-primary/5",
                )}
              >
                <span className="relative shrink-0">
                  <ThreadAvatar name={name} />
                  {unread && (
                    <span
                      className="absolute -right-0.5 -top-0.5 h-3 w-3 rounded-full border-2 border-card bg-emerald-500"
                      aria-label={space.t("inbox.new_message")}
                    />
                  )}
                </span>
                <span className="flex min-h-0 min-w-0 flex-col justify-center gap-1">
                  <span className="flex min-w-0 items-center gap-1.5">
                    <span className="min-w-0 flex-1 truncate text-sm font-semibold" title={name}>{name}</span>
                    {c.human_takeover && <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-accent" title={space.t("inbox.human_takeover")} />}
                  </span>
                  <span className="line-clamp-2 min-w-0 break-words text-xs leading-4 text-muted-foreground" title={preview}>
                    {c.match_message_content ? (
                      <>
                        <span className="mr-1 text-[9px] font-semibold uppercase">
                          {c.match_sender === "lead" ? String(space.cfg.terminology.record ?? "Lead") : c.match_sender === "ai" ? "AI" : "Agent"}:
                        </span><MatchSnippet text={preview} term={threadSearch} />
                      </>
                    ) : (
                      preview
                    )}
                  </span>
                  <span className="flex h-5 min-w-0 items-center gap-1">
                    {c.stage && <StageBadge stage={c.stage} className="h-5 max-w-[118px] truncate px-1.5 py-0 text-[9px]" />}
                    {c.tags.length > 0 && (
                      <span className="inline-flex h-5 min-w-0 max-w-[112px] items-center gap-1 rounded-full bg-muted px-1.5 text-[9px] font-medium text-muted-foreground" title={c.tags.join(", ")}>
                        <Tag className="h-2.5 w-2.5 shrink-0" />
                        <span className="min-w-0 truncate">{c.tags[0]}</span>
                        {c.tags.length > 1 && <span className="shrink-0">+{c.tags.length - 1}</span>}
                      </span>
                    )}
                  </span>
                </span>
                <span className="flex w-9 shrink-0 flex-col items-end gap-1 self-start pt-1">
                  <span
                    className={cn(
                      "inline-flex h-5 min-w-7 items-center justify-center rounded-full px-1 text-[10px] font-semibold",
                      unread ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300" : waiting === "late" ? "bg-red-100 text-red-700 dark:bg-red-950 dark:text-red-300" : waiting === "warn" ? "bg-amber-100 text-amber-700 dark:bg-amber-950 dark:text-amber-300" : "text-muted-foreground",
                    )}
                    title={waiting ? space.t("inbox.waiting_for", { time: relTime(c.last_message_at) }) : undefined}
                  >{relTime(c.last_message_at ?? c.conversation_updated_at)}</span>
                </span>
              </button>
            );
          })}
          {threadQuery.isLoading && (
            <div className="flex items-center justify-center gap-2 p-6 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" /> Loading…
            </div>
          )}
          {!threadQuery.isLoading && threads.length === 0 && (
            <p className="p-6 text-center text-sm text-muted-foreground">{space.t("inbox.no_conversations")}</p>
          )}
          {threadQuery.hasNextPage && (
            <div
              ref={loadMoreRef}
              className="flex items-center justify-center gap-2 p-4 text-xs text-muted-foreground"
            >
              {threadQuery.isFetchingNextPage ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  Loading more…
                </>
              ) : (
                <span>Scroll for more</span>
              )}
            </div>
          )}
          {!threadQuery.hasNextPage && threads.length > 0 && (
            <p className="p-3 text-center text-[11px] text-muted-foreground">
              End of results · {threads.length}
            </p>
          )}

        </div>
      </div>

      {/* Timeline + composer */}
      <div
        className={cn(
          "flex-col overflow-hidden rounded-2xl border bg-card shadow-card md:flex",
          active ? "flex" : "hidden md:flex",
        )}
      >
        {active ? (
          <>
            <div className="space-y-2 border-b px-3 py-2">
              <div className="flex min-w-0 items-center justify-between gap-2">
                <span className="flex min-w-0 items-center gap-2">
                  <button
                    onClick={() => setActive(null)}
                    className="-ml-1 shrink-0 rounded-md p-1 hover:bg-muted md:hidden"
                    aria-label="Back to conversations"
                  >
                    <ArrowLeft className="h-5 w-5 text-muted-foreground" />
                  </button>
                  <ThreadAvatar name={activeName} />
                  <span className="flex min-w-0 flex-col">
                    <span className="max-w-full truncate text-sm font-semibold" title={activeName}>{activeName}</span>
                    <span className="truncate text-xs text-muted-foreground" title={activePhone ?? ""}>{activePhone}</span>
                  </span>
                </span>
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button size="icon" variant="ghost" className="h-9 w-9 shrink-0" aria-label={space.t("nav.more")}>
                      <MoreHorizontal className="h-4 w-4" />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="max-h-[80vh] w-64 overflow-y-auto">
                    <DropdownMenuItem disabled={toggleTakeover.isPending} onSelect={() => toggleTakeover.mutate(!takeover)}>
                      {takeover ? <Play className="h-4 w-4" /> : <Pause className="h-4 w-4" />}
                      {takeover ? space.t("inbox.resume_ai") : space.t("inbox.pause_ai")}
                    </DropdownMenuItem>
                    <DropdownMenuItem onSelect={() => activePhone && recordActions.openRecordByPhone(activePhone)}>
                      <ClipboardList className="h-4 w-4" /> {space.t("a.open_record", { record: String(space.cfg.terminology.record ?? "record") })}
                    </DropdownMenuItem>
                    <DropdownMenuItem onSelect={() => setPanelOpen((v) => !v)}>
                      {panelOpen ? <PanelRightClose className="h-4 w-4" /> : <PanelRightOpen className="h-4 w-4" />}
                      {panelOpen ? space.t("inbox.hide_details") : space.t("inbox.show_details")}
                    </DropdownMenuItem>
                    {canPause && activePhone && workflowState && (
                      <DropdownMenuItem disabled={pauseWorkflow.isPending} onSelect={() => pauseWorkflow.mutate(workflowState !== "paused")}>
                        {workflowState === "paused" ? <Play className="h-4 w-4" /> : <Pause className="h-4 w-4" />}
                        {workflowState === "paused" ? space.t("inbox.resume_workflow") : space.t("inbox.pause_workflow")}
                      </DropdownMenuItem>
                    )}
                    <DropdownMenuSeparator />
                    {activePhone && canPause && (
                      <div className="space-y-2 px-1 py-1">
                        <LeadWorkflowManager
                          phone={activePhone}
                          trigger={<Button size="sm" variant="outline" className="h-8 w-full justify-start gap-2 px-2 text-xs"><WorkflowIcon className="h-3.5 w-3.5" /> {space.t("inbox.workflows")}</Button>}
                        />
                      </div>
                    )}
                    {activePhone && (
                      <div className="space-y-2 px-1 py-1">
                        <ConversationTickets
                          phone={activePhone}
                          trigger={<span className="flex items-center gap-2"><MessageSquare className="h-3.5 w-3.5" /> {space.t("inbox.tickets")}</span>}
                        />
                      </div>
                    )}
                  </DropdownMenuContent>
                </DropdownMenu>
              </div>
              <div className="grid grid-cols-2 gap-1.5 sm:flex sm:flex-wrap sm:items-center">
                {activePhone && (
                  <>
                    <Button asChild size="sm" variant="outline" className="h-8 min-w-0 gap-1 px-2 text-xs">
                      <a href={`tel:${activePhone}`}><PhoneCall className="h-3.5 w-3.5 shrink-0" />{space.t("a.call")}</a>
                    </Button>
                    <Button asChild size="sm" variant="outline" className="h-8 min-w-0 gap-1 px-2 text-xs">
                      <a href={`https://wa.me/${digitsOnly(activePhone)}`} target="_blank" rel="noreferrer"><MessageCircle className="h-3.5 w-3.5 shrink-0" />{space.t("a.whatsapp")}</a>
                    </Button>
                  </>
                )}
                <Button size="sm" variant="outline" className="h-8 min-w-0 gap-1 px-2 text-xs" onClick={openBookings}>
                  <CalendarPlus className="h-3.5 w-3.5 shrink-0" />{space.t("a.book")}
                </Button>
                <Button
                  size="sm"
                  className="h-8 min-w-0 gap-1 px-2 text-xs"
                  disabled={!activeThread?.lead_id}
                  onClick={() => activeThread?.lead_id && recordActions.recordOutcome({ leadId: activeThread.lead_id, name: activeName })}
                >
                  <ClipboardCheck className="h-3.5 w-3.5 shrink-0" />{space.t("a.record_outcome")}
                </Button>
              </div>
            </div>


            {/* Scheduled banner */}
            {activeScheduled.length > 0 && (
              <div className="space-y-1 border-b bg-muted/30 px-4 py-2">
                {activeScheduled.map((s) => (
                  <div key={s.id} className="flex items-center justify-between gap-2 text-xs">
                    <span className="flex items-center gap-1.5 text-muted-foreground">
                      <Clock className="h-3 w-3" />
                      <span className="line-clamp-1">{s.message_content}</span>
                    </span>
                    <span className="flex shrink-0 items-center gap-2">
                      <span className="text-muted-foreground">{new Date(s.scheduled_for).toLocaleString()}</span>
                      <button onClick={() => cancel.mutate(s.id)} className="text-destructive hover:opacity-70">
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </span>
                  </div>
                ))}
              </div>
            )}

            <div className="flex-1 space-y-3 overflow-y-auto p-4">
              {activeMsgs.map((m) => {
                const isLead = m.sender === "lead";
                const isHuman = m.sender === "agent" || m.sender === "human";
                if (m.sender === "note") {
                  return (
                    <div key={m.id} className="flex justify-center">
                      <div className="max-w-[85%] rounded-full bg-muted/60 px-3 py-1 text-center text-[11px] text-muted-foreground">
                        {m.message_content}
                      </div>
                    </div>
                  );
                }
                return (
                  <div key={m.id} className={cn("flex", isLead ? "justify-start" : "justify-end")}>
                    <div
                      className={cn(
                        "max-w-[75%] rounded-2xl px-4 py-2 text-sm",
                        isLead
                          ? "bg-muted text-foreground"
                          : isHuman
                            ? "bg-accent text-accent-foreground"
                            : "bg-primary text-primary-foreground",
                      )}
                    >
                      <div className="mb-1 flex items-center gap-1 text-[10px] font-semibold uppercase opacity-70">
                        {isLead ? (
                          <>
                            <User className="h-3 w-3" /> Student
                          </>
                        ) : isHuman ? (
                          <>
                            <UserCog className="h-3 w-3" /> Agent
                          </>
                        ) : (
                          <>
                            <Bot className="h-3 w-3" /> AI
                          </>
                        )}
                      </div>
                      {m.attachment_url && (
                        <div className="mb-1">
                          {m.attachment_kind === "image" ? (
                            <img
                              src={m.attachment_url}
                              alt="attachment"
                              className="max-h-64 rounded-lg object-cover"
                            />
                          ) : m.attachment_kind === "audio" ? (
                            <audio controls src={m.attachment_url} className="w-full" />
                          ) : m.attachment_kind === "video" ? (
                            <video controls src={m.attachment_url} className="max-h-64 rounded-lg" />
                          ) : (
                            <a
                              href={m.attachment_url}
                              target="_blank"
                              rel="noreferrer"
                              className="flex items-center gap-1.5 rounded-md bg-background/40 px-2 py-1 text-xs underline"
                            >
                              <FileText className="h-3.5 w-3.5" /> Open file
                            </a>
                          )}
                        </div>
                      )}
                      {m.message_content && <p className="whitespace-pre-wrap">{m.message_content}</p>}
                      <div className="mt-1 flex items-center justify-end gap-1 text-[10px] opacity-60">
                        <span>{new Date(m.received_at).toLocaleString()}</span>
                        {!isLead && m.sender !== "note" && (() => {
                          // WhatsApp-style ticks: one grey ✓ = sent, two grey ✓✓ = delivered,
                          // two blue ✓✓ = read, red ! = failed.
                          const st = (m.delivery_status ?? "").toLowerCase();
                          if (st === "failed")
                            return (
                              <span title={m.delivery_error ?? "Failed to deliver"}>
                                <AlertCircle className="h-3 w-3 text-destructive" aria-label="Failed" />
                              </span>
                            );
                          if (st === "read") return <CheckCheck className="h-3 w-3 text-sky-400" aria-label="Read" />;
                          if (st === "delivered") return <CheckCheck className="h-3 w-3" aria-label="Delivered" />;
                          if (st === "sent" || st === "") return <Check className="h-3 w-3" aria-label="Sent" />;
                          return null;
                        })()}
                      </div>
                    </div>
                  </div>
                );
              })}
              <div ref={bottomRef} />
            </div>

            {/* Composer */}
            <div className="border-t p-3">
              {pendingAttachment && (
                <div className="mb-2 flex items-center justify-between gap-2 rounded-md border bg-muted/40 px-2 py-1.5 text-xs">
                  <span className="flex min-w-0 items-center gap-1.5">
                    {pendingAttachment.kind === "image" ? (
                      <ImageIcon className="h-3.5 w-3.5 shrink-0" />
                    ) : pendingAttachment.kind === "audio" ? (
                      <Mic className="h-3.5 w-3.5 shrink-0" />
                    ) : (
                      <FileText className="h-3.5 w-3.5 shrink-0" />
                    )}
                    <span className="truncate">{pendingAttachment.filename}</span>
                  </span>
                  <button
                    type="button"
                    onClick={() => setPendingAttachment(null)}
                    className="shrink-0 text-muted-foreground hover:text-destructive"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              )}
              <Textarea
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                    e.preventDefault();
                    handleSend();
                  }
                }}
                placeholder="Type a reply…  (⌘/Ctrl + Enter to send)"
                rows={2}
                className="resize-none"
              />
              <input
                ref={fileInputRef}
                type="file"
                className="hidden"
                accept="image/*,audio/*,video/*,application/pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt,.csv"
                onChange={handleFilePick}
              />
              <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Button
                    variant="ghost"
                    size="icon"
                    className="h-8 w-8"
                    disabled={uploading || recording}
                    onClick={() => fileInputRef.current?.click()}
                    title="Attach file"
                  >
                    {uploading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Paperclip className="h-4 w-4" />}
                  </Button>
                  <Button
                    variant={recording ? "destructive" : "ghost"}
                    size="icon"
                    className="h-8 w-8"
                    disabled={uploading}
                    onClick={() => (recording ? stopRecording() : startRecording())}
                    title={recording ? "Stop recording" : "Record voice note"}
                  >
                    {recording ? <StopCircle className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
                  </Button>
                  {activePhone ? (
                    <ChatTemplatePicker
                      phone={activePhone}
                      {...(sendWorkspace ? { workspaceId: sendWorkspace } : {})}
                      disabled={uploading || recording}
                      onInsert={(text) => setDraft((current) => (current.trim() ? `${current}\n${text}` : text))}
                    />
                  ) : null}
                  <span className="text-[11px] text-muted-foreground">Send from</span>
                  <Select
                    value={sendWorkspace || "__default"}
                    onValueChange={(v) => setSendWorkspace(v === "__default" ? "" : v)}
                  >
                    <SelectTrigger className="h-8 w-[170px] text-xs">
                      <SelectValue placeholder="Lead's default inbox" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="__default">Lead&apos;s default inbox</SelectItem>
                      {workspaces.map((w) => (
                        <SelectItem key={w.id} value={w.id}>
                          {w.name ?? "Unnamed"}
                          {w.is_default ? " (default)" : ""}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="flex gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => setScheduleOpen(true)}
                    disabled={!draft.trim()}
                  >
                    <Clock className="mr-1 h-4 w-4" /> Schedule
                  </Button>
                  <Button
                    size="sm"
                    onClick={handleSend}
                    disabled={(!draft.trim() && !pendingAttachment) || send.isPending || uploading}
                  >
                    {send.isPending ? (
                      <Loader2 className="mr-1 h-4 w-4 animate-spin" />
                    ) : (
                      <Send className="mr-1 h-4 w-4" />
                    )}
                    Send
                  </Button>
                </div>
              </div>
            </div>
          </>
        ) : (
          <div className="flex flex-1 items-center justify-center gap-2 text-muted-foreground">
            <MessageSquare className="h-4 w-4" /> {space.t("inbox.select")}
          </div>
        )}
      </div>

      {/* Lead context panel */}
      {active && panelOpen && (
        <div className="hidden xl:block">
          <LeadPanel phone={active} />
        </div>
      )}

      {/* Schedule dialog */}
      <Dialog open={scheduleOpen} onOpenChange={setScheduleOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Schedule message</DialogTitle>
          </DialogHeader>
          <div className="space-y-3">
            <Textarea
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              placeholder="Message to send later…"
              rows={3}
            />
            <div className="space-y-1.5">
              <label className="text-sm font-medium">Send at</label>
              <Input type="datetime-local" value={scheduleAt} onChange={(e) => setScheduleAt(e.target.value)} />
            </div>
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setScheduleOpen(false)}>
              Cancel
            </Button>
            <Button
              onClick={() => {
                if (!draft.trim() || !scheduleAt) {
                  toast.error("Enter a message and time");
                  return;
                }
                schedule.mutate({
                  message: draft.trim(),
                  scheduledFor: new Date(scheduleAt).toISOString(),
                });
              }}
              disabled={schedule.isPending}
            >
              {schedule.isPending ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <Clock className="mr-1 h-4 w-4" />}
              Schedule
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* New conversation dialog */}
      <Dialog open={newOpen} onOpenChange={setNewOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Start new conversation</DialogTitle>
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1.5">
              <label className="text-sm font-medium">Phone number</label>
              <Input
                placeholder="e.g. +15551234567"
                value={newPhone}
                onChange={(e) => setNewPhone(e.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <label className="text-sm font-medium">Name (optional)</label>
              <Input
                placeholder="Lead name"
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <label className="text-sm font-medium">Send through workspace</label>
              <Select value={newWorkspace} onValueChange={setNewWorkspace}>
                <SelectTrigger>
                  <SelectValue placeholder="Default workspace" />
                </SelectTrigger>
                <SelectContent>
                  {workspaces.map((w) => (
                    <SelectItem key={w.id} value={w.id}>
                      {w.name ?? "Unnamed"}
                      {w.is_default ? " (default)" : ""}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <label className="text-sm font-medium">First message</label>
              <Textarea
                value={newMessage}
                onChange={(e) => setNewMessage(e.target.value)}
                placeholder="Type the first message…"
                rows={3}
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setNewOpen(false)}>
              Cancel
            </Button>
            <Button
              onClick={() => {
                if (!newPhone.trim() || !newMessage.trim()) {
                  toast.error("Enter a phone number and message");
                  return;
                }
                startConv.mutate({
                  phone: newPhone.trim(),
                  name: newName.trim(),
                  workspaceId: newWorkspace,
                  message: newMessage.trim(),
                });
              }}
              disabled={startConv.isPending}
            >
              {startConv.isPending ? (
                <Loader2 className="mr-1 h-4 w-4 animate-spin" />
              ) : (
                <Send className="mr-1 h-4 w-4" />
              )}
              Start
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
