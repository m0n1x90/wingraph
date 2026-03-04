"use client";

import { useWinGraphStore } from "@/lib/store";
import { Input } from "@/components/ui/input";
import { useState, useMemo, useRef, useCallback, useEffect } from "react";
import {
  Search,
  ArrowUpDown,
  ArrowUp,
  ArrowDown,
  Monitor,
  Cog,
  Cpu,
} from "lucide-react";

type SortKey = "name" | "type" | "imports" | "exports";

const typeConfig = {
  exe: { label: "EXE", color: "text-red-400 bg-red-500/15 border-red-500/30", icon: Monitor },
  dll: { label: "DLL", color: "text-blue-400 bg-blue-500/15 border-blue-500/30", icon: Cog },
  sys: { label: "SYS", color: "text-purple-400 bg-purple-500/15 border-purple-500/30", icon: Cpu },
  ocx: { label: "OCX", color: "text-green-400 bg-green-500/15 border-green-500/30", icon: Cog },
} as const;

const ROW_HEIGHT = 52; // px per row
const OVERSCAN = 8;    // extra rows above/below viewport

export default function BinaryTable() {
  const { binaries, setCurrentQuery, runQuery, setSelectedNode, selectedNode } =
    useWinGraphStore();
  const [search, setSearch] = useState("");
  const [sortBy, setSortBy] = useState<SortKey>("name");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("asc");
  const scrollRef = useRef<HTMLDivElement>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewHeight, setViewHeight] = useState(600);

  const filtered = useMemo(() => {
    let list = [...binaries];

    if (search) {
      const term = search.toLowerCase();
      list = list.filter(
        (b) =>
          b.name.toLowerCase().includes(term) ||
          b.type.includes(term)
      );
    }

    list.sort((a, b) => {
      let cmp = 0;
      switch (sortBy) {
        case "name":
          cmp = a.name.localeCompare(b.name);
          break;
        case "type":
          cmp = a.type.localeCompare(b.type);
          break;
        case "imports":
          cmp = a.imports.length - b.imports.length;
          break;
        case "exports":
          cmp = a.exports.length - b.exports.length;
          break;
      }
      return sortDir === "asc" ? cmp : -cmp;
    });

    return list;
  }, [binaries, search, sortBy, sortDir]);

  // Virtualization: compute visible window
  const totalHeight = filtered.length * ROW_HEIGHT;
  const startIdx = Math.max(0, Math.floor(scrollTop / ROW_HEIGHT) - OVERSCAN);
  const endIdx = Math.min(
    filtered.length,
    Math.ceil((scrollTop + viewHeight) / ROW_HEIGHT) + OVERSCAN
  );
  const visibleItems = filtered.slice(startIdx, endIdx);
  const offsetTop = startIdx * ROW_HEIGHT;

  const onScroll = useCallback(() => {
    if (scrollRef.current) {
      setScrollTop(scrollRef.current.scrollTop);
    }
  }, []);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    setViewHeight(el.clientHeight);
    const ro = new ResizeObserver(() => setViewHeight(el.clientHeight));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const toggleSort = (col: SortKey) => {
    if (sortBy === col) {
      setSortDir(sortDir === "asc" ? "desc" : "asc");
    } else {
      setSortBy(col);
      setSortDir("asc");
    }
  };

  const SortIcon = ({ col }: { col: SortKey }) => {
    if (sortBy !== col)
      return <ArrowUpDown className="w-3 h-3 text-muted-foreground/50" />;
    return sortDir === "asc" ? (
      <ArrowUp className="w-3 h-3 text-foreground" />
    ) : (
      <ArrowDown className="w-3 h-3 text-foreground" />
    );
  };

  if (binaries.length === 0) return null;

  return (
    <div className="flex flex-col h-full min-h-0">
      {/* Search + stats */}
      <div className="px-3 pt-3 pb-2 space-y-2 shrink-0">
        <div className="relative">
          <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-muted-foreground" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter binaries..."
            className="pl-8 h-8 text-xs bg-background border-input"
          />
        </div>
        <div className="text-[11px] text-muted-foreground">
          Showing {filtered.length} of {binaries.length} binaries
        </div>
      </div>

      {/* Sort controls */}
      <div className="flex items-center gap-0.5 px-2 pb-1.5 shrink-0">
        {(["name", "type", "imports", "exports"] as SortKey[]).map((col) => (
          <button
            key={col}
            onClick={() => toggleSort(col)}
            className={`flex items-center gap-1 px-2 py-1 rounded-md text-[10px] font-medium transition-colors ${
              sortBy === col
                ? "bg-muted text-foreground"
                : "text-muted-foreground hover:text-foreground hover:bg-muted/50"
            }`}
          >
            {col === "imports" ? "Imp" : col === "exports" ? "Exp" : col.charAt(0).toUpperCase() + col.slice(1)}
            <SortIcon col={col} />
          </button>
        ))}
      </div>

      <div className="border-t" />

      {/* Virtualized scrollable list */}
      <div
        ref={scrollRef}
        onScroll={onScroll}
        className="flex-1 min-h-0 overflow-y-auto styled-scrollbar"
      >
        <div style={{ height: totalHeight, position: "relative" }}>
          <div style={{ position: "absolute", top: offsetTop, left: 0, right: 0 }}>
            {visibleItems.map((bin) => {
              const config = typeConfig[bin.type as keyof typeof typeConfig] || typeConfig.dll;
              const Icon = config.icon;
              const isActive = selectedNode === bin.id;

              return (
                <button
                  key={bin.id}
                  onClick={() => {
                    setSelectedNode(bin.id);
                    setCurrentQuery(`SHOW BINARY ${bin.name}`);
                    runQuery(`SHOW BINARY ${bin.name}`);
                  }}
                  className={`w-full flex items-center gap-2.5 px-3 py-2 text-left transition-colors hover:bg-accent group ${
                    isActive ? "bg-accent" : ""
                  }`}
                  style={{ height: ROW_HEIGHT }}
                >
                  {/* Type icon */}
                  <div
                    className={`flex items-center justify-center w-6 h-6 rounded border shrink-0 ${config.color}`}
                  >
                    <Icon className="w-3 h-3" />
                  </div>

                  {/* Name + meta */}
                  <div className="flex-1 min-w-0">
                    <div
                      className={`text-xs font-mono truncate ${
                        isActive ? "text-foreground font-medium" : "text-foreground/80 group-hover:text-foreground"
                      }`}
                    >
                      {bin.name}
                    </div>
                    <div className="flex items-center gap-2 mt-0.5">
                      <span className="text-[10px] text-muted-foreground">
                        {bin.imports.length} imp
                      </span>
                      <span className="text-[10px] text-muted-foreground">
                        {bin.exports.length} exp
                      </span>
                    </div>
                  </div>

                  {/* Type tag */}
                  <span
                    className={`text-[9px] font-semibold px-1.5 py-0.5 rounded border shrink-0 ${config.color}`}
                  >
                    {config.label}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
