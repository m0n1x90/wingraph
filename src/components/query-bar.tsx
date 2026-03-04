"use client";

import { useState, useRef, KeyboardEvent } from "react";
import { useWinGraphStore, PREBUILT_QUERIES } from "@/lib/store";
import { Badge } from "@/components/ui/badge";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandItem,
  CommandList,
  CommandSeparator,
} from "@/components/ui/command";
import {
  Search,
  Play,
  Clock,
  Zap,
  FileSearch,
  Link2,
  AlertTriangle,
  Target,
  Sparkles,
  CornerDownLeft,
} from "lucide-react";

const categoryIcons: Record<string, React.ReactNode> = {
  Overview: <Zap className="w-3.5 h-3.5" />,
  Dependencies: <Link2 className="w-3.5 h-3.5" />,
  Analysis: <AlertTriangle className="w-3.5 h-3.5" />,
  Search: <FileSearch className="w-3.5 h-3.5" />,
};

export default function QueryBar() {
  const { currentQuery, setCurrentQuery, runQuery, queryResult, queryHistory, binaries } =
    useWinGraphStore();
  const [filter, setFilter] = useState("");
  const [inputFocused, setInputFocused] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const categories = [...new Set(PREBUILT_QUERIES.map((q) => q.category))];
  const noData = binaries.length === 0;

  const handleRun = () => {
    if (currentQuery.trim()) runQuery(currentQuery.trim());
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter") handleRun();
  };

  return (
    <div className="flex flex-col h-full">
      {/* Query Input */}
      <div className="px-3 pt-3 pb-2.5 border-b space-y-2">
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
              value={currentQuery}
              onChange={(e) => setCurrentQuery(e.target.value)}
              onKeyDown={handleKeyDown}
              onFocus={() => setInputFocused(true)}
              onBlur={() => setInputFocused(false)}
              placeholder={noData ? "Loading..." : "SHOW EXE IMPORTS"}
              className="flex-1 min-w-0 bg-transparent text-xs font-mono h-8 outline-none placeholder:text-muted-foreground/60 text-foreground"
              disabled={noData}
            />
          </div>
          <button
            onClick={handleRun}
            disabled={noData || !currentQuery.trim()}
            className="flex items-center justify-center w-8 h-8 shrink-0 rounded-r-lg border-l transition-colors disabled:opacity-30 disabled:pointer-events-none bg-blue-600 text-white hover:bg-blue-700 active:bg-blue-800"
            title="Run query"
          >
            <Play className="w-3.5 h-3.5" />
          </button>
        </div>

        {queryResult && (
          <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
            <Target className="w-3 h-3 shrink-0 text-blue-500" />
            <span className="truncate">{queryResult.summary}</span>
          </div>
        )}

        {!queryResult && !noData && (
          <div className="flex items-center gap-1.5 text-[10px] text-muted-foreground/50">
            <CornerDownLeft className="w-3 h-3 shrink-0" />
            <span>Enter to run query</span>
          </div>
        )}
      </div>

      <Command className="flex-1 min-h-0 rounded-none border-0 bg-transparent" shouldFilter={true}>
        <div className="flex items-center gap-2 border-b px-3 h-8">
          <Sparkles className="w-3 h-3 shrink-0 text-muted-foreground" />
          <input
            placeholder="Search queries..."
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            className="flex-1 bg-transparent text-xs outline-none placeholder:text-muted-foreground"
          />
        </div>

        <CommandList className="max-h-none flex-1 overflow-y-auto styled-scrollbar">
          <CommandEmpty className="py-6 text-center text-xs text-muted-foreground">
            No matching queries.
          </CommandEmpty>

          {categories.map((cat) => {
            const queries = PREBUILT_QUERIES.filter((q) => q.category === cat);
            const filtered = filter
              ? queries.filter(
                  (q) =>
                    q.name.toLowerCase().includes(filter.toLowerCase()) ||
                    q.description.toLowerCase().includes(filter.toLowerCase()) ||
                    q.query.toLowerCase().includes(filter.toLowerCase())
                )
              : queries;
            if (filtered.length === 0) return null;

            return (
              <CommandGroup
                key={cat}
                heading={
                  <span className="flex items-center gap-1.5">
                    {categoryIcons[cat]}
                    {cat}
                  </span>
                }
              >
                {filtered.map((pq) => (
                  <CommandItem
                    key={pq.id}
                    value={`${pq.name} ${pq.description} ${pq.query}`}
                    onSelect={() => {
                      setCurrentQuery(pq.query);
                      if (!pq.query.endsWith(" ")) {
                        runQuery(pq.query);
                      } else {
                        inputRef.current?.focus();
                      }
                    }}
                    disabled={noData}
                    className="flex flex-col items-start gap-0.5 py-2 px-3 cursor-pointer rounded-none"
                  >
                    <div className="flex items-center gap-2 w-full">
                      <span className="text-xs font-medium">{pq.name}</span>
                      {pq.query.endsWith(" ") && (
                        <Badge variant="outline" className="text-[9px] h-4 ml-auto font-normal">
                          needs input
                        </Badge>
                      )}
                    </div>
                    <span className="text-[11px] text-muted-foreground leading-tight">
                      {pq.description}
                    </span>
                  </CommandItem>
                ))}
              </CommandGroup>
            );
          })}

          {queryHistory.length > 0 && (
            <>
              <CommandSeparator />
              <CommandGroup
                heading={
                  <span className="flex items-center gap-1.5">
                    <Clock className="w-3.5 h-3.5" />
                    Recent
                  </span>
                }
              >
                {queryHistory.slice(0, 10).map((q, i) => (
                  <CommandItem
                    key={i}
                    value={`history ${q}`}
                    onSelect={() => {
                      setCurrentQuery(q);
                      runQuery(q);
                    }}
                    className="cursor-pointer"
                  >
                    <Clock className="w-3 h-3 mr-2 opacity-40 shrink-0" />
                    <span className="font-mono text-xs truncate">{q}</span>
                  </CommandItem>
                ))}
              </CommandGroup>
            </>
          )}
        </CommandList>
      </Command>
    </div>
  );
}
