import { create } from "zustand";
import { WinBinary, WinGraphData, GraphData, GraphNode, GraphLink, QueryResult } from "./types";
import { executeQuery, PREBUILT_QUERIES, ensureIndex, lookupBinary, makeBinaryNode } from "./query-engine";

// How many nodes to show initially / per expansion
const INITIAL_BATCH = 50;
const EXPAND_BATCH = 50;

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

interface WinGraphStore {
  // Data
  binaries: WinBinary[];
  setBinaries: (binaries: WinBinary[]) => void;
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

  // Query
  queryHistory: string[];
  currentQuery: string;
  queryResult: QueryResult | null;
  runQuery: (query: string) => void;
  setCurrentQuery: (query: string) => void;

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

export const useWinGraphStore = create<WinGraphStore>((set, get) => ({
  binaries: [],
  dataLoaded: false,
  dataError: null,
  setBinaries: (binaries) => {
    set({ binaries, dataLoaded: true });
    const result = executeQuery("SHOW EXE IMPORTS", binaries);
    const full = result.graphData;
    const count = Math.min(INITIAL_BATCH, full.nodes.length);
    set({
      fullGraphData: full,
      visibleCount: count,
      graphData: sliceGraph(full, count),
      canExpand: count < full.nodes.length,
      queryResult: result,
      currentQuery: "SHOW EXE IMPORTS",
    });
  },

  loadData: async () => {
    const { dataLoaded } = get();
    if (dataLoaded) return;
    set({ isLoading: true, dataError: null });
    try {
      const res = await fetch("/wingraph-data.json");
      if (!res.ok) throw new Error(`Failed to load data: ${res.status}`);
      const data: WinGraphData = await res.json();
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

  queryHistory: [],
  currentQuery: "",
  queryResult: null,
  runQuery: (query: string) => {
    const { binaries, queryHistory } = get();
    if (!binaries.length) return;
    const result = executeQuery(query, binaries);
    const full = result.graphData;
    const count = Math.min(INITIAL_BATCH, full.nodes.length);
    set({
      fullGraphData: full,
      visibleCount: count,
      graphData: sliceGraph(full, count),
      canExpand: count < full.nodes.length,
      queryResult: result,
      currentQuery: query,
      queryHistory: [query, ...queryHistory.filter(q => q !== query)].slice(0, 5),
    });
  },
  setCurrentQuery: (currentQuery) => set({ currentQuery }),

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
