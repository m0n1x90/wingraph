// Core data model for WinGraph

export interface WinBinary {
  id: string;           // unique id (usually the lowercase filename)
  name: string;         // filename e.g. "kernel32.dll"
  path?: string;        // full path on disk
  type: "exe" | "dll" | "sys" | "ocx" | "other";
  exports: string[];    // list of exported function names
  imports: ImportEntry[];
}

export interface ImportEntry {
  dll: string;          // the DLL name being imported from (lowercase)
  functions: string[];  // functions imported from that DLL
}

/** Graph data structures for visualization */
export interface GraphNode {
  id: string;
  name: string;
  type: "binary" | "function";
  binaryType?: "exe" | "dll" | "sys" | "ocx" | "other";
  val?: number;         // node size weight
  color?: string;
  exports?: number;
  imports?: number;
}

export interface GraphLink {
  source: string;
  target: string;
  type: "imports" | "exports";
  functions?: string[];
  label?: string;
}

export interface GraphData {
  nodes: GraphNode[];
  links: GraphLink[];
}

/** For the file upload / data format */
export interface WinGraphMetadata {
  generatedAt?: string;
  system?: string;
  windowsVersion?: string;
  scanPath?: string;
  totalBinaries?: number;
}

export interface WinGraphData {
  binaries: WinBinary[];
  metadata?: WinGraphMetadata;
}

/** Query result */
export interface QueryResult {
  query: string;
  graphData: GraphData;
  summary: string;
  count: number;
}

/** Pre-built queries like BloodHound */
export interface PrebuiltQuery {
  id: string;
  name: string;
  description: string;
  category: string;
  query: string;
}
