"use client";

import { useState, type ReactNode } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  FileText,
  Menu,
  MessageSquareText,
  Search,
  ShieldCheck,
  UserCircle2,
} from "lucide-react";
import { BrandLogo } from "@/components/BrandLogo";
import { LogoutButton } from "@/components/LogoutButton";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Separator } from "@/components/ui/separator";
import {
  isWorkspaceNavItemActive,
  type WorkspaceRouteHref,
} from "@/lib/workspaceNav";

export interface WorkspaceUser {
  id: string;
  email: string;
  fullName: string | null;
}

interface WorkspaceShellProps {
  user: WorkspaceUser;
  totalDocuments?: number | null;
  children: ReactNode;
}

function SidebarBody({
  user,
  pathname,
  totalDocuments,
  onNavigate,
}: {
  user: WorkspaceUser;
  pathname: string;
  totalDocuments?: number | null;
  onNavigate?: () => void;
}) {
  const navItems: Array<{
    href: WorkspaceRouteHref;
    label: string;
    icon: typeof FileText;
    count?: number | null;
  }> = [
    {
      href: "/dashboard",
      label: "Document Library",
      icon: FileText,
      count: totalDocuments,
    },
    {
      href: "/dashboard/search",
      label: "Vector Search",
      icon: Search,
    },
    {
      href: "/dashboard/chat",
      label: "RAG Chat",
      icon: MessageSquareText,
    },
  ];

  return (
    <div className="flex h-full flex-col justify-between gap-6">
      <div className="space-y-6">
        <div className="px-1">
          <BrandLogo showSubtitle={false} />
          <p className="mt-1.5 font-mono text-[11px] uppercase tracking-[0.18em] text-indigo-400">
            Document Workspace
          </p>
        </div>

        <Separator className="bg-zinc-800/80" />

        <nav aria-label="Workspace navigation" className="space-y-1.5">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = isWorkspaceNavItemActive(pathname, item.href);

            return (
              <Link
                key={item.href}
                href={item.href}
                onClick={onNavigate}
                aria-current={active ? "page" : undefined}
                className={
                  active
                    ? "flex items-center justify-between rounded-lg border border-indigo-500/30 bg-indigo-500/10 px-3 py-2 text-sm font-medium text-white transition-colors hover:bg-indigo-500/15"
                    : "flex items-center justify-between rounded-lg border border-transparent px-3 py-2 text-sm font-medium text-zinc-400 transition-colors hover:border-zinc-800/80 hover:bg-zinc-900/60 hover:text-zinc-100"
                }
              >
                <span className="flex items-center gap-2.5">
                  <Icon
                    className={`size-4 ${active ? "text-indigo-400" : "text-zinc-400"}`}
                    aria-hidden="true"
                  />
                  <span>{item.label}</span>
                </span>
                {typeof item.count === "number" ? (
                  <Badge
                    variant="secondary"
                    className="bg-indigo-500/20 font-mono text-[11px] text-indigo-200"
                  >
                    {item.count}
                  </Badge>
                ) : null}
              </Link>
            );
          })}
        </nav>
      </div>

      <div className="space-y-3">
        <div className="rounded-xl border border-zinc-800/90 bg-zinc-900/70 p-3.5">
          <div className="flex items-center gap-2.5">
            <div className="flex size-8 shrink-0 items-center justify-center rounded-lg border border-indigo-500/30 bg-indigo-500/10 text-indigo-300">
              <UserCircle2 className="size-4" aria-hidden="true" />
            </div>
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-medium text-zinc-100">
                {user.fullName ?? "Workspace Member"}
              </p>
              <p className="truncate font-mono text-[11px] text-zinc-400">
                {user.email}
              </p>
            </div>
          </div>

          <div className="mt-3 flex items-center justify-between border-t border-zinc-800/80 pt-2.5">
            <span className="inline-flex items-center gap-1.5 font-mono text-[11px] text-emerald-300">
              <ShieldCheck className="size-3.5" aria-hidden="true" />
              RLS Protected
            </span>
            <LogoutButton />
          </div>
        </div>
      </div>
    </div>
  );
}

/**
 * Responsive dark zinc/indigo shell for the authenticated ViralLens workspace.
 */
export function WorkspaceShell({
  user,
  totalDocuments,
  children,
}: WorkspaceShellProps) {
  const pathname = usePathname() ?? "/dashboard";
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  return (
    <div className="relative flex min-h-screen flex-col bg-zinc-950 text-zinc-100 lg:flex-row">
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-x-0 -top-40 h-96 bg-gradient-to-b from-indigo-500/12 via-violet-500/5 to-transparent blur-3xl"
      />

      {/* Desktop Sidebar */}
      <aside className="relative z-10 hidden w-72 shrink-0 border-r border-zinc-800/80 bg-zinc-950/90 p-5 lg:block">
        <div className="sticky top-5 h-[calc(100vh-2.5rem)]">
          <SidebarBody
            user={user}
            pathname={pathname}
            totalDocuments={totalDocuments}
          />
        </div>
      </aside>

      {/* Mobile Header */}
      <header className="relative z-20 flex items-center justify-between border-b border-zinc-800/80 bg-zinc-950/90 px-4 py-3 backdrop-blur lg:hidden">
        <BrandLogo showSubtitle={false} />

        <div className="flex items-center gap-2">
          <Dialog open={mobileMenuOpen} onOpenChange={setMobileMenuOpen}>
            <DialogTrigger asChild>
              <Button
                variant="outline"
                size="icon-sm"
                aria-label="Open workspace navigation"
                className="border-zinc-800 bg-zinc-900/70 text-zinc-200 hover:bg-zinc-900"
              >
                <Menu className="size-4" aria-hidden="true" />
              </Button>
            </DialogTrigger>
            <DialogContent className="max-w-xs border-zinc-800 bg-zinc-950 p-5 text-zinc-100">
              <DialogHeader className="sr-only">
                <DialogTitle>Workspace Navigation</DialogTitle>
                <DialogDescription>
                  Navigate between workspace views and manage your session.
                </DialogDescription>
              </DialogHeader>
              <SidebarBody
                user={user}
                pathname={pathname}
                totalDocuments={totalDocuments}
                onNavigate={() => setMobileMenuOpen(false)}
              />
            </DialogContent>
          </Dialog>
        </div>
      </header>

      {/* Main Workspace Area */}
      <main className="relative z-10 flex-1">
        <div className="mx-auto w-full max-w-6xl px-4 py-6 sm:px-6 lg:px-8 lg:py-8">
          {children}
        </div>
      </main>
    </div>
  );
}
