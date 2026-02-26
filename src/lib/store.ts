import { create } from "zustand";
import { WinBinary, WinGraphData, GraphData, QueryResult } from "./types";
import { executeQuery, PREBUILT_QUERIES } from "./query-engine";

interface WinGraphStore {
  // Data
  binaries: WinBinary[];
  setBinaries: (binaries: WinBinary[]) => void;
  dataLoaded: boolean;
  dataError: string | null;
  loadData: () => Promise<void>;

  // Graph
  graphData: GraphData;
  setGraphData: (data: GraphData) => void;

  // Query
  queryHistory: string[];
  currentQuery: string;
  queryResult: QueryResult | null;
  runQuery: (query: string) => void;
  setCurrentQuery: (query: string) => void;

  // Selection
  selectedNode: string | null;
  setSelectedNode: (id: string | null) => void;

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
    // Default to EXE imports — focused view showing executables and their DLL deps
    const result = executeQuery("SHOW EXE IMPORTS", binaries);
    set({ graphData: result.graphData, queryResult: result, currentQuery: "SHOW EXE IMPORTS" });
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
  setGraphData: (graphData) => set({ graphData }),

  queryHistory: [],
  currentQuery: "",
  queryResult: null,
  runQuery: (query: string) => {
    const { binaries, queryHistory } = get();
    if (!binaries.length) return;
    const result = executeQuery(query, binaries);
    set({
      graphData: result.graphData,
      queryResult: result,
      currentQuery: query,
      queryHistory: [query, ...queryHistory.filter(q => q !== query)].slice(0, 50),
    });
  },
  setCurrentQuery: (currentQuery) => set({ currentQuery }),

  selectedNode: null,
  setSelectedNode: (selectedNode) => set({ selectedNode }),

  isLoading: false,
  setIsLoading: (isLoading) => set({ isLoading }),
  sidebarOpen: true,
  setSidebarOpen: (sidebarOpen) => set({ sidebarOpen }),
}));

export { PREBUILT_QUERIES };
