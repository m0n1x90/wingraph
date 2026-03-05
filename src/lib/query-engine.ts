import { WinBinary, WinGraphData, GraphData, GraphNode, GraphLink, QueryResult, PrebuiltQuery } from "./types";

// ─── Pre-built queries (like BloodHound) ─────────────────────────────────────

export const PREBUILT_QUERIES: PrebuiltQuery[] = [
  {
    id: "all-binaries",
    name: "All Binaries",
    description: "Show all binaries and their import relationships",
    category: "Overview",
    query: "SHOW ALL BINARIES",
  },
  {
    id: "most-imported",
    name: "Most Imported DLLs",
    description: "Find the DLLs that are imported by the most binaries",
    category: "Overview",
    query: "SHOW MOST IMPORTED",
  },
  {
    id: "most-exports",
    name: "Most Exports",
    description: "Find binaries with the most exported functions",
    category: "Overview",
    query: "SHOW MOST EXPORTS",
  },
  {
    id: "exe-imports",
    name: "EXE Import Chains",
    description: "Show all EXEs and the DLLs they depend on",
    category: "Dependencies",
    query: "SHOW EXE IMPORTS",
  },
  {
    id: "shared-imports",
    name: "Shared Dependencies",
    description: "Find DLLs imported by multiple binaries",
    category: "Dependencies",
    query: "SHOW SHARED IMPORTS",
  },
  {
    id: "isolated",
    name: "Isolated Binaries",
    description: "Find binaries that no other binary imports",
    category: "Analysis",
    query: "SHOW ISOLATED",
  },
  {
    id: "circular",
    name: "Circular Dependencies",
    description: "Detect any circular import chains",
    category: "Analysis",
    query: "SHOW CIRCULAR",
  },
  {
    id: "function-search",
    name: "Search Function",
    description: "Search for a specific function across all binaries",
    category: "Search",
    query: "FIND FUNCTION ",
  },
  {
    id: "binary-deps",
    name: "Binary Dependencies",
    description: "Show all imports/exports for a specific binary",
    category: "Search",
    query: "SHOW BINARY ",
  },
  {
    id: "importers-of",
    name: "Who Imports DLL?",
    description: "Find all binaries that import a specific DLL",
    category: "Search",
    query: "SHOW IMPORTERS OF ",
  },
  {
    id: "exporters-of",
    name: "Who Exports Function?",
    description: "Find all binaries that export a specific function",
    category: "Search",
    query: "FIND EXPORTERS OF ",
  },
  {
    id: "dll-chain",
    name: "DLL Dependency Chain",
    description: "Show the full dependency chain for a DLL (recursive)",
    category: "Analysis",
    query: "SHOW CHAIN ",
  },
];

// ─── Query Engine ─────────────────────────────────────────────────────────────

export function executeQuery(query: string, binaries: WinBinary[]): QueryResult {
  const raw = query.trim();
  const q = raw.toUpperCase();

  // ── Exact keyword queries ──
  if (q === "SHOW ALL BINARIES") return queryAllBinaries(binaries);
  if (q === "SHOW MOST IMPORTED") return queryMostImported(binaries);
  if (q === "SHOW MOST EXPORTS") return queryMostExports(binaries);
  if (q === "SHOW EXE IMPORTS") return queryExeImports(binaries);
  if (q === "SHOW SHARED IMPORTS") return querySharedImports(binaries);
  if (q === "SHOW ISOLATED") return queryIsolated(binaries);
  if (q === "SHOW CIRCULAR") return queryCircular(binaries);

  // ── Parameterised queries (flexible prefix matching) ──
  // Use q (uppercased) for prefix matching, but extract the argument from raw to preserve original casing
  // FIND FUNCTION <name>
  const funcMatch = q.match(/^FIND\s+FUNCTION\s+(.+)/);
  if (funcMatch) return queryFindFunction(raw.slice(raw.length - funcMatch[1].length).trim(), binaries);

  // SHOW BINARY <name>
  const binMatch = q.match(/^SHOW\s+BINARY\s+(.+)/);
  if (binMatch) return queryBinaryDeps(raw.slice(raw.length - binMatch[1].length).trim(), binaries);

  // SHOW IMPORTERS [OF] <name>  — "OF" is optional
  const impMatch = q.match(/^SHOW\s+IMPORTERS\s+(?:OF\s+)?(.+)/);
  if (impMatch) return queryImportersOf(raw.slice(raw.length - impMatch[1].length).trim(), binaries);

  // FIND EXPORTERS [OF] <name>  — "OF" is optional
  const expMatch = q.match(/^FIND\s+EXPORTERS?\s+(?:OF\s+)?(.+)/);
  if (expMatch) return queryExportersOf(raw.slice(raw.length - expMatch[1].length).trim(), binaries);

  // SHOW CHAIN <name>
  const chainMatch = q.match(/^SHOW\s+CHAIN\s+(.+)/);
  if (chainMatch) return queryChain(raw.slice(raw.length - chainMatch[1].length).trim(), binaries);

  // ── Incomplete parameterised queries (no argument provided) ──
  if (/^FIND\s+(FUNCTION|EXPORTERS?)\s*$/.test(q))
    return emptyResult(raw, "Type a function name after the command, e.g. FIND EXPORTERS OF CreateFileW");
  if (/^SHOW\s+(BINARY|IMPORTERS|CHAIN)\s*(OF)?\s*$/.test(q))
    return emptyResult(raw, "Type a name after the command, e.g. SHOW IMPORTERS OF kernel32.dll");

  // ── Fallback: treat as a free-text search ──
  return querySearch(raw, binaries);
}

function emptyResult(query: string, hint: string): QueryResult {
  return { query, graphData: { nodes: [], links: [] }, summary: hint, count: 0 };
}

// ─── Indexes (built once per dataset, shared across queries) ──────────────────

let _indexedBinaries: WinBinary[] | null = null;
let _binaryMap: Map<string, WinBinary>;              // id → binary
let _dllImportersMap: Map<string, { bin: WinBinary; imp: { dll: string; functions: string[] } }[]>;

export function ensureIndex(binaries: WinBinary[]) {
  if (_indexedBinaries === binaries) return;
  _indexedBinaries = binaries;
  _binaryMap = new Map(binaries.map(b => [b.id, b]));
  _dllImportersMap = new Map();
  for (const bin of binaries) {
    for (const imp of bin.imports) {
      const dllId = imp.dll.toLowerCase();
      let list = _dllImportersMap.get(dllId);
      if (!list) { list = []; _dllImportersMap.set(dllId, list); }
      list.push({ bin, imp });
    }
  }
}

export function lookupBinary(id: string): WinBinary | undefined {
  return _binaryMap.get(id);
}

// ─── Individual query implementations ─────────────────────────────────────────

// Helper: add a binary node only once
function addBinaryNode(nodeSet: Set<string>, nodes: GraphNode[], bin: WinBinary) {
  if (nodeSet.has(bin.id)) return;
  nodeSet.add(bin.id);
  nodes.push(makeBinaryNode(bin));
}

function addDllNode(nodeSet: Set<string>, nodes: GraphNode[], dllId: string, dllName: string, binaries?: WinBinary[]) {
  if (nodeSet.has(dllId)) return;
  nodeSet.add(dllId);
  const target = lookupBinary(dllId);
  nodes.push(target ? makeBinaryNode(target) : { id: dllId, name: dllName, type: "binary", binaryType: "dll", val: 3 });
}

// Deduplicate links with a Set key
function linkKey(src: string, tgt: string, type: string) { return `${src}\0${tgt}\0${type}`; }

function queryAllBinaries(binaries: WinBinary[]): QueryResult {
  ensureIndex(binaries);
  const nodes: GraphNode[] = [];
  const links: GraphLink[] = [];
  const nodeSet = new Set<string>();
  const linkSet = new Set<string>();

  for (const bin of binaries) {
    addBinaryNode(nodeSet, nodes, bin);
    for (const imp of bin.imports) {
      const dllId = imp.dll.toLowerCase();
      addDllNode(nodeSet, nodes, dllId, imp.dll);
      const key = linkKey(dllId, bin.id, "imports");
      if (!linkSet.has(key)) {
        linkSet.add(key);
        links.push({ source: dllId, target: bin.id, type: "imports", functions: imp.functions, label: `${imp.functions.length} funcs` });
      }
    }
  }

  return { query: "SHOW ALL BINARIES", graphData: { nodes, links }, summary: `${binaries.length} binaries, ${links.length} edges`, count: binaries.length };
}

function queryMostImported(binaries: WinBinary[]): QueryResult {
  ensureIndex(binaries);
  const sorted = [..._dllImportersMap.entries()]
    .map(([dllId, importers]) => ({ dllId, count: importers.length, importers }))
    .sort((a, b) => b.count - a.count);

  const nodes: GraphNode[] = [];
  const links: GraphLink[] = [];
  const nodeSet = new Set<string>();
  const linkSet = new Set<string>();

  for (const { dllId, count, importers } of sorted) {
    addDllNode(nodeSet, nodes, dllId, dllId);
    // Boost val for hub DLLs
    const dllNode = nodes.find(n => n.id === dllId);
    if (dllNode) dllNode.val = count * 3;

    for (const { bin, imp } of importers) {
      addBinaryNode(nodeSet, nodes, bin);
      const key = linkKey(dllId, bin.id, "imports");
      if (!linkSet.has(key)) {
        linkSet.add(key);
        links.push({ source: dllId, target: bin.id, type: "imports", functions: imp.functions, label: `${imp.functions.length} funcs` });
      }
    }
  }

  return { query: "SHOW MOST IMPORTED", graphData: { nodes, links }, summary: `${sorted.length} imported DLLs. #1: ${sorted[0]?.dllId || "N/A"} (${sorted[0]?.count || 0} importers)`, count: sorted.length };
}

function queryMostExports(binaries: WinBinary[]): QueryResult {
  ensureIndex(binaries);
  const sorted = [...binaries].filter(b => b.exports.length > 0).sort((a, b) => b.exports.length - a.exports.length);
  const nodes: GraphNode[] = [];
  const links: GraphLink[] = [];
  const nodeSet = new Set<string>();
  const linkSet = new Set<string>();

  // Add all exporting binaries as nodes
  for (const b of sorted) {
    nodeSet.add(b.id);
    nodes.push({ ...makeBinaryNode(b), val: b.exports.length / 10 + 3 });
  }

  // Add import links between these binaries
  for (const b of sorted) {
    for (const imp of b.imports) {
      const dllId = imp.dll.toLowerCase();
      if (nodeSet.has(dllId)) {
        const key = linkKey(dllId, b.id, "imports");
        if (!linkSet.has(key)) {
          linkSet.add(key);
          links.push({ source: dllId, target: b.id, type: "imports", functions: imp.functions, label: `${imp.functions.length} funcs` });
        }
      }
    }
  }

  return { query: "SHOW MOST EXPORTS", graphData: { nodes, links }, summary: `Top ${sorted.length} binaries by export count. Leader: ${sorted[0]?.name || "N/A"} (${sorted[0]?.exports.length || 0} exports)`, count: sorted.length };
}

function queryExeImports(binaries: WinBinary[]): QueryResult {
  ensureIndex(binaries);
  const exes = binaries.filter(b => b.type === "exe");
  const nodes: GraphNode[] = [];
  const links: GraphLink[] = [];
  const nodeSet = new Set<string>();
  const linkSet = new Set<string>();

  for (const exe of exes) {
    addBinaryNode(nodeSet, nodes, exe);
    for (const imp of exe.imports) {
      const dllId = imp.dll.toLowerCase();
      addDllNode(nodeSet, nodes, dllId, imp.dll);
      const key = linkKey(dllId, exe.id, "imports");
      if (!linkSet.has(key)) {
        linkSet.add(key);
        links.push({ source: dllId, target: exe.id, type: "imports", functions: imp.functions, label: `${imp.functions.length} funcs` });
      }
    }
  }

  return { query: "SHOW EXE IMPORTS", graphData: { nodes, links }, summary: `${exes.length} executables, ${links.length} edges`, count: exes.length };
}

function querySharedImports(binaries: WinBinary[]): QueryResult {
  ensureIndex(binaries);
  const shared = [..._dllImportersMap.entries()]
    .filter(([, importers]) => importers.length > 1)
    .sort((a, b) => b[1].length - a[1].length);

  const nodes: GraphNode[] = [];
  const links: GraphLink[] = [];
  const nodeSet = new Set<string>();
  const linkSet = new Set<string>();

  for (const [dllId, importers] of shared) {
    addDllNode(nodeSet, nodes, dllId, dllId);
    const dllNode = nodes.find(n => n.id === dllId);
    if (dllNode) dllNode.val = importers.length * 3;
    for (const { bin, imp } of importers) {
      addBinaryNode(nodeSet, nodes, bin);
      const key = linkKey(dllId, bin.id, "imports");
      if (!linkSet.has(key)) {
        linkSet.add(key);
        links.push({ source: dllId, target: bin.id, type: "imports", functions: imp.functions, label: `${imp.functions.length} funcs` });
      }
    }
  }

  return { query: "SHOW SHARED IMPORTS", graphData: { nodes, links }, summary: `${shared.length} shared DLLs with all importers`, count: shared.length };
}

function queryIsolated(binaries: WinBinary[]): QueryResult {
  ensureIndex(binaries);
  const binIds = new Set(binaries.map(b => b.id));

  // Set of DLL ids that are imported by at least one other binary
  const importedByOthers = new Set<string>();
  for (const bin of binaries) {
    for (const imp of bin.imports) {
      importedByOthers.add(imp.dll.toLowerCase());
    }
  }

  // Truly isolated = not imported by anyone AND doesn't import any binary in the dataset
  const isolated = binaries.filter(b => {
    if (b.type === "exe") return false;
    const isImported = importedByOthers.has(b.id);
    const importsKnown = b.imports.some(imp => binIds.has(imp.dll.toLowerCase()));
    return !isImported && !importsKnown;
  });
  const nodes: GraphNode[] = isolated.map(b => makeBinaryNode(b));
  return { query: "SHOW ISOLATED", graphData: { nodes, links: [] }, summary: `${isolated.length} truly isolated binaries (no graph connections)`, count: isolated.length };
}

function queryCircular(binaries: WinBinary[]): QueryResult {
  ensureIndex(binaries);
  const nodes: GraphNode[] = [];
  const links: GraphLink[] = [];
  const nodeSet = new Set<string>();

  // Build adjacency list
  const adj = new Map<string, string[]>();
  for (const bin of binaries) {
    adj.set(bin.id, bin.imports.map(i => i.dll.toLowerCase()));
  }

  // DFS to find cycles
  const visited = new Set<string>();
  const inStack = new Set<string>();
  const cycles: string[][] = [];

  function dfs(node: string, path: string[]) {
    if (inStack.has(node)) {
      const cycleStart = path.indexOf(node);
      if (cycleStart !== -1) cycles.push(path.slice(cycleStart));
      return;
    }
    if (visited.has(node)) return;
    visited.add(node);
    inStack.add(node);
    for (const neighbor of adj.get(node) || []) {
      dfs(neighbor, [...path, node]);
    }
    inStack.delete(node);
  }

  for (const bin of binaries) {
    dfs(bin.id, []);
  }

  for (const cycle of cycles) {
    for (let i = 0; i < cycle.length; i++) {
      const id = cycle[i];
      if (!nodeSet.has(id)) {
        nodeSet.add(id);
        const bin = binaries.find(b => b.id === id);
        nodes.push(bin ? makeBinaryNode(bin) : { id, name: id, type: "binary", binaryType: "dll", val: 5 });
      }
      const next = cycle[(i + 1) % cycle.length];
      links.push({ source: next, target: id, type: "imports" });
    }
  }

  return { query: "SHOW CIRCULAR", graphData: { nodes, links }, summary: cycles.length > 0 ? `Found ${cycles.length} circular dependency chain(s)` : "No circular dependencies detected", count: cycles.length };
}

function queryFindFunction(funcName: string, binaries: WinBinary[]): QueryResult {
  ensureIndex(binaries);
  const term = funcName.toLowerCase();
  const nodes: GraphNode[] = [];
  const links: GraphLink[] = [];
  const nodeSet = new Set<string>();

  const funcNodeId = `func:${term}`;
  nodes.push({ id: funcNodeId, name: funcName, type: "function", val: 10, color: "#f59e0b" });
  nodeSet.add(funcNodeId);

  const linkSet = new Set<string>();

  let exporterCount = 0;
  for (const bin of binaries) {
    if (bin.exports.some(e => e.toLowerCase() === term)) {
      exporterCount++;
      addBinaryNode(nodeSet, nodes, bin);
      const key = linkKey(bin.id, funcNodeId, "exports");
      if (!linkSet.has(key)) {
        linkSet.add(key);
        links.push({ source: bin.id, target: funcNodeId, type: "exports", label: "exports" });
      }
    }
  }

  let importerCount = 0;
  for (const bin of binaries) {
    for (const imp of bin.imports) {
      if (imp.functions.some(f => f.toLowerCase() === term)) {
        importerCount++;
        addBinaryNode(nodeSet, nodes, bin);
        const dllId = imp.dll.toLowerCase();
        addDllNode(nodeSet, nodes, dllId, imp.dll);
        const k1 = linkKey(funcNodeId, bin.id, "imports");
        if (!linkSet.has(k1)) {
          linkSet.add(k1);
          links.push({ source: funcNodeId, target: bin.id, type: "imports", label: "calls" });
        }
        const k2 = linkKey(dllId, funcNodeId, "exports");
        if (!linkSet.has(k2)) {
          linkSet.add(k2);
          links.push({ source: dllId, target: funcNodeId, type: "exports", label: "from" });
        }
        break;
      }
    }
  }

  const totalRefs = exporterCount + importerCount;
  if (totalRefs === 0) {
    return { query: `FIND FUNCTION ${funcName}`, graphData: { nodes: [], links: [] }, summary: `Function "${funcName}" not found`, count: 0 };
  }
  return {
    query: `FIND FUNCTION ${funcName}`,
    graphData: { nodes, links },
    summary: `"${funcName}": ${exporterCount} exporters, ${importerCount} importers`,
    count: totalRefs,
  };
}

function queryBinaryDeps(name: string, binaries: WinBinary[]): QueryResult {
  ensureIndex(binaries);
  const term = name.toLowerCase();
  const bin = binaries.find(b => b.id === term || b.name.toLowerCase() === term || b.name.toLowerCase().includes(term));
  if (!bin) return { query: `SHOW BINARY ${name}`, graphData: { nodes: [], links: [] }, summary: `Binary "${name}" not found`, count: 0 };

  const nodes: GraphNode[] = [{ ...makeBinaryNode(bin), val: 10 }];
  const links: GraphLink[] = [];
  const nodeSet = new Set<string>([bin.id]);

  for (const imp of bin.imports) {
    const dllId = imp.dll.toLowerCase();
    addDllNode(nodeSet, nodes, dllId, imp.dll);
    links.push({ source: dllId, target: bin.id, type: "imports", functions: imp.functions, label: `${imp.functions.length} funcs` });
  }

  // Who imports this binary?
  const importers = _dllImportersMap.get(bin.id) || [];
  for (const { bin: other, imp } of importers) {
    addBinaryNode(nodeSet, nodes, other);
    links.push({ source: bin.id, target: other.id, type: "imports", functions: imp.functions, label: `${imp.functions.length} funcs` });
  }

  return { query: `SHOW BINARY ${name}`, graphData: { nodes, links }, summary: `${bin.name}: ${bin.imports.length} imports, ${bin.exports.length} exports, imported by ${importers.length} binaries`, count: nodes.length };
}

function queryImportersOf(dllName: string, binaries: WinBinary[]): QueryResult {
  ensureIndex(binaries);
  const term = dllName.toLowerCase();
  const nodes: GraphNode[] = [];
  const links: GraphLink[] = [];
  const nodeSet = new Set<string>();

  const dll = binaries.find(b => b.id === term || b.name.toLowerCase().includes(term));
  const dllId = dll?.id || term;
  const dllNodeName = dll?.name || dllName;

  const importers = _dllImportersMap.get(dllId) || [];
  if (!dll && importers.length === 0) {
    return { query: `SHOW IMPORTERS OF ${dllName}`, graphData: { nodes: [], links: [] }, summary: `DLL "${dllName}" not found`, count: 0 };
  }

  nodes.push(dll ? { ...makeBinaryNode(dll), val: 10 } : { id: dllId, name: dllNodeName, type: "binary", binaryType: "dll", val: 10 });
  nodeSet.add(dllId);

  for (const { bin, imp } of importers) {
    addBinaryNode(nodeSet, nodes, bin);
    links.push({ source: dllId, target: bin.id, type: "imports", functions: imp.functions, label: `${imp.functions.length} funcs` });
  }

  return { query: `SHOW IMPORTERS OF ${dllName}`, graphData: { nodes, links }, summary: `${importers.length} binaries import ${dllNodeName}`, count: importers.length };
}

function queryExportersOf(funcName: string, binaries: WinBinary[]): QueryResult {
  ensureIndex(binaries);
  const term = funcName.toLowerCase();
  const funcNodeId = `func:${term}`;
  const nodes: GraphNode[] = [{ id: funcNodeId, name: funcName, type: "function", val: 8, color: "#f59e0b" }];
  const links: GraphLink[] = [];
  const nodeSet = new Set<string>([funcNodeId]);

  for (const bin of binaries) {
    if (bin.exports.some(e => e.toLowerCase() === term)) {
      if (!nodeSet.has(bin.id)) {
        nodeSet.add(bin.id);
        nodes.push(makeBinaryNode(bin));
      }
      links.push({ source: bin.id, target: funcNodeId, type: "exports", label: "exports" });
    }
  }

  const exporterCount = nodes.length - 1;
  if (exporterCount === 0) {
    return { query: `FIND EXPORTERS OF ${funcName}`, graphData: { nodes: [], links: [] }, summary: `Function "${funcName}" not found in any exports`, count: 0 };
  }
  return { query: `FIND EXPORTERS OF ${funcName}`, graphData: { nodes, links }, summary: `${exporterCount} binaries export "${funcName}"`, count: exporterCount };
}

function queryChain(name: string, binaries: WinBinary[]): QueryResult {
  ensureIndex(binaries);
  const term = name.toLowerCase();
  const start = binaries.find(b => b.id === term || b.name.toLowerCase().includes(term));
  if (!start) return { query: `SHOW CHAIN ${name}`, graphData: { nodes: [], links: [] }, summary: `Binary "${name}" not found`, count: 0 };

  const nodes: GraphNode[] = [];
  const links: GraphLink[] = [];
  const nodeSet = new Set<string>();
  const visited = new Set<string>();
  const linkSet = new Set<string>();

  function walk(bin: WinBinary, depth: number) {
    if (visited.has(bin.id)) return;
    visited.add(bin.id);
    if (!nodeSet.has(bin.id)) {
      nodeSet.add(bin.id);
      nodes.push({ ...makeBinaryNode(bin), val: Math.max(10 - depth * 2, 3) });
    }
    for (const imp of bin.imports) {
      const dllId = imp.dll.toLowerCase();
      const target = lookupBinary(dllId);
      if (!nodeSet.has(dllId)) {
        nodeSet.add(dllId);
        nodes.push(target ? { ...makeBinaryNode(target), val: Math.max(10 - (depth + 1) * 2, 3) } : { id: dllId, name: imp.dll, type: "binary", binaryType: "dll", val: 3 });
      }
      const key = linkKey(dllId, bin.id, "imports");
      if (!linkSet.has(key)) {
        linkSet.add(key);
        links.push({ source: dllId, target: bin.id, type: "imports", functions: imp.functions });
      }
      if (target) walk(target, depth + 1);
    }
  }

  walk(start, 0);
  return { query: `SHOW CHAIN ${name}`, graphData: { nodes, links }, summary: `Full dependency chain for ${start.name}: ${nodes.length} binaries, ${links.length} relationships`, count: nodes.length };
}

function querySearch(term: string, binaries: WinBinary[]): QueryResult {
  ensureIndex(binaries);
  const t = term.toLowerCase();

  // Check if the term matches any function names (exact match)
  let isFunctionHit = false;
  for (const bin of binaries) {
    if (bin.exports.some(e => e.toLowerCase() === t)) { isFunctionHit = true; break; }
    for (const imp of bin.imports) {
      if (imp.functions.some(f => f.toLowerCase() === t)) { isFunctionHit = true; break; }
    }
    if (isFunctionHit) break;
  }

  if (isFunctionHit) return queryFindFunction(term, binaries);

  const nodes: GraphNode[] = [];
  const links: GraphLink[] = [];
  const nodeSet = new Set<string>();
  const linkSet = new Set<string>();

  for (const bin of binaries) {
    if (bin.name.toLowerCase().includes(t) || bin.id.includes(t)) {
      addBinaryNode(nodeSet, nodes, bin);

      for (const imp of bin.imports) {
        const dllId = imp.dll.toLowerCase();
        addDllNode(nodeSet, nodes, dllId, imp.dll);
        const key = linkKey(dllId, bin.id, "imports");
        if (!linkSet.has(key)) {
          linkSet.add(key);
          links.push({ source: dllId, target: bin.id, type: "imports", functions: imp.functions, label: `${imp.functions.length} funcs` });
        }
      }

      // Who imports this binary?
      const importers = _dllImportersMap.get(bin.id) || [];
      for (const { bin: other, imp } of importers) {
        addBinaryNode(nodeSet, nodes, other);
        const key = linkKey(bin.id, other.id, "imports");
        if (!linkSet.has(key)) {
          linkSet.add(key);
          links.push({ source: bin.id, target: other.id, type: "imports", functions: imp.functions, label: `${imp.functions.length} funcs` });
        }
      }
    }
  }

  return { query: term, graphData: { nodes, links }, summary: `Found ${nodes.length} results for "${term}"`, count: nodes.length };
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

export function makeBinaryNode(bin: WinBinary): GraphNode {
  return {
    id: bin.id,
    name: bin.name,
    type: "binary",
    binaryType: bin.type,
    val: Math.max(bin.exports.length / 20 + bin.imports.length + 2, 3),
    exports: bin.exports.length,
    imports: bin.imports.length,
  };
}

export function getNodeColor(node: GraphNode): string {
  if (node.type === "function") return "#f59e0b";
  switch (node.binaryType) {
    case "exe": return "#ef4444";
    case "dll": return "#3b82f6";
    case "sys": return "#8b5cf6";
    case "ocx": return "#10b981";
    default: return "#6b7280";
  }
}
