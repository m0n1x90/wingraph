"use client";

import { useCallback, useRef, useState } from "react";
import { useWinGraphStore } from "@/lib/store";
import { parseWinGraphFile } from "@/lib/parser";
import { Button } from "@/components/ui/button";
import { Upload, FileJson, AlertCircle } from "lucide-react";

export default function FileUpload() {
  const { setBinaries, setIsLoading } = useWinGraphStore();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState(false);

  const processFile = useCallback(
    async (file: File) => {
      setError(null);
      setIsLoading(true);

      try {
        const content = await file.text();
        const data = parseWinGraphFile(content, file.name);
        setBinaries(data.binaries);
      } catch (err: unknown) {
        setError(err instanceof Error ? err.message : "Failed to parse file");
      } finally {
        setIsLoading(false);
      }
    },
    [setBinaries, setIsLoading]
  );

  const handleFileChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      if (file) processFile(file);
    },
    [processFile]
  );

  const handleDrop = useCallback(
    (e: React.DragEvent) => {
      e.preventDefault();
      setDragOver(false);
      const file = e.dataTransfer.files?.[0];
      if (file) processFile(file);
    },
    [processFile]
  );

  return (
    <div
      className={`border-2 border-dashed rounded-lg p-6 text-center transition-colors ${
        dragOver ? "border-blue-500 bg-blue-500/5" : "border-white/10 hover:border-white/20"
      }`}
      onDragOver={(e) => {
        e.preventDefault();
        setDragOver(true);
      }}
      onDragLeave={() => setDragOver(false)}
      onDrop={handleDrop}
    >
      <input
        ref={fileInputRef}
        type="file"
        accept=".json,.csv,.txt,.log"
        onChange={handleFileChange}
        className="hidden"
      />

      <Upload className="w-8 h-8 mx-auto mb-3 text-muted-foreground" />
      <p className="text-sm font-medium mb-1">Drop file here or click to browse</p>
      <p className="text-xs text-muted-foreground mb-3">
        Supports JSON, CSV, or dumpbin text output
      </p>

      <Button variant="outline" size="sm" onClick={() => fileInputRef.current?.click()}>
        <FileJson className="w-4 h-4 mr-2" />
        Select File
      </Button>

      {error && (
        <div className="mt-3 p-2 rounded bg-red-500/10 border border-red-500/20 text-red-400 text-xs flex items-start gap-2">
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{error}</span>
        </div>
      )}
    </div>
  );
}
