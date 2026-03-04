import { create } from "zustand";
import { WinBinary, WinGraphData, GraphData, QueryResult } from "./types";
import { executeQuery, PREBUILT_QUERIES } from "./query-engine";

// How many nodes to show initially / per expansion
const INITIAL_BATCH = 150;
const EXPAND_BATCH = 100;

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
      queryHistory: [query, ...queryHistory.filter(q => q !== query)].slice(0, 50),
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
}));

export { PREBUILT_QUERIES };
