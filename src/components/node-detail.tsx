"use client";

import { useWinGraphStore } from "@/lib/store";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Badge } from "@/components/ui/badge";
import { Separator } from "@/components/ui/separator";
import { Button } from "@/components/ui/button";
import { X, FileBox, ArrowDownToLine, ArrowUpFromLine, ExternalLink } from "lucide-react";


export default function NodeDetail() {
  const { selectedNode, setSelectedNode, setDetailPanelOpen, binaries, runQuery, setCurrentQuery } = useWinGraphStore();

  if (!selectedNode) {
    return (
      <div className="h-full flex items-center justify-center p-4 text-center text-muted-foreground text-sm">
        <div>
          <FileBox className="w-8 h-8 mx-auto mb-2 opacity-50" />
          <p>Click a node in the graph to view details</p>
        </div>
      </div>
    );
  }

  // Check if it's a function node
  if (selectedNode.startsWith("func:")) {
    const funcName = selectedNode.replace("func:", "");
    const exporters = binaries.filter(b => b.exports.some(e => e.toLowerCase().includes(funcName)));
    const importers = binaries.filter(b => b.imports.some(imp => imp.functions.some(f => f.toLowerCase().includes(funcName))));

    return (
      <div className="h-full flex flex-col">
        <div className="p-3 border-b border-border flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <div className="w-3 h-3 shrink-0 bg-amber-500 rotate-45 scale-75" />
            <span className="font-mono text-sm font-semibold truncate">{funcName}</span>
          </div>
          <Button variant="ghost" size="icon" className="h-6 w-6 shrink-0" onClick={() => setDetailPanelOpen(false)}>
            <X className="w-4 h-4" />
          </Button>
        </div>

        <ScrollArea className="flex-1 min-h-0 overflow-hidden">
          <div className="p-3 space-y-4 max-w-full overflow-hidden">
            <div>
              <Badge variant="outline" className="mb-2">Function</Badge>
            </div>

            <div>
              <h4 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-2 flex items-center gap-1.5">
                <ArrowUpFromLine className="w-3 h-3" /> Exported by ({exporters.length})
              </h4>
              <div className="space-y-1">
                {exporters.map(b => (
                  <button
                    key={b.id}
                    onClick={() => {
                      setCurrentQuery(`SHOW BINARY ${b.name}`);
                      runQuery(`SHOW BINARY ${b.name}`);
                    }}
                    className="flex items-center gap-2 w-full p-1.5 px-2 rounded text-xs hover:bg-muted transition-colors min-w-0"
                    title={b.name}
                  >
                    <BinaryIcon type={b.type} />
                    <span className="font-mono truncate">{b.name}</span>
                    <ExternalLink className="w-3 h-3 ml-auto shrink-0 opacity-30" />
                  </button>
                ))}
              </div>
            </div>

            <Separator className="bg-muted" />

            <div>
              <h4 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-2 flex items-center gap-1.5">
                <ArrowDownToLine className="w-3 h-3" /> Imported by ({importers.length})
              </h4>
              <div className="space-y-1">
                {importers.map(b => (
                  <button
                    key={b.id}
                    onClick={() => {
                      setCurrentQuery(`SHOW BINARY ${b.name}`);
                      runQuery(`SHOW BINARY ${b.name}`);
                    }}
                    className="flex items-center gap-2 w-full p-1.5 px-2 rounded text-xs hover:bg-muted transition-colors min-w-0"
                    title={b.name}
                  >
                    <BinaryIcon type={b.type} />
                    <span className="font-mono truncate">{b.name}</span>
                    <ExternalLink className="w-3 h-3 ml-auto shrink-0 opacity-30" />
                  </button>
                ))}
              </div>
            </div>
          </div>
        </ScrollArea>
      </div>
    );
  }

  // Binary node
  const binary = binaries.find(b => b.id === selectedNode);
  if (!binary) {
    // It might be an external DLL not in our data
    const importers = binaries.filter(b => b.imports.some(i => i.dll.toLowerCase() === selectedNode));
    return (
      <div className="h-full flex flex-col">
        <div className="p-3 border-b border-border flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <div className="w-3 h-3 shrink-0 bg-blue-500 rounded-full" />
            <span className="font-mono text-sm font-semibold truncate">{selectedNode}</span>
          </div>
          <Button variant="ghost" size="icon" className="h-6 w-6 shrink-0" onClick={() => setDetailPanelOpen(false)}>
            <X className="w-4 h-4" />
          </Button>
        </div>
        <ScrollArea className="flex-1 min-h-0 overflow-hidden">
          <div className="p-3 max-w-full overflow-hidden">
          <Badge variant="outline" className="mb-3">External DLL</Badge>
          <p className="text-xs text-muted-foreground mb-3">This DLL was not included in the analyzed data.</p>
          <h4 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-2">
            Imported by ({importers.length})
          </h4>
          <div className="space-y-1">
            {importers.map(b => {
              const imp = b.imports.find(i => i.dll.toLowerCase() === selectedNode);
              return (
                <button
                  key={b.id}
                  onClick={() => {
                    setCurrentQuery(`SHOW BINARY ${b.name}`);
                    runQuery(`SHOW BINARY ${b.name}`);
                  }}
                  className="flex items-center justify-between w-full p-1.5 px-2 rounded text-xs hover:bg-muted transition-colors min-w-0 gap-2"
                  title={b.name}
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <BinaryIcon type={b.type} />
                    <span className="font-mono truncate">{b.name}</span>
                  </div>
                  <Badge variant="secondary" className="text-[10px] h-4 shrink-0">{imp?.functions.length || 0} funcs</Badge>
                </button>
              );
            })}
          </div>
          </div>
        </ScrollArea>
      </div>
    );
  }

  // Full binary detail
  const importers = binaries.filter(b => b.imports.some(i => i.dll.toLowerCase() === binary.id));

  return (
    <div className="h-full flex flex-col">
      <div className="p-3 border-b border-border flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <BinaryIcon type={binary.type} />
          <span className="font-mono text-sm font-semibold truncate">{binary.name}</span>
        </div>
        <Button variant="ghost" size="icon" className="h-6 w-6 shrink-0" onClick={() => setDetailPanelOpen(false)}>
          <X className="w-4 h-4" />
        </Button>
      </div>

      <ScrollArea className="flex-1 min-h-0 overflow-hidden">
        <div className="p-3 space-y-4 max-w-full overflow-hidden">
          <div className="flex flex-wrap gap-1.5">
            <Badge variant="outline">{binary.type.toUpperCase()}</Badge>
            <Badge variant="secondary">{binary.exports.length} exports</Badge>
            <Badge variant="secondary">{binary.imports.length} imported DLLs</Badge>
            <Badge variant="secondary">{importers.length} importers</Badge>
          </div>

          {binary.path && (
            <div className="text-[10px] text-muted-foreground font-mono break-all">{binary.path}</div>
          )}

          {/* Quick Actions */}
          <div className="flex flex-wrap gap-1.5">
            <Button
              variant="outline"
              size="sm"
              className="text-xs h-7"
              onClick={() => {
                setCurrentQuery(`SHOW CHAIN ${binary.name}`);
                runQuery(`SHOW CHAIN ${binary.name}`);
              }}
            >
              Dependency Chain
            </Button>
            <Button
              variant="outline"
              size="sm"
              className="text-xs h-7"
              onClick={() => {
                setCurrentQuery(`SHOW IMPORTERS OF ${binary.name}`);
                runQuery(`SHOW IMPORTERS OF ${binary.name}`);
              }}
            >
              Who Imports This?
            </Button>
          </div>

          <Separator className="bg-muted" />

          {/* Imports */}
          <div>
            <h4 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-2 flex items-center gap-1.5">
              <ArrowDownToLine className="w-3 h-3" /> Imports ({binary.imports.length} DLLs)
            </h4>
            <div className="space-y-2">
              {[...binary.imports].sort((a, b) => a.dll.localeCompare(b.dll, undefined, { sensitivity: 'base' })).map((imp, i) => (
                <ImportBlock key={i} dllName={imp.dll} functions={imp.functions} />
              ))}
              {binary.imports.length === 0 && (
                <p className="text-xs text-muted-foreground italic">No imports</p>
              )}
            </div>
          </div>

          <Separator className="bg-muted" />

          {/* Exports */}
          <div>
            <h4 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-2 flex items-center gap-1.5">
              <ArrowUpFromLine className="w-3 h-3" /> Exports ({binary.exports.length})
            </h4>
            <div className="space-y-0.5">
              {binary.exports.map((exp, i) => (
                <button
                  key={i}
                  onClick={() => {
                    setCurrentQuery(`FIND FUNCTION ${exp}`);
                    runQuery(`FIND FUNCTION ${exp}`);
                  }}
                  className="block w-full text-left p-1 px-2 rounded text-[11px] font-mono text-muted-foreground hover:bg-muted hover:text-foreground transition-colors truncate"
                  title={exp}
                >
                  {exp}
                </button>
              ))}
            </div>
            {binary.exports.length === 0 && (
              <p className="text-xs text-muted-foreground italic">No exports</p>
            )}
          </div>

          <Separator className="bg-muted" />

          {/* Imported By */}
          <div>
            <h4 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-2">
              Imported by ({importers.length})
            </h4>
            <div className="space-y-1">
              {importers.map(b => (
                <button
                  key={b.id}
                  onClick={() => {
                    setSelectedNode(b.id);
                    setCurrentQuery(`SHOW BINARY ${b.name}`);
                    runQuery(`SHOW BINARY ${b.name}`);
                  }}
                  className="flex items-center gap-2 w-full p-1.5 px-2 rounded text-xs hover:bg-muted transition-colors min-w-0"
                  title={b.name}
                >
                  <BinaryIcon type={b.type} />
                  <span className="font-mono truncate">{b.name}</span>
                  <ExternalLink className="w-3 h-3 ml-auto shrink-0 opacity-30" />
                </button>
              ))}
              {importers.length === 0 && (
                <p className="text-xs text-muted-foreground italic">Not imported by any analyzed binary</p>
              )}
            </div>
          </div>
        </div>
      </ScrollArea>
    </div>
  );
}

function BinaryIcon({ type }: { type: string }) {
  const colors: Record<string, string> = {
    exe: "bg-red-500",
    dll: "bg-blue-500",
    sys: "bg-purple-500",
    ocx: "bg-green-500",
  };
  const shapes: Record<string, string> = {
    exe: "rounded-sm",
    dll: "rounded-full",
    sys: "rounded-full",
    ocx: "rounded-full",
  };
  return <div className={`w-2.5 h-2.5 shrink-0 ${colors[type] || "bg-gray-500"} ${shapes[type] || "rounded-full"}`} />;
}

function ImportBlock({ dllName, functions }: { dllName: string; functions: string[] }) {
  const { setCurrentQuery, runQuery } = useWinGraphStore();

  return (
    <div className="rounded-md border border-border overflow-hidden">
      <button
        onClick={() => {
          setCurrentQuery(`SHOW BINARY ${dllName}`);
          runQuery(`SHOW BINARY ${dllName}`);
        }}
        className="flex items-center justify-between w-full p-2 text-xs hover:bg-muted transition-colors min-w-0 gap-2"
        title={dllName}
      >
        <div className="flex items-center gap-2 min-w-0">
          <div className="w-2.5 h-2.5 shrink-0 bg-blue-500 rounded-full" />
          <span className="font-mono font-medium truncate">{dllName}</span>
        </div>
        <Badge variant="secondary" className="text-[10px] h-4 shrink-0">{functions.length}</Badge>
      </button>
      {functions.length > 0 && (
        <div className="border-t border-border p-1.5">
          {[...functions].sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' })).map((f, i) => (
            <button
              key={i}
              onClick={() => {
                setCurrentQuery(`FIND FUNCTION ${f}`);
                runQuery(`FIND FUNCTION ${f}`);
              }}
              className="block w-full text-left p-0.5 px-2 text-[10px] font-mono text-muted-foreground hover:text-foreground transition-colors truncate"
              title={f}
            >
              {f}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
