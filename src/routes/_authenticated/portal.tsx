import { createFileRoute, Navigate, Outlet } from "@tanstack/react-router";
import { Loader2 } from "lucide-react";
import { useAuth } from "@/hooks/useAuth";
import { PortalApp } from "@/components/portal/PortalApp";

/**
 * The client's results area. Only the "client" role may enter; team members are
 * sent back to the internal dashboard. All data access is validated again
 * server-side in the portal functions (this gate is UX, not the boundary).
 */
export const Route = createFileRoute("/_authenticated/portal")({
  ssr: false,
  component: function PortalRoute() {
    const { loading, profile } = useAuth();
    if (loading) {
      return (
        <div className="flex min-h-screen items-center justify-center bg-background">
          <Loader2 className="h-6 w-6 animate-spin text-primary" />
        </div>
      );
    }
    if (profile.role && profile.role !== "client") return <Navigate to="/dashboard" />;
    if (profile.role !== "client") return <Navigate to="/auth" />;
    return (
      <>
        <PortalApp />
        <Outlet />
      </>
    );
  },
});
