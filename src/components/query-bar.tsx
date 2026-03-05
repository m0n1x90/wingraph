"use client";

import { useState, useRef, useEffect, useCallback } from "react";
import { useWinGraphStore, PREBUILT_QUERIES } from "@/lib/store";
import type { FunctionSearchResult } from "@/lib/store";
import {
  Search,
  FileSearch,
  Link2,
  AlertTriangle,
  Zap,
  Target,
  ChevronRight,
  X,
  Pin,
  PinOff,
  Braces,
  Box,
  Trash2,
} from "lucide-react";

const MAX_PINNED = 3;

const analysisIcons: Record<string, React.ReactNode> = {
  Overview: <Zap className="w-3.5 h-3.5" />,
  Dependencies: <Link2 className="w-3.5 h-3.5" />,
  Analysis: <AlertTriangle className="w-3.5 h-3.5" />,
  Search: <FileSearch className="w-3.5 h-3.5" />,
};

export default function QueryBar() {
  const {
    searchTerm,
    setSearchTerm,
    filteredBinaries,
    showBinary,
    runAnalysis,
    queryResult,
    binaries,
    functionSearchTerm,
    functionResults,
    searchFunctions,
    pinnedNodes,
    pinNode,
    unpinNode,
    clearPinnedNodes,
    buildPinnedGraph,
    runQuery,
  } = useWinGraphStore();

  const [mode, setMode] = useState<"binary" | "function">("binary");
  const [inputFocused, setInputFocused] = useState(false);
  const [localFuncTerm, setLocalFuncTerm] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const noData = binaries.length === 0;

  // Sync local function term when store changes (e.g. clear)
  useEffect(() => {
    setLocalFuncTerm(functionSearchTerm);
  }, [functionSearchTerm]);

  // Binary search — filter sidebar list only (no graph change until selection)
  const handleBinarySearch = useCallback(
    (value: string) => {
      setSearchTerm(value);
    },
    [setSearchTerm]
  );

  // Function search — instant local update, debounced store search
  const handleFunctionSearch = useCallback(
    (value: string) => {
      setLocalFuncTerm(value);
      if (debounceRef.current) clearTimeout(debounceRef.current);
      debounceRef.current = setTimeout(() => {
        searchFunctions(value);
      }, 400);
    },
    [searchFunctions]
  );

  useEffect(() => {
    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
    };
  }, []);

  const clearSearch = () => {
    if (mode === "binary") {
      setSearchTerm("");
    } else {
      setLocalFuncTerm("");
      searchFunctions("");
    }
  };

  const currentTerm = mode === "binary" ? searchTerm : localFuncTerm;

  const canPin = pinnedNodes.length < MAX_PINNED;

  const handlePinBinary = (binId: string) => {
    pinNode(binId);
  };

  const handlePinFunction = (funcName: string) => {
    const funcId = `func:${funcName.toLowerCase()}`;
    pinNode(funcId);
  };

  // Analysis queries (non-parametrized ones)
  const analysisQueries = PREBUILT_QUERIES.filter((q) => !q.query.endsWith(" "));

  // Limit displayed results
  const displayedBinaries = filteredBinaries.slice(0, 50);

  return (
    <div className="flex flex-col h-full">
      {/* Pinned nodes basket */}
      {pinnedNodes.length > 0 && (
        <div className="px-3 pt-2.5 pb-1.5 border-b border-blue-500/30 bg-blue-950/15">
          <div className="flex items-center justify-between mb-1.5">
            <div className="flex items-center gap-1 text-[10px] font-medium text-muted-foreground uppercase tracking-wider">
              <span className="relative flex h-2 w-2">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-blue-400 opacity-75"></span>
                <span className="relative inline-flex rounded-full h-2 w-2 bg-blue-500"></span>
              </span>
              Pinned ({pinnedNodes.length}/{MAX_PINNED})
            </div>
            <button
              onClick={clearPinnedNodes}
              className="text-[10px] text-muted-foreground hover:text-destructive transition-colors flex items-center gap-0.5"
              title="Clear all pinned"
            >
              <Trash2 className="w-2.5 h-2.5" />
            </button>
          </div>
          <div className="space-y-1">
            {pinnedNodes.map((nodeId) => {
              const isFunc = nodeId.startsWith("func:");
              const label = isFunc ? nodeId.replace("func:", "") : nodeId;
              const bin = !isFunc ? binaries.find((b) => b.id === nodeId) : null;
              return (
                <div
                  key={nodeId}
                  className="flex items-center gap-1.5 bg-background rounded-md px-2 py-1.5 border border-border/50 group"
                >
                  {isFunc ? (
                    <Braces className="w-3 h-3 text-amber-500 shrink-0" />
                  ) : (
                    <BinaryTypeIcon type={bin?.type || "dll"} />
                  )}
                  <span className="text-[11px] font-medium truncate flex-1 min-w-0">
                    {label}
                  </span>
                  <button
                    onClick={() => unpinNode(nodeId)}
                    className="p-0.5 rounded hover:bg-destructive/20 transition-colors opacity-0 group-hover:opacity-100"
                    title="Unpin"
                  >
                    <PinOff className="w-3 h-3 text-muted-foreground hover:text-destructive" />
                  </button>
                </div>
              );
            })}
          </div>
          <button
            onClick={buildPinnedGraph}
            className="w-full mt-1.5 py-1.5 rounded-md text-[11px] font-medium bg-blue-600 text-white hover:bg-blue-700 transition-colors"
          >
            Show Combined Graph
          </button>
        </div>
      )}

      {/* Search mode tabs + input */}
      <div className="px-3 pt-2.5 pb-2 border-b space-y-2">
        {/* Mode toggle */}
        <div className="flex rounded-lg bg-muted/50 p-0.5">
          <button
            onClick={() => setMode("binary")}
            className={`flex-1 flex items-center justify-center gap-1 px-2 py-1 rounded-md text-[11px] font-medium transition-all ${
              mode === "binary"
                ? "bg-background text-foreground shadow-sm"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            <Box className="w-3 h-3" />
            Binaries
          </button>
          <button
            onClick={() => setMode("function")}
            className={`flex-1 flex items-center justify-center gap-1 px-2 py-1 rounded-md text-[11px] font-medium transition-all ${
              mode === "function"
                ? "bg-background text-foreground shadow-sm"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            <Braces className="w-3 h-3" />
            Functions
          </button>
        </div>

        {/* Search input */}
        <div
          className={`flex items-center rounded-lg border bg-background transition-shadow ${
            inputFocused
              ? "ring-2 ring-blue-500/20 border-blue-500/40 shadow-sm"
              : "border-input hover:border-foreground/20"
          }`}
        >
          <div className="flex items-center gap-1.5 flex-1 min-w-0 px-2.5">
            <Search className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
            <input
              ref={inputRef}
              value={currentTerm}
              onChange={(e) =>
                mode === "binary"
                  ? handleBinarySearch(e.target.value)
                  : handleFunctionSearch(e.target.value)
              }
              onFocus={() => setInputFocused(true)}
              onBlur={() => setInputFocused(false)}
              placeholder={
                noData
                  ? "Loading..."
                  : mode === "binary"
                  ? "Search binaries..."
                  : "Search functions... (e.g. CreateFile)"
              }
              className="flex-1 min-w-0 bg-transparent text-xs h-8 outline-none placeholder:text-muted-foreground/60 text-foreground"
              disabled={noData}
            />
            {currentTerm && (
              <button
                onClick={clearSearch}
                className="p-0.5 rounded hover:bg-muted transition-colors"
              >
                <X className="w-3 h-3 text-muted-foreground" />
              </button>
            )}
          </div>
        </div>

        {queryResult && (
          <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
            <Target className="w-3 h-3 shrink-0 text-blue-500" />
            <span className="truncate">{queryResult.summary}</span>
          </div>
        )}
      </div>

      {/* Results panel */}
      <div className="flex-1 min-h-0 overflow-y-auto styled-scrollbar">
        {mode === "binary" ? (
          /* ── Binary search results ── */
          searchTerm.trim() ? (
            <div className="py-1">
              {displayedBinaries.length === 0 ? (
                <div className="px-3 py-6 text-center text-xs text-muted-foreground">
                  No binaries match &quot;{searchTerm}&quot;
                </div>
              ) : (
                <>
                  <div className="px-3 py-1.5 text-[10px] font-medium text-muted-foreground uppercase tracking-wider">
                    {filteredBinaries.length} result
                    {filteredBinaries.length !== 1 ? "s" : ""}
                  </div>
                  {displayedBinaries.map((bin) => {
                    const isPinned = pinnedNodes.includes(bin.id);
                    return (
                      <div
                        key={bin.id}
                        className="flex items-center gap-1 w-full px-3 py-1.5 hover:bg-accent transition-colors group"
                      >
                        <button
                          onClick={() => showBinary(bin.id)}
                          className="flex items-center gap-2 flex-1 min-w-0 text-left"
                        >
                          <BinaryTypeIcon type={bin.type} />
                          <div className="flex-1 min-w-0">
                            <div className="text-xs font-medium truncate">
                              {bin.name}
                            </div>
                            <div className="text-[10px] text-muted-foreground">
                              {bin.imports.length} imports ·{" "}
                              {bin.exports.length} exports
                            </div>
                          </div>
                        </button>
                        <button
                          onClick={() =>
                            isPinned ? unpinNode(bin.id) : handlePinBinary(bin.id)
                          }
                          disabled={!isPinned && !canPin}
                          className={`p-1 rounded transition-all shrink-0 ${
                            isPinned
                              ? "text-blue-500 hover:text-destructive"
                              : "text-muted-foreground/40 hover:text-blue-500 opacity-0 group-hover:opacity-100"
                          } disabled:opacity-20 disabled:pointer-events-none`}
                          title={isPinned ? "Unpin" : canPin ? "Pin node" : "Max 3 pinned"}
                        >
                          {isPinned ? (
                            <PinOff className="w-3.5 h-3.5" />
                          ) : (
                            <Pin className="w-3.5 h-3.5" />
                          )}
                        </button>
                        <ChevronRight className="w-3 h-3 text-muted-foreground opacity-0 group-hover:opacity-100 transition-opacity shrink-0" />
                      </div>
                    );
                  })}
                  {filteredBinaries.length > 50 && (
                    <div className="px-3 py-2 text-[10px] text-muted-foreground text-center">
                      +{filteredBinaries.length - 50} more...
                    </div>
                  )}
                </>
              )}
            </div>
          ) : (
            /* ── Default: analysis shortcuts ── */
            <div className="py-1">
              <div className="px-3 py-1.5 text-[10px] font-medium text-muted-foreground uppercase tracking-wider">
                Analysis
              </div>
              {analysisQueries.map((pq) => (
                <button
                  key={pq.id}
                  onClick={() => runAnalysis(pq.id)}
                  disabled={noData}
                  className="flex items-start gap-2 w-full px-3 py-2 text-left hover:bg-accent transition-colors group"
                >
                  <span className="mt-0.5 text-muted-foreground">
                    {analysisIcons[pq.category] || (
                      <Zap className="w-3.5 h-3.5" />
                    )}
                  </span>
                  <div className="flex-1 min-w-0">
                    <div className="text-xs font-medium">{pq.name}</div>
                    <div className="text-[10px] text-muted-foreground leading-tight">
                      {pq.description}
                    </div>
                  </div>
                </button>
              ))}
            </div>
          )
        ) : (
          /* ── Function search results ── */
          <div className="py-1">
            {localFuncTerm.trim() ? (
              functionResults.length === 0 ? (
                <div className="px-3 py-6 text-center text-xs text-muted-foreground">
                  {localFuncTerm !== functionSearchTerm
                    ? "Searching\u2026"
                    : <>No functions match &quot;{functionSearchTerm}&quot;</>
                  }
                </div>
              ) : (
                <>
                  <div className="px-3 py-1.5 text-[10px] font-medium text-muted-foreground uppercase tracking-wider">
                    {functionResults.length} function
                    {functionResults.length !== 1 ? "s" : ""}
                  </div>
                  {functionResults.map((fn) => {
                    const funcId = `func:${fn.name}`;
                    const isPinned = pinnedNodes.includes(funcId);
                    const totalRefs =
                      fn.exportedBy.length + fn.importedBy.length;
                    return (
                      <div
                        key={fn.name}
                        className="flex items-center gap-1 w-full px-3 py-1.5 hover:bg-accent transition-colors group"
                      >
                        <button
                          onClick={() =>
                            runQuery(`FIND FUNCTION ${fn.name}`)
                          }
                          className="flex items-center gap-2 flex-1 min-w-0 text-left"
                        >
                          <Braces className="w-4 h-4 text-amber-500 shrink-0" />
                          <div className="flex-1 min-w-0">
                            <div className="text-xs font-mono font-medium truncate">
                              {fn.name}
                            </div>
                            <div className="text-[10px] text-muted-foreground">
                              {fn.exportedBy.length} exporter
                              {fn.exportedBy.length !== 1 ? "s" : ""} ·{" "}
                              {fn.importedBy.length} importer
                              {fn.importedBy.length !== 1 ? "s" : ""}
                            </div>
                          </div>
                        </button>
                        <button
                          onClick={() =>
                            isPinned
                              ? unpinNode(funcId)
                              : handlePinFunction(fn.name)
                          }
                          disabled={!isPinned && !canPin}
                          className={`p-1 rounded transition-all shrink-0 ${
                            isPinned
                              ? "text-blue-500 hover:text-destructive"
                              : "text-muted-foreground/40 hover:text-blue-500 opacity-0 group-hover:opacity-100"
                          } disabled:opacity-20 disabled:pointer-events-none`}
                          title={
                            isPinned
                              ? "Unpin"
                              : canPin
                              ? "Pin function"
                              : "Max 3 pinned"
                          }
                        >
                          {isPinned ? (
                            <PinOff className="w-3.5 h-3.5" />
                          ) : (
                            <Pin className="w-3.5 h-3.5" />
                          )}
                        </button>
                        <ChevronRight className="w-3 h-3 text-muted-foreground opacity-0 group-hover:opacity-100 transition-opacity shrink-0" />
                      </div>
                    );
                  })}
                </>
              )
            ) : (
              <div className="px-3 py-8 text-center text-xs text-muted-foreground">
                <Braces className="w-6 h-6 mx-auto mb-2 opacity-40" />
                <p>Search for a function name</p>
                <p className="text-[10px] mt-1 text-muted-foreground/60">
                  e.g. CreateFileW, malloc, RegOpenKeyExW
                </p>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

// ── Tiny colored icon for binary type ─────────────────────────────────────────

function BinaryTypeIcon({ type }: { type: string }) {
  const colors: Record<string, string> = {
    exe: "bg-red-500",
    dll: "bg-blue-500",
    sys: "bg-violet-500",
    ocx: "bg-emerald-500",
    other: "bg-slate-500",
  };
  const letters: Record<string, string> = {
    exe: "E",
    dll: "D",
    sys: "S",
    ocx: "O",
    other: "B",
  };
  return (
    <div
      className={`flex items-center justify-center w-5 h-5 rounded-full ${
        colors[type] || colors.other
      } text-white text-[9px] font-bold shrink-0`}
    >
      {letters[type] || "B"}
    </div>
  );
}
