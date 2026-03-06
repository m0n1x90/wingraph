"use client";

import { useEffect, useState } from "react";
import { useWinGraphStore } from "@/lib/store";
import GraphView from "@/components/graph-view";
import QueryBar from "@/components/query-bar";
import NodeDetail from "@/components/node-detail";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Separator } from "@/components/ui/separator";
import {
  Sidebar,
  SidebarContent,
  SidebarHeader,
  SidebarInset,
  SidebarProvider,
  SidebarTrigger,
  SidebarRail,
} from "@/components/ui/sidebar";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import {
  Database,
  Network,
  Loader2,
  AlertCircle,
  RefreshCw,
  Radar,
} from "lucide-react";

// ── Left sidebar content ──
function QuerySidebarContent() {
  return <QueryBar />;
}

export default function Home() {
  const {
    binaries,
    isLoading,
    selectedNode,
    detailPanelOpen,
    dataLoaded,
    dataError,
    loadData,
    pinnedNodes,
    pinNode,
    buildPinnedGraph,
  } = useWinGraphStore();

  const [detailOpen, setDetailOpen] = useState(false);
  const [urlRestored, setUrlRestored] = useState(false);

  // Auto-load data on mount
  useEffect(() => {
    loadData();
  }, [loadData]);

  // Restore pinned nodes from URL on data load
  useEffect(() => {
    if (!dataLoaded) return;
    const params = new URLSearchParams(window.location.search);
    const pinned = params.get("pinned");
    if (pinned) {
      const ids = pinned.split(",").filter(Boolean).slice(0, 3);
      for (const id of ids) pinNode(id);
      if (ids.length > 0) {
        setTimeout(() => buildPinnedGraph(), 50);
      }
    }
    setUrlRestored(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dataLoaded]);

  // Sync pinned nodes → URL (only after initial restore)
  useEffect(() => {
    if (!urlRestored) return;
    const url = new URL(window.location.href);
    if (pinnedNodes.length > 0) {
      url.searchParams.set("pinned", pinnedNodes.join(","));
    } else {
      url.searchParams.delete("pinned");
    }
    window.history.replaceState({}, "", url.toString());
  }, [pinnedNodes, urlRestored]);

  // Open detail sheet on mobile when a node is selected
  useEffect(() => {
    if (selectedNode && typeof window !== "undefined" && window.innerWidth < 768) {
      setDetailOpen(true);
    }
  }, [selectedNode]);

  return (
    <SidebarProvider>
      {/* ── Left Sidebar ── */}
      <Sidebar collapsible="offcanvas" className="border-r">
        <SidebarHeader className="h-12 flex flex-row items-center gap-2.5 px-4 border-b bg-muted/30">
          <div className="flex items-center justify-center w-7 h-7 rounded-md text-white">
            <Radar className="w-4 h-4 text-amber-500" />
          </div>
          <div className="flex flex-col">
            <span className="font-semibold text-sm leading-none tracking-tight">WinGraph</span>
          </div>
        </SidebarHeader>
        <SidebarContent className="p-0 gap-0 overflow-hidden">
          <QuerySidebarContent />
        </SidebarContent>
        <SidebarRail />
      </Sidebar>

      {/* ── Main area ── */}
      <SidebarInset className="overflow-hidden min-h-0 max-h-screen">
        {/* Top header bar */}
        <header className="flex items-center h-12 shrink-0 border-b bg-background px-3 gap-2">
          <SidebarTrigger className="-ml-1" />
          <Separator orientation="vertical" className="h-4" />

          <div className="flex items-center gap-2">
            <Radar className="w-4 h-4 text-amber-500 md:hidden" />
            <span className="text-sm font-semibold md:hidden">WinGraph</span>
          </div>

          <div className="flex items-center gap-2 ml-auto">
            {binaries.length > 0 && (
              <div className="flex items-center gap-1.5 text-xs text-muted-foreground hidden sm:flex">
                <Database className="w-3.5 h-3.5" />
                <span>{binaries.length} binaries</span>
              </div>
            )}

            {isLoading && (
              <div className="flex items-center gap-1.5 text-xs text-blue-400">
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                <span className="hidden sm:inline">Loading...</span>
              </div>
            )}

            {/* Detail panel toggle (shows when a node is selected) */}
            {selectedNode && (
              <Button
                variant="outline"
                size="sm"
                className="h-7 text-xs gap-1.5 hidden max-lg:flex"
                onClick={() => setDetailOpen(true)}
              >
                Details
              </Button>
            )}

            <Button
              variant="ghost"
              size="icon"
              className="h-7 w-7"
              onClick={() => {
                useWinGraphStore.setState({ dataLoaded: false });
                loadData();
              }}
              title="Reload data"
            >
              <RefreshCw className="w-3.5 h-3.5" />
            </Button>
          </div>
        </header>

        {/* Content area: graph + optional right detail panel */}
        <div className="flex flex-1 min-h-0 overflow-hidden">
          {/* Graph */}
          <div className="flex-1 flex min-h-0 relative overflow-hidden">
            {isLoading && !dataLoaded ? (
              <div className="flex-1 flex items-center justify-center">
                <div className="text-center">
                  <Loader2 className="w-10 h-10 mx-auto mb-4 text-blue-400 animate-spin" />
                  <p className="text-sm text-muted-foreground">Loading binary data...</p>
                </div>
              </div>
            ) : dataError ? (
              <div className="flex-1 flex items-center justify-center">
                <div className="text-center max-w-md px-4">
                  <AlertCircle className="w-10 h-10 mx-auto mb-4 text-red-500" />
                  <h2 className="text-lg font-semibold mb-2">Failed to load data</h2>
                  <p className="text-sm text-muted-foreground mb-4">{dataError}</p>
                  <p className="text-xs text-muted-foreground mb-4">
                    Run <code className="px-1.5 py-0.5 rounded bg-muted font-mono text-xs">.\scan-system32.ps1</code> to generate the data file.
                  </p>
                  <Button
                    variant="outline"
                    onClick={() => {
                      useWinGraphStore.setState({ dataLoaded: false, dataError: null });
                      loadData();
                    }}
                  >
                    <RefreshCw className="w-4 h-4 mr-2" /> Retry
                  </Button>
                </div>
              </div>
            ) : (
              <GraphView />
            )}
          </div>

          {/* Right detail panel - desktop */}
          {selectedNode && detailPanelOpen && (
            <aside className="w-90 h-full border-l bg-sidebar shrink-0 hidden lg:flex lg:flex-col overflow-hidden">
              <NodeDetail />
            </aside>
          )}
        </div>

        {/* Right detail sheet - mobile/tablet */}
        <Sheet open={detailOpen} onOpenChange={setDetailOpen}>
          <SheetContent side="right" className="w-[340px] sm:w-[380px] p-0">
            <SheetHeader className="sr-only">
              <SheetTitle>Node Details</SheetTitle>
            </SheetHeader>
            <NodeDetail />
          </SheetContent>
        </Sheet>
      </SidebarInset>
    </SidebarProvider>
  );
}
