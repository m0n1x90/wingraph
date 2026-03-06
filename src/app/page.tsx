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
  SidebarFooter,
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
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import {
  Database,
  Network,
  Loader2,
  AlertCircle,
  RefreshCw,
  Radar,
  Info,
  Monitor,
  Clock,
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
    metadata,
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
        <SidebarFooter className="border-t bg-muted/20 px-3 py-2.5">
          <div className="flex items-center justify-between">
            <span className="text-[10px] text-muted-foreground">
              Built by{" "}
              <a
                href="https://x.com/m0n1x90"
                target="_blank"
                rel="noopener noreferrer"
                className="font-medium text-foreground/70 hover:text-foreground transition-colors"
              >
                m0n1x90
              </a>
            </span>
            <div className="flex items-center gap-2">
              <a
                href="https://x.com/m0n1x90"
                target="_blank"
                rel="noopener noreferrer"
                className="text-muted-foreground hover:text-foreground transition-colors"
                title="X (Twitter)"
              >
                <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor">
                  <path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z" />
                </svg>
              </a>
              <a
                href="https://github.com/m0n1x90"
                target="_blank"
                rel="noopener noreferrer"
                className="text-muted-foreground hover:text-foreground transition-colors"
                title="GitHub"
              >
                <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor">
                  <path d="M12 .297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7 3.633 17.7c-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 1.02.006 2.04.138 3 .405 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12" />
                </svg>
              </a>
            </div>
          </div>
        </SidebarFooter>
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

            {/* Info button */}
            {metadata && (
              <Popover>
                <PopoverTrigger asChild>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="h-7 w-7"
                    title="Data info"
                  >
                    <Info className="w-3.5 h-3.5" />
                  </Button>
                </PopoverTrigger>
                <PopoverContent className="w-72 p-3" align="end">
                  <div className="space-y-3">
                    <h4 className="text-sm font-semibold">Scan Information</h4>
                    <div className="space-y-2 text-xs">
                      {metadata.generatedAt && (
                        <div className="flex items-start gap-2">
                          <Clock className="w-3.5 h-3.5 mt-0.5 text-muted-foreground shrink-0" />
                          <div>
                            <p className="text-muted-foreground">Last Updated</p>
                            <p className="font-medium">
                              {new Date(metadata.generatedAt).toLocaleString()}
                            </p>
                          </div>
                        </div>
                      )}
                      {(metadata.windowsVersion || metadata.system) && (
                        <div className="flex items-start gap-2">
                          <Monitor className="w-3.5 h-3.5 mt-0.5 text-muted-foreground shrink-0" />
                          <div>
                            <p className="text-muted-foreground">System</p>
                            {metadata.windowsVersion && (
                              <p className="font-medium">{metadata.windowsVersion}</p>
                            )}
                            {/* {metadata.system && (
                              <p className="text-muted-foreground">{metadata.system}</p>
                            )} */}
                          </div>
                        </div>
                      )}
                      {metadata.scanPath && (
                        <div className="flex items-start gap-2">
                          <Database className="w-3.5 h-3.5 mt-0.5 text-muted-foreground shrink-0" />
                          <div>
                            <p className="text-muted-foreground">Scan Path</p>
                            <p className="font-medium font-mono text-[11px]">{metadata.scanPath}</p>
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                </PopoverContent>
              </Popover>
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
