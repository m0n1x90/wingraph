import { create } from "zustand";
import { WinBinary, WinGraphData, WinGraphMetadata, GraphData, GraphNode, GraphLink, QueryResult } from "./types";
import { executeQuery, PREBUILT_QUERIES, ensureIndex, lookupBinary, makeBinaryNode } from "./query-engine";

// How many nodes to show initially / per expansion
const INITIAL_BATCH = 50;
const EXPAND_BATCH = 50;
const FUNC_SEARCH_LIMIT = 50;

// ── Pre-built function index (built once, cached at module level) ─────────
type FuncIndexEntry = { exportedBy: string[]; importedBy: string[] };
let _funcIndex: Map<string, FuncIndexEntry> | null = null;
let _funcNames: string[] = [];           // all lowercase keys for fast iteration
let _funcIndexBinCount = 0;               // binaries.length when index was built

function buildFuncIndex(binaries: WinBinary[]) {
  const map = new Map<string, { exportedBy: Set<string>; importedBy: Set<string> }>();
  for (const bin of binaries) {
    for (const exp of bin.exports) {
      const key = exp.toLowerCase();
      let entry = map.get(key);
      if (!entry) { entry = { exportedBy: new Set(), importedBy: new Set() }; map.set(key, entry); }
      entry.exportedBy.add(bin.id);
    }
    for (const imp of bin.imports) {
      for (const fn of imp.functions) {
        const key = fn.toLowerCase();
        let entry = map.get(key);
        if (!entry) { entry = { exportedBy: new Set(), importedBy: new Set() }; map.set(key, entry); }
        entry.importedBy.add(bin.id);
      }
    }
  }
  // Freeze into arrays once
  _funcIndex = new Map();
  _funcNames = [];
  for (const [name, { exportedBy, importedBy }] of map) {
    _funcIndex.set(name, { exportedBy: [...exportedBy], importedBy: [...importedBy] });
    _funcNames.push(name);
  }
  _funcIndexBinCount = binaries.length;
}

function getFuncIndex(binaries: WinBinary[]): Map<string, FuncIndexEntry> {
  if (!_funcIndex || _funcIndexBinCount !== binaries.length) {
    buildFuncIndex(binaries);
  }
  return _funcIndex!;
}

/** Build a subset of graphData that only includes the first `count` nodes
 *  and only the links whose both endpoints are in that subset. */
function sliceGraph(full: GraphData, count: number): GraphData {
  if (count >= full.nodes.length) return full;
  const subset = full.nodes.slice(0, count);
  const ids = new Set(subset.map((n) => n.id));
  const links = full.links.filter(
    (l) => ids.has(l.source) && ids.has(l.target)
  );
  return { nodes: subset, links };
}

/** Reorder graph nodes via BFS from random high-value seeds.
 *  This ensures: (a) different queries show visually distinct subsets,
 *  (b) each invocation of the same query shows different random nodes,
 *  (c) the first N nodes form a connected subgraph suitable for display.
 *  The reordering is stored once — sliceGraph / expandGraph work deterministically on it. */
function reorderForDisplay(data: GraphData): GraphData {
  if (data.nodes.length <= INITIAL_BATCH) return data;

  const nodeMap = new Map(data.nodes.map(n => [n.id, n]));

  // Build adjacency for BFS
  const adj = new Map<string, string[]>();
  for (const l of data.links) {
    if (!adj.has(l.source)) adj.set(l.source, []);
    if (!adj.has(l.target)) adj.set(l.target, []);
    adj.get(l.source)!.push(l.target);
    adj.get(l.target)!.push(l.source);
  }

  // Score nodes by connectivity + val to identify important hubs
  const scored = [...data.nodes].sort((a, b) => {
    const aScore = (a.val ?? 1) + (adj.get(a.id)?.length ?? 0);
    const bScore = (b.val ?? 1) + (adj.get(b.id)?.length ?? 0);
    return bScore - aScore;
  });

  // Pick random seeds from the top 30% by importance
  const seedPoolSize = Math.max(5, Math.floor(scored.length * 0.3));
  const seedPool = scored.slice(0, seedPoolSize);
  for (let i = seedPool.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [seedPool[i], seedPool[j]] = [seedPool[j], seedPool[i]];
  }

  const ordered: GraphNode[] = [];
  const visited = new Set<string>();

  // BFS expansion from each seed — produces connected clusters
  for (const seed of seedPool) {
    if (visited.has(seed.id)) continue;
    visited.add(seed.id);
    ordered.push(seed);
    const queue = [seed.id];

    while (queue.length > 0) {
      const cur = queue.shift()!;
      const nbrs = adj.get(cur);
      if (!nbrs) continue;
      // Shuffle neighbors so each invocation yields different traversal
      const shuffled = [...nbrs];
      for (let i = shuffled.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
      }
      for (const nid of shuffled) {
        if (visited.has(nid)) continue;
        const node = nodeMap.get(nid);
        if (!node) continue;
        visited.add(nid);
        ordered.push(node);
        queue.push(nid);
      }
    }
  }

  // Append any remaining unvisited nodes (orphans / low-connectivity)
  for (const n of scored) {
    if (!visited.has(n.id)) {
      visited.add(n.id);
      ordered.push(n);
    }
  }

  return { nodes: ordered, links: data.links };
}

export type FileTypeFilter = "all" | "exe" | "dll" | "sys" | "ocx";

/** A function search result */
export interface FunctionSearchResult {
  name: string;
  exportedBy: string[];  // binary ids that export it
  importedBy: string[];  // binary ids that import it
}

interface WinGraphStore {
  // Data
  binaries: WinBinary[];
  setBinaries: (binaries: WinBinary[]) => void;
  metadata: WinGraphMetadata | null;
  dataLoaded: boolean;
  dataError: string | null;
  loadData: () => Promise<void>;

  // Graph — visible subset + full result
  graphData: GraphData;
  setGraphData: (data: GraphData) => void;
  fullGraphData: GraphData;
  visibleCount: number;
  canExpand: boolean;
  expandGraph: () => void;
  showAll: () => void;

  // Search & filter (replaces old query system)
  searchTerm: string;
  setSearchTerm: (term: string) => void;
  typeFilter: FileTypeFilter;
  setTypeFilter: (filter: FileTypeFilter) => void;
  /** Filtered binary list matching current searchTerm + typeFilter */
  filteredBinaries: WinBinary[];
  /** Apply current search/filter and update the graph */
  applySearch: () => void;
  /** Show a specific binary's dependency graph */
  showBinary: (binaryId: string) => void;
  /** Run one of the prebuilt analysis queries */
  runAnalysis: (queryId: string) => void;
  queryResult: QueryResult | null;

  // Function search
  functionSearchTerm: string;
  functionResults: FunctionSearchResult[];
  searchFunctions: (term: string) => void;

  // Pinned nodes (max 3)
  pinnedNodes: string[];
  pinNode: (nodeId: string) => void;
  unpinNode: (nodeId: string) => void;
  clearPinnedNodes: () => void;
  /** Builds a combined graph from all pinned nodes */
  buildPinnedGraph: () => void;

  // Legacy query support (used internally)
  runQuery: (query: string) => void;

  // Selection
  selectedNode: string | null;
  setSelectedNode: (id: string | null) => void;
  detailPanelOpen: boolean;
  setDetailPanelOpen: (v: boolean) => void;
  toggleDetailPanel: () => void;

  // UI state
  isLoading: boolean;
  setIsLoading: (v: boolean) => void;
  sidebarOpen: boolean;
  setSidebarOpen: (v: boolean) => void;

  // Node expansion (right-click)
  expandNodeImports: (nodeId: string) => void;
  expandNodeExports: (nodeId: string) => void;
}

/** Helper: filter binaries by type + search term */
function filterBinaries(binaries: WinBinary[], term: string, typeFilter: FileTypeFilter): WinBinary[] {
  let result = binaries;
  if (typeFilter !== "all") {
    result = result.filter(b => b.type === typeFilter);
  }
  if (term.trim()) {
    const t = term.toLowerCase();
    result = result.filter(b =>
      b.name.toLowerCase().includes(t) ||
      b.id.includes(t)
    );
  }
  return result;
}

/** Helper: take a query result, reorder for display, slice initial batch, and return the state update */
function applyQueryResult(result: QueryResult, overrideSummary?: string) {
  const full = reorderForDisplay(result.graphData);
  const count = Math.min(INITIAL_BATCH, full.nodes.length);
  return {
    fullGraphData: full,
    visibleCount: count,
    graphData: sliceGraph(full, count),
    canExpand: count < full.nodes.length,
    queryResult: overrideSummary ? { ...result, summary: overrideSummary } : result,
  };
}

export const useWinGraphStore = create<WinGraphStore>((set, get) => ({
  binaries: [],
  dataLoaded: false,
  dataError: null,
  metadata: null,
  setBinaries: (binaries) => {
    set({ binaries, dataLoaded: true, filteredBinaries: binaries });
    // Default view: show all binaries overview
    const result = executeQuery("SHOW ALL BINARIES", binaries);
    set(applyQueryResult(result));
  },

  loadData: async () => {
    const { dataLoaded } = get();
    if (dataLoaded) return;
    set({ isLoading: true, dataError: null });
    try {
      const res = await fetch("/wingraph-data.json");
      if (!res.ok) throw new Error(`Failed to load data: ${res.status}`);
      const data: WinGraphData = await res.json();
      set({ metadata: data.metadata ?? null });
      get().setBinaries(data.binaries);
    } catch (err: unknown) {
      set({ dataError: err instanceof Error ? err.message : "Failed to load data", dataLoaded: false });
    } finally {
      set({ isLoading: false });
    }
  },

  graphData: { nodes: [], links: [] },
  fullGraphData: { nodes: [], links: [] },
  visibleCount: 0,
  canExpand: false,
  setGraphData: (graphData) => set({ graphData }),
  expandGraph: () => {
    const { fullGraphData, visibleCount } = get();
    const next = Math.min(visibleCount + EXPAND_BATCH, fullGraphData.nodes.length);
    set({
      visibleCount: next,
      graphData: sliceGraph(fullGraphData, next),
      canExpand: next < fullGraphData.nodes.length,
    });
  },
  showAll: () => {
    const { fullGraphData } = get();
    set({
      visibleCount: fullGraphData.nodes.length,
      graphData: fullGraphData,
      canExpand: false,
    });
  },

  // ── Search & filter ───────────────────────────────────────────────────────
  searchTerm: "",
  typeFilter: "all",
  filteredBinaries: [],
  queryResult: null,

  setSearchTerm: (term: string) => {
    const { binaries, typeFilter } = get();
    const filtered = filterBinaries(binaries, term, typeFilter);
    set({ searchTerm: term, filteredBinaries: filtered });
  },

  setTypeFilter: (filter: FileTypeFilter) => {
    const { binaries, searchTerm } = get();
    const filtered = filterBinaries(binaries, searchTerm, filter);
    set({ typeFilter: filter, filteredBinaries: filtered });

    // Auto-apply: show all binaries of this type in the graph
    if (!searchTerm.trim()) {
      ensureIndex(binaries);
      if (filter === "all") {
        const result = executeQuery("SHOW ALL BINARIES", binaries);
        set(applyQueryResult(result));
      } else {
        const result = executeQuery("SHOW ALL BINARIES", filtered);
        set(applyQueryResult(result, `${filtered.length} ${filter.toUpperCase()} binaries`));
      }
    }
  },

  applySearch: () => {
    const { binaries, searchTerm, typeFilter } = get();
    if (!binaries.length) return;
    const filtered = filterBinaries(binaries, searchTerm, typeFilter);
    if (filtered.length === 0) {
      set({
        fullGraphData: { nodes: [], links: [] },
        visibleCount: 0,
        graphData: { nodes: [], links: [] },
        canExpand: false,
        queryResult: { query: searchTerm, graphData: { nodes: [], links: [] }, summary: `No results for "${searchTerm}"`, count: 0 },
      });
      return;
    }
    if (filtered.length === 1) {
      // Single match — show detailed binary view
      get().showBinary(filtered[0].id);
      return;
    }
    // Multiple matches — show all of them + their import relationships
    ensureIndex(binaries);
    const result = executeQuery("SHOW ALL BINARIES", filtered);
    set(applyQueryResult(result, `${filtered.length} binaries matching "${searchTerm}"`));
  },

  showBinary: (binaryId: string) => {
    const { binaries } = get();
    if (!binaries.length) return;
    const result = executeQuery(`SHOW BINARY ${binaryId}`, binaries);
    set(applyQueryResult(result));
  },

  runAnalysis: (queryId: string) => {
    const { binaries } = get();
    if (!binaries.length) return;
    const pq = PREBUILT_QUERIES.find(q => q.id === queryId);
    if (!pq) return;
    const result = executeQuery(pq.query, binaries);
    set(applyQueryResult(result));
  },

  runQuery: (query: string) => {
    const { binaries } = get();
    if (!binaries.length) return;
    const result = executeQuery(query, binaries);
    set(applyQueryResult(result));
  },

  // ── Function search (uses pre-built index) ─────────────────────────────
  functionSearchTerm: "",
  functionResults: [],
  searchFunctions: (term: string) => {
    set({ functionSearchTerm: term });
    if (!term.trim()) {
      set({ functionResults: [] });
      return;
    }
    const { binaries } = get();
    if (!binaries.length) return;

    const index = getFuncIndex(binaries);
    const t = term.toLowerCase();

    // Collect matches with early termination — gather candidates then sort
    const candidates: FunctionSearchResult[] = [];
    for (const name of _funcNames) {
      if (!name.includes(t)) continue;
      const entry = index.get(name)!;
      candidates.push({ name, exportedBy: entry.exportedBy, importedBy: entry.importedBy });
      // Gather up to 200 candidates so we can sort the best 50
      if (candidates.length >= 200) break;
    }
    candidates.sort(
      (a, b) => (b.exportedBy.length + b.importedBy.length) - (a.exportedBy.length + a.importedBy.length)
    );
    set({ functionResults: candidates.slice(0, FUNC_SEARCH_LIMIT) });
  },

  // ── Pinned nodes (max 3) ────────────────────────────────────────────────
  pinnedNodes: [],
  pinNode: (nodeId: string) => {
    const { pinnedNodes } = get();
    if (pinnedNodes.includes(nodeId) || pinnedNodes.length >= 3) return;
    const updated = [...pinnedNodes, nodeId];
    set({ pinnedNodes: updated });
    // Auto-build graph when pinning
    get().buildPinnedGraph();
  },
  unpinNode: (nodeId: string) => {
    const { pinnedNodes } = get();
    const updated = pinnedNodes.filter(id => id !== nodeId);
    set({ pinnedNodes: updated });
    if (updated.length > 0) {
      get().buildPinnedGraph();
    }
  },
  clearPinnedNodes: () => {
    set({ pinnedNodes: [] });
  },
  buildPinnedGraph: () => {
    const { binaries, pinnedNodes } = get();
    if (!binaries.length || !pinnedNodes.length) return;
    ensureIndex(binaries);

    const nodeSet = new Set<string>();
    const nodes: GraphNode[] = [];
    const linkSet = new Set<string>();
    const links: GraphLink[] = [];

    const addNode = (n: GraphNode) => {
      if (nodeSet.has(n.id)) return;
      nodeSet.add(n.id);
      nodes.push(n);
    };
    const addLink = (l: GraphLink) => {
      const key = `${l.source}\0${l.target}\0${l.type}`;
      if (linkSet.has(key)) return;
      linkSet.add(key);
      links.push(l);
    };

    for (const pinnedId of pinnedNodes) {
      // Could be a binary ID or a function ID (func:xxx)
      if (pinnedId.startsWith("func:")) {
        // Function node
        const funcName = pinnedId.replace("func:", "");
        addNode({ id: pinnedId, name: funcName, type: "function", val: 10, color: "#f59e0b" });
        // Find exporters and importers
        for (const bin of binaries) {
          if (bin.exports.some(e => e.toLowerCase() === funcName)) {
            addNode(makeBinaryNode(bin));
            addLink({ source: bin.id, target: pinnedId, type: "exports", label: "exports" });
          }
          for (const imp of bin.imports) {
            if (imp.functions.some(f => f.toLowerCase() === funcName)) {
              addNode(makeBinaryNode(bin));
              const dllId = imp.dll.toLowerCase();
              const dllBin = lookupBinary(dllId);
              addNode(dllBin ? makeBinaryNode(dllBin) : { id: dllId, name: imp.dll, type: "binary", binaryType: "dll", val: 3 });
              addLink({ source: pinnedId, target: bin.id, type: "imports", label: "calls" });
              addLink({ source: dllId, target: pinnedId, type: "exports", label: "from" });
              break;
            }
          }
        }
      } else {
        // Binary node
        const bin = lookupBinary(pinnedId);
        if (!bin) continue;
        addNode(makeBinaryNode(bin));
        for (const imp of bin.imports) {
          const dllId = imp.dll.toLowerCase();
          const dllBin = lookupBinary(dllId);
          addNode(dllBin ? makeBinaryNode(dllBin) : { id: dllId, name: imp.dll, type: "binary", binaryType: "dll", val: 3 });
          addLink({ source: dllId, target: bin.id, type: "imports", functions: imp.functions, label: `${imp.functions.length} funcs` });
        }
      }
    }

    // Also add cross-links between pinned nodes' dependencies
    for (const l of links) { /* already added */ }
    // Additional: link any node that appears in multiple pinned subgraphs
    for (const bin of binaries) {
      if (!nodeSet.has(bin.id)) continue;
      for (const imp of bin.imports) {
        const dllId = imp.dll.toLowerCase();
        if (nodeSet.has(dllId)) {
          addLink({ source: dllId, target: bin.id, type: "imports", functions: imp.functions, label: `${imp.functions.length} funcs` });
        }
      }
    }

    const graphData = { nodes, links };
    const summary = pinnedNodes.length === 1
      ? `Pinned: ${pinnedNodes[0]}`
      : `${pinnedNodes.length} pinned nodes, ${nodes.length} total nodes`;
    const result: QueryResult = { query: "PINNED", graphData, summary, count: nodes.length };
    set(applyQueryResult(result));
  },

  selectedNode: null,
  setSelectedNode: (selectedNode) => set({ selectedNode, ...(selectedNode ? { detailPanelOpen: true } : {}) }),
  detailPanelOpen: true,
  setDetailPanelOpen: (detailPanelOpen) => set({ detailPanelOpen }),
  toggleDetailPanel: () => set((s) => ({ detailPanelOpen: !s.detailPanelOpen })),

  isLoading: false,
  setIsLoading: (isLoading) => set({ isLoading }),
  sidebarOpen: true,
  setSidebarOpen: (sidebarOpen) => set({ sidebarOpen }),

  expandNodeImports: (nodeId: string) => {
    const { binaries, graphData } = get();
    if (!binaries.length) return;
    ensureIndex(binaries);
    const bin = lookupBinary(nodeId);
    if (!bin) return;

    const existingNodeIds = new Set(graphData.nodes.map(n => n.id));
    const existingLinkKeys = new Set(
      graphData.links.map(l => `${l.source}\0${l.target}\0${l.type}`)
    );
    const newNodes: GraphNode[] = [];
    const newLinks: GraphLink[] = [];

    // Collect all imported functions, then batch-add up to EXPAND_BATCH new ones
    let added = 0;
    for (const imp of bin.imports) {
      if (added >= EXPAND_BATCH) break;
      const dllId = imp.dll.toLowerCase();
      for (const funcName of imp.functions) {
        if (added >= EXPAND_BATCH) break;
        const funcId = `func:${funcName.toLowerCase()}`;
        if (!existingNodeIds.has(funcId)) {
          newNodes.push({ id: funcId, name: funcName, type: "function", val: 5, color: "#f59e0b" });
          existingNodeIds.add(funcId);
          added++;
        }
        const key = `${nodeId}\0${funcId}\0imports`;
        if (!existingLinkKeys.has(key)) {
          newLinks.push({ source: nodeId, target: funcId, type: "imports", label: dllId });
          existingLinkKeys.add(key);
        }
      }
    }

    if (newNodes.length === 0 && newLinks.length === 0) return;

    const merged: GraphData = {
      nodes: [...graphData.nodes, ...newNodes],
      links: [...graphData.links, ...newLinks],
    };
    set({ graphData: merged });
  },

  expandNodeExports: (nodeId: string) => {
    const { binaries, graphData } = get();
    if (!binaries.length) return;
    ensureIndex(binaries);
    const bin = lookupBinary(nodeId);
    if (!bin || bin.exports.length === 0) return;

    const existingNodeIds = new Set(graphData.nodes.map(n => n.id));
    const existingLinkKeys = new Set(
      graphData.links.map(l => `${l.source}\0${l.target}\0${l.type}`)
    );
    const newNodes: GraphNode[] = [];
    const newLinks: GraphLink[] = [];

    // Batch-add up to EXPAND_BATCH new function nodes per click
    let added = 0;
    for (const funcName of bin.exports) {
      if (added >= EXPAND_BATCH) break;
      const funcId = `func:${funcName.toLowerCase()}`;
      if (!existingNodeIds.has(funcId)) {
        newNodes.push({ id: funcId, name: funcName, type: "function", val: 5, color: "#f59e0b" });
        existingNodeIds.add(funcId);
        added++;
      }
      const key = `${nodeId}\0${funcId}\0exports`;
      if (!existingLinkKeys.has(key)) {
        newLinks.push({ source: nodeId, target: funcId, type: "exports", label: "exports" });
        existingLinkKeys.add(key);
      }
    }

    if (newNodes.length === 0 && newLinks.length === 0) return;

    const merged: GraphData = {
      nodes: [...graphData.nodes, ...newNodes],
      links: [...graphData.links, ...newLinks],
    };
    set({ graphData: merged });
  },
}));

export { PREBUILT_QUERIES };
