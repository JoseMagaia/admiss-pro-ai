// Client-safe role definitions and permission helpers (no secrets).
export type AppRole = "super_admin" | "admin" | "agent" | "client";

export const ROLE_LABELS: Record<AppRole, string> = {
  super_admin: "Super Admin",
  admin: "Admin",
  agent: "Agent",
  client: "Client",
};

export const ALL_ROLES: AppRole[] = ["super_admin", "admin", "agent", "client"];

/** Roles that operate the internal FLIQ workspace. The client role never joins this list:
 * every internal surface guards against it server-side, not just in the UI. */
export const TEAM_ROLES: AppRole[] = ["super_admin", "admin", "agent"];

// Dashboard top-level tabs each role may access.
export const TAB_ACCESS: Record<string, AppRole[]> = {
  leads: ["super_admin", "admin", "agent"],
  messages: ["super_admin", "admin", "agent"],
  contacts: ["super_admin", "admin", "agent"], // directory of contacted people
  bookings: ["super_admin", "admin", "agent"],
  pipeline: ["super_admin", "admin", "agent"],
  meeting_outcomes: ["super_admin", "admin"], // record specialist meeting results (no agent)
  orchestration: ["super_admin"], // visual workflow builder + responder agents
  settings: ["super_admin", "admin"], // agent: no settings
  conversions: ["super_admin", "admin"], // first-touch conversion report up to booking
};

// Settings sub-sections each role may access.
export const SETTINGS_ACCESS: Record<string, AppRole[]> = {
  space_setup: ["super_admin", "admin"], // Space Admin: language, formats, terminology, stage rules, blueprint
  company: ["super_admin", "admin"],
  programs: ["super_admin", "admin"],
  lab: ["super_admin", "admin"],
  prompt: ["super_admin"], // AI Prompt
  variables: ["super_admin"], // AI Variables
  chatwoot: ["super_admin"], // Chatwoot
  workspaces: ["super_admin"], // Chatwoot workspaces (multi-inbox)
  actions: ["super_admin"], // HTTP Actions
  provider: ["super_admin"], // AI Provider (built-in vs own key)
  users: ["super_admin"], // User management
  spaces: ["super_admin"], // Spaces (multi-tenant sub-accounts)
  ticketing: ["super_admin", "admin"], // Ticket queues, tags and broadcasts
  audio: ["super_admin"], // Audio delivery format (mp3 file, voice note…)
  calcom: ["super_admin"], // Cal.com scheduling (AI books and confirms meetings)
  client_portal: ["super_admin", "admin"], // the Space's client results area (goal, ledger, disputes)
  conversions: ["super_admin"], // Conversion tracking + Meta sending (token is server-only)
  mcp: ["super_admin"], // Remote MCP server documentation & endpoints
};

export function canAccessTab(role: AppRole | null | undefined, tab: string): boolean {
  if (!role) return false;
  if (role === "client") return false; // the client never sees internal tabs
  return TAB_ACCESS[tab]?.includes(role) ?? false;
}

export function canAccessSettingsSection(role: AppRole | null | undefined, section: string): boolean {
  if (!role) return false;
  if (role === "client") return false; // the client never sees internal settings
  return SETTINGS_ACCESS[section]?.includes(role) ?? false;
}

/* ----------------------- GRANULAR PERMISSIONS ----------------------- */
// Feature access granted per-user by a super admin (beyond their base role).
export const ADVANCED_PERMISSION = "advanced";

export const PERMISSION_LABELS: Record<string, string> = {
  [ADVANCED_PERMISSION]: "Advanced (Reports & Opportunities)",
};

export const CLEAN_LEADS_PERMISSION = "clean_leads";
PERMISSION_LABELS[CLEAN_LEADS_PERMISSION] = "Clean up leads (bulk move by booking status)";

export const ALL_PERMISSIONS = [ADVANCED_PERMISSION, CLEAN_LEADS_PERMISSION] as const;

// Admins and super admins can always clean up leads; other users need the
// "clean_leads" permission granted by an admin.
export function canCleanLeads(
  role: AppRole | null | undefined,
  permissions: string[] | null | undefined,
): boolean {
  if (role === "super_admin" || role === "admin") return true;
  return (permissions ?? []).includes(CLEAN_LEADS_PERMISSION);
}

// The Advanced area is always available to super admins, and to any user the
// super admin has granted the "advanced" permission to.
export function canAccessAdvanced(
  role: AppRole | null | undefined,
  permissions: string[] | null | undefined,
): boolean {
  if (role === "super_admin") return true;
  return (permissions ?? []).includes(ADVANCED_PERMISSION);
}

// Advanced sub-sections (mirrors the Settings sub-menu pattern).
export const ADVANCED_SECTIONS = ["reports", "opportunities"] as const;
export type AdvancedSection = (typeof ADVANCED_SECTIONS)[number];
