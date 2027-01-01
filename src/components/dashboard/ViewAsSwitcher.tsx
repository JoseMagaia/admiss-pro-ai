import { Check, ChevronDown, UserCircle } from "lucide-react";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";
import { ROLE_LABELS, type AppRole } from "@/lib/roles";
import { VIEW_AS_ROLES, type ViewAsRole } from "@/lib/view-as";
import { useSpace } from "./space/SpaceProvider";

/** Super admin only: preview the app as another role, and return from it. */
export function ViewAsSwitcher({
  current, onPick, onExit, className,
}: {
  current: AppRole | null | undefined;
  onPick: (role: ViewAsRole) => void;
  onExit: () => void;
  className?: string;
}) {
  const { t } = useSpace();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button type="button" className={cn("flex w-full items-center gap-2 rounded-lg px-3 py-2 text-sm", className)}>
          <UserCircle className="h-4 w-4 shrink-0" />
          <span className="min-w-0 flex-1 truncate text-left">
            {current ? t("viewas.banner", { role: ROLE_LABELS[current] }) : t("viewas.button")}
          </span>
          <ChevronDown className="h-4 w-4 shrink-0" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-52">
        {VIEW_AS_ROLES.map((r) => (
          <DropdownMenuItem key={r} onSelect={() => onPick(r)}>
            <Check className={cn("h-4 w-4", current === r ? "opacity-100" : "opacity-0")} />
            {ROLE_LABELS[r]}
          </DropdownMenuItem>
        ))}
        {current && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={onExit} className="text-destructive focus:text-destructive">
              {t("viewas.exit")} · {ROLE_LABELS.super_admin}
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
