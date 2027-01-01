import { createFileRoute, Link, Navigate } from "@tanstack/react-router";
import { SpaceProvider, useSpace } from "@/components/dashboard/space/SpaceProvider";
import { WorkspaceHost } from "@/components/dashboard/space/WorkspaceHost";
import { TodayTab } from "@/components/dashboard/space/TodayTab";
import { FunnelDashboard } from "@/components/dashboard/space/FunnelDashboard";
import { ConversionsTab } from "@/components/dashboard/ConversionsTab";
import { useCallback, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { getActiveSpaceContext } from "@/lib/spaces.functions";
import {
  Users,
  MessageSquare,
  Calendar,
  KanbanSquare,
  Workflow as WorkflowIcon,
  ClipboardCheck,
  Settings as SettingsIcon,
  Gauge,
  ListTodo,
  BarChart3,
  ArrowLeft,
  LogOut,
  Loader2,
  MoreHorizontal,
  TrendingUp,
  UserCircle,
  ChevronDown,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { ThemeToggle } from "@/components/ThemeToggle";
import { Toaster } from "@/components/ui/sonner";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { LeadsTab } from "@/components/dashboard/LeadsTab";
import { MessagesTab } from "@/components/dashboard/MessagesTab";
import { BookingsTab } from "@/components/dashboard/BookingsTab";
import { PipelineTab } from "@/components/dashboard/PipelineTab";
import { OrchestrationTab } from "@/components/dashboard/OrchestrationTab";
import { MeetingOutcomesTab } from "@/components/dashboard/MeetingOutcomesTab";
import { SettingsTab } from "@/components/dashboard/SettingsTab";
import { AdvancedTab } from "@/components/dashboard/advanced/AdvancedTab";
import { GlobalLeadSearch } from "@/components/dashboard/GlobalLeadSearch";
import { DashboardStats } from "@/components/dashboard/DashboardStats";
import { useAuth } from "@/hooks/useAuth";
import { canAccessTab, canAccessAdvanced, ROLE_LABELS } from "@/lib/roles";
import { DashboardNavProvider } from "@/lib/dashboard-nav";
import { SpaceSwitcher } from "@/components/dashboard/SpaceSwitcher";
import { NotificationBell } from "@/components/dashboard/tickets/NotificationBell";
import { useBranding } from "@/lib/useBranding";

export const Route = createFileRoute("/_authenticated/dashboard")({
  head: () => ({
    meta: [
      { title: "Dashboard — FLIQ" },
      { name: "description", content: "Work queues, records, conversations, bookings and reporting for your team." },
      { name: "robots", content: "noindex" },
    ],
  }),
  // ?record=<id> opens the Record Workspace on top of any tab (deep link, scoped to the active Space).
  validateSearch: (s: Record<string, unknown>): { record?: string } =>
    typeof s["record"] === "string" && s["record"] ? { record: s["record"] } : {},
  component: DashboardPage,
});

function DashboardPage() {
  return (
    <SpaceProvider>
      <Dashboard />
    </SpaceProvider>
  );
}

const ALL_TABS = [
  { id: "today", label: "Today", icon: ListTodo },
  { id: "dashboard", label: "Dashboard", icon: BarChart3 },
  { id: "conversions", label: "Conversions", icon: TrendingUp },
  { id: "messages", label: "Inbox", icon: MessageSquare },
  { id: "bookings", label: "Bookings", icon: Calendar },
  { id: "pipeline", label: "Pipeline", icon: KanbanSquare },
  { id: "meeting_outcomes", label: "Meeting Outcomes", icon: ClipboardCheck },
  { id: "orchestration", label: "Orchestration", icon: WorkflowIcon },
  { id: "advanced", label: "Advanced", icon: Gauge },
  { id: "leads", label: "Leads", icon: Users },
  { id: "settings", label: "Settings", icon: SettingsIcon },
] as const;

type TabId = (typeof ALL_TABS)[number]["id"];

const FILTERABLE_TABS: Record<string, string> = {
  leads: "leads",
  messages: "messages",
  contacts: "contacts",
  bookings: "bookings",
  pipeline: "pipeline",
};

function Dashboard() {
  const { loading, profile, signOut, viewAs, exitViewAs } = useAuth();
  const [tab, setTab] = useState<TabId>("today");
  const [bookingsOpenToSlots, setBookingsOpenToSlots] = useState(false);
  const space = useSpace();
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const setRecord = useCallback(
    (id: string | null) => void navigate({ to: ".", search: id ? { record: id } : {}, replace: true }),
    [navigate],
  );
  const [globalQuery, setGlobalQuery] = useState("");
  const [moreOpen, setMoreOpen] = useState(false);
  const [pendingConversation, setPendingConversation] = useState<string | null>(null);
  const brand = useBranding();

  const spaceCtxFn = useServerFn(getActiveSpaceContext);
  const { data: spaceCtx } = useQuery({ queryKey: ["active-space-context"], queryFn: () => spaceCtxFn() });

  const openConversation = useCallback((phone: string) => {
    setBookingsOpenToSlots(false);
    void navigate({ to: ".", search: {}, replace: true });
    setPendingConversation(phone);
    setGlobalQuery("");
    setTab("messages");
  }, [navigate]);
  const openBookings = useCallback(() => {
    setBookingsOpenToSlots(true);
    setTab("bookings");
  }, []);
  const selectTab = useCallback((next: TabId) => {
    setBookingsOpenToSlots(false);
    setTab(next);
  }, []);
  const handleBookingSlotsOpened = useCallback(() => setBookingsOpenToSlots(false), []);

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background">
        <Loader2 className="h-6 w-6 animate-spin text-primary" />
      </div>
    );
  }

  const role = profile.role;
  // The client role never sees the internal workspace — it lives in the portal.
  if (role === "client") return <Navigate to="/portal" replace />;
  const flags = spaceCtx?.flags ?? {};
  const isSuperAdmin = spaceCtx?.isSuperAdmin ?? role === "super_admin";
  const suspended = spaceCtx?.status === "suspended" && !isSuperAdmin;
  // A feature is visible when its flag is on (default on if unknown) — super
  // admins always see everything regardless of the active Space's plan.
  const flagOn = (key: string) => isSuperAdmin || flags[key] !== false;

  const advancedAccess = canAccessAdvanced(role, profile.permissions) && flagOn("advanced");
  const tabs = ALL_TABS.filter((t) => {
    if (t.id === "advanced") return advancedAccess;
    // New workspace surfaces sit behind a per-Space flag (on unless switched off) for rollout and rollback.
    if (t.id === "today") return flagOn("workspace_v2") && !!role;
    if (t.id === "dashboard") return flagOn("workspace_v2") && (role === "super_admin" || role === "admin");
    if (t.id === "orchestration" && !flagOn("orchestration")) return false;
    return canAccessTab(role, t.id);
  });
  const activeTab = tabs.some((t) => t.id === tab) ? tab : tabs[0]?.id ?? "leads";
  const tabLabel = (t: { id: string; label: string }) =>
    t.id === "today"
      ? space.t("nav.today")
      : t.id === "dashboard"
        ? space.t("nav.dashboard")
        : t.id === "messages"
          ? space.t("nav.inbox")
          : t.label;


  return (
    <DashboardNavProvider value={{ openConversation, openBookings, globalQuery }}>
    <WorkspaceHost recordId={search.record ?? null} onRecordChange={setRecord}>
    <div className="flex min-h-screen bg-background">
      {/* Sidebar */}
      <aside className="sticky top-0 hidden h-screen w-60 shrink-0 flex-col bg-sidebar px-4 py-6 text-sidebar-foreground lg:flex">
        <Link to="/" className="mb-8 flex items-center gap-2 px-2">
          <img
            src={brand.logoDark}
            alt={`${brand.name} logo`}
            className="w-auto object-contain"
            style={{
              height: `${(56 * brand.scale) / 100}px`,
              maxWidth: `${(200 * brand.scale) / 100}px`,
            }}
          />
        </Link>
        <nav className="flex flex-1 flex-col gap-1">
          {tabs.map((t) => (
            <button
              key={t.id}
              onClick={() => selectTab(t.id)}
              className={cn(
                "flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors",
                activeTab === t.id
                  ? "bg-sidebar-accent text-sidebar-accent-foreground"
                  : "text-sidebar-foreground/70 hover:bg-sidebar-accent/50 hover:text-sidebar-foreground",
              )}
            >
              <t.icon className="h-4 w-4" />
              {tabLabel(t)}
            </button>
          ))}
        </nav>

        <div className="mt-4 space-y-2 border-t border-sidebar-border/50 pt-4">
          <SpaceSwitcher />
          <NotificationBell />
          <ThemeToggle variant="sidebar" />
          <div className="px-2">
            <p className="truncate text-sm font-medium">{profile.full_name ?? profile.email}</p>
            <p className="text-xs text-sidebar-foreground/60">{role ? ROLE_LABELS[role] : "No role"}</p>
          </div>
          {role === "super_admin" && (
            <div className="relative">
              <button
                className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-sm text-sidebar-foreground/70 hover:bg-sidebar-accent/50 hover:text-sidebar-foreground"
              >
                <UserCircle className="h-4 w-4" />
                <span className="flex-1 truncate">View as...</span>
                <ChevronDown className="h-4 w-4" />
              </button>
              <div className="absolute bottom-full left-0 right-0 mb-1 z-10">
                <div className="rounded-lg border bg-popover p-1 shadow-lg">
                  {(["admin", "agent", "client"] as const).map((r) => (
                    <button
                      key={r}
                      onClick={() => viewAs(r)}
                      className={cn(
                        "flex w-full items-center gap-2 rounded px-2 py-1.5 text-sm font-medium transition-colors",
                        profile.viewAsRole === r
                          ? "bg-primary text-primary-foreground"
                          : "text-sidebar-foreground hover:bg-sidebar-accent/50",
                      )}
                    >
                      {profile.viewAsRole === r && <span className="h-3 w-3 flex-shrink-0">✓</span>}
                      <span>{ROLE_LABELS[r]}</span>
                    </button>
                  ))}
                  {profile.viewAsRole && (
                    <button
                      onClick={exitViewAs}
                      className={cn(
                        "flex w-full items-center gap-2 rounded px-2 py-1.5 text-sm font-medium text-destructive hover:bg-destructive/10 transition-colors",
                      )}
                    >
                      <span>Exit view-as mode</span>
                    </button>
                  )}
                </div>
              </div>
            </div>
          )}
          <button
            onClick={signOut}
            className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-sm text-sidebar-foreground/70 hover:bg-sidebar-accent/50 hover:text-sidebar-foreground"
          >
            <LogOut className="h-4 w-4" /> Sign out
          </button>
          <Link
            to="/"
            className="flex items-center gap-2 rounded-lg px-3 py-2 text-sm text-sidebar-foreground/60 hover:text-sidebar-foreground"
          >
            <ArrowLeft className="h-4 w-4" /> Back to site
          </Link>
        </div>
      </aside>

      {/* Main */}
      <main className="flex-1 overflow-x-hidden">
        {/* Mobile top bar: brand + theme + sign out. Tab navigation lives in the bottom bar. */}
        <div className="flex items-center justify-between border-b bg-card px-4 py-2.5 lg:hidden">
          <span className="flex items-center gap-2 font-display font-semibold">
            <img
              src={brand.logoDark}
              alt=""
              className="w-auto object-contain"
              style={{ height: `${(32 * brand.scale) / 100}px`, maxWidth: `${(120 * brand.scale) / 100}px` }}
            />
          </span>
          <span className="flex items-center gap-1">
            <ThemeToggle variant="icon" />
            <button onClick={signOut} className="rounded-lg p-1.5 text-muted-foreground" aria-label="Sign out">
              <LogOut className="h-4 w-4" />
            </button>
          </span>
        </div>

        <div className="mx-auto max-w-7xl px-4 py-6 pb-24 sm:px-6 lg:pb-6">
          <header className="mb-6 flex flex-wrap items-start justify-between gap-3">
            <div>
            <h1 className="font-display text-2xl font-bold">
              {tabLabel(ALL_TABS.find((x) => x.id === activeTab) ?? { id: activeTab, label: activeTab })}
            </h1>
            {activeTab !== "messages" && (
              <p className="text-sm text-muted-foreground">
                {activeTab === "today" ? space.t("today.subtitle") : brand.tagline}
              </p>
            )}
            </div>
            {!suspended && activeTab !== "messages" && (
              <GlobalLeadSearch
                onOpen={openConversation}
                value={globalQuery}
                onChange={setGlobalQuery}
                filterLabel={FILTERABLE_TABS[activeTab] ?? null}
              />
            )}
          </header>

          {suspended ? (
            <div className="rounded-2xl border border-destructive/40 bg-destructive/5 p-8 text-center">
              <h2 className="font-display text-lg font-semibold text-destructive">This Space is suspended</h2>
              <p className="mx-auto mt-2 max-w-md text-sm text-muted-foreground">
                Access to {spaceCtx?.name || "this Space"} is currently paused. Please contact your administrator to
                restore access.
              </p>
            </div>
          ) : (
            <>
              {activeTab !== "settings" &&
                activeTab !== "today" &&
                activeTab !== "dashboard" &&
                activeTab !== "conversions" &&
                activeTab !== "orchestration" &&
                activeTab !== "advanced" &&
                activeTab !== "messages" &&
                activeTab !== "meeting_outcomes" && <DashboardStats />}

              <div className="mt-6">
                {activeTab === "today" && <TodayTab />}
                {activeTab === "dashboard" && <FunnelDashboard />}
                {activeTab === "conversions" && <ConversionsTab />}
                {activeTab === "leads" && <LeadsTab />}
                {activeTab === "messages" && <MessagesTab pendingConversation={pendingConversation} onPendingHandled={() => setPendingConversation(null)} />}
                {activeTab === "bookings" && <BookingsTab openSlots={bookingsOpenToSlots} onSlotsOpened={handleBookingSlotsOpened} />}
                {activeTab === "pipeline" && <PipelineTab canAdvanced={advancedAccess} />}
                {activeTab === "meeting_outcomes" && <MeetingOutcomesTab />}
                {activeTab === "orchestration" && <OrchestrationTab />}
                {activeTab === "advanced" && <AdvancedTab />}
                {activeTab === "settings" && <SettingsTab role={role} />}
              </div>
            </>
          )}

        </div>
      </main>

      {/* Mobile bottom navigation: large targets, icon + short label, nothing essential hidden. */}
      <nav className="fixed inset-x-0 bottom-0 z-30 border-t bg-card/95 backdrop-blur lg:hidden">
        <div className="mx-auto flex max-w-md items-stretch">
          {(
            [
              ["today", ListTodo],
              ["messages", MessageSquare],
              ["pipeline", KanbanSquare],
              ["bookings", Calendar],
            ] as Array<[string, typeof ListTodo]>
          )
            .filter(([id]) => tabs.some((t) => t.id === id))
            .map(([id, Icon]) => {
              const t = tabs.find((x) => x.id === id)!;
              return (
                <button
                  key={id}
                  onClick={() => selectTab(id as TabId)}
                  className={cn(
                    "flex flex-1 flex-col items-center gap-1 py-2 text-[11px] font-medium",
                    activeTab === id ? "text-primary" : "text-muted-foreground",
                  )}
                >
                  <Icon className="h-5 w-5" />
                  <span className="max-w-[72px] truncate">{tabLabel(t)}</span>
                </button>
              );
            })}
          <button
            onClick={() => setMoreOpen(true)}
            className={cn(
              "flex flex-1 flex-col items-center gap-1 py-2 text-[11px] font-medium",
              moreOpen ? "text-primary" : "text-muted-foreground",
            )}
          >
            <MoreHorizontal className="h-5 w-5" />
            <span>{space.t("nav.more")}</span>
          </button>
        </div>
      </nav>
      <Dialog open={moreOpen} onOpenChange={setMoreOpen}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>{space.t("nav.more")}</DialogTitle>
          </DialogHeader>
          <div className="grid grid-cols-2 gap-2">
            {tabs.map((t) => (
              <button
                key={t.id}
                onClick={() => {
                  selectTab(t.id);
                  setMoreOpen(false);
                }}
                className={cn(
                  "flex items-center gap-2 rounded-xl border p-3 text-sm font-medium",
                  activeTab === t.id ? "border-primary bg-primary/10 text-primary" : "hover:bg-muted/50",
                )}
              >
                <t.icon className="h-4 w-4" />
                <span className="truncate">{tabLabel(t)}</span>
              </button>
            ))}
          </div>
        </DialogContent>
      </Dialog>

      <Toaster position="top-right" richColors />
    </div>
    </WorkspaceHost>
    </DashboardNavProvider>
  );
}
