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
  // FIND FUNCTION <name>
  const funcMatch = q.match(/^FIND\s+FUNCTION\s+(.+)/);
  if (funcMatch) return queryFindFunction(funcMatch[1].trim(), binaries);

  // SHOW BINARY <name>
  const binMatch = q.match(/^SHOW\s+BINARY\s+(.+)/);
  if (binMatch) return queryBinaryDeps(binMatch[1].trim(), binaries);

  // SHOW IMPORTERS [OF] <name>  — "OF" is optional
  const impMatch = q.match(/^SHOW\s+IMPORTERS\s+(?:OF\s+)?(.+)/);
  if (impMatch) return queryImportersOf(impMatch[1].trim(), binaries);

  // FIND EXPORTERS [OF] <name>  — "OF" is optional
  const expMatch = q.match(/^FIND\s+EXPORTERS?\s+(?:OF\s+)?(.+)/);
  if (expMatch) return queryExportersOf(expMatch[1].trim(), binaries);

  // SHOW CHAIN <name>
  const chainMatch = q.match(/^SHOW\s+CHAIN\s+(.+)/);
  if (chainMatch) return queryChain(chainMatch[1].trim(), binaries);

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

// ─── Individual query implementations ─────────────────────────────────────────

function queryAllBinaries(binaries: WinBinary[]): QueryResult {
  const nodes: GraphNode[] = [];
  const links: GraphLink[] = [];
  const nodeSet = new Set<string>();
  const FUNCS_PER_IMPORT = 2;

  // Cap at 80 binaries with most imports to keep the graph usable
  const sorted = [...binaries].sort((a, b) => b.imports.length - a.imports.length).slice(0, 80);

  for (const bin of sorted) {
    if (!nodeSet.has(bin.id)) {
      nodeSet.add(bin.id);
      nodes.push(makeBinaryNode(bin));
    }
    // Only show first 4 imports per binary to limit edge count
    for (const imp of bin.imports.slice(0, 4)) {
      const dllId = imp.dll.toLowerCase();
      if (!nodeSet.has(dllId)) {
        nodeSet.add(dllId);
        const target = binaries.find(b => b.id === dllId);
        nodes.push(target ? makeBinaryNode(target) : { id: dllId, name: imp.dll, type: "binary", binaryType: "dll", val: 3 });
      }

      // Function nodes as intermediaries: DLL →(exports)→ func →(imports)→ binary
      const shownFuncs = imp.functions.slice(0, FUNCS_PER_IMPORT);
      for (const funcName of shownFuncs) {
        const funcId = `func:${funcName.toLowerCase()}`;
        if (!nodeSet.has(funcId)) {
          nodeSet.add(funcId);
          nodes.push({ id: funcId, name: funcName, type: "function", val: 2, color: "#f59e0b" });
        }
        links.push({ source: dllId, target: funcId, type: "exports", label: "from" });
        links.push({ source: funcId, target: bin.id, type: "imports", label: "calls" });
      }

      if (imp.functions.length > FUNCS_PER_IMPORT) {
        links.push({ source: dllId, target: bin.id, type: "imports", label: `+${imp.functions.length - FUNCS_PER_IMPORT} more` });
      }
    }
  }

  const funcCount = nodes.filter(n => n.type === "function").length;
  return { query: "SHOW ALL BINARIES", graphData: { nodes, links }, summary: `Showing ${sorted.length} of ${binaries.length} binaries, ${funcCount} functions, ${links.length} edges`, count: sorted.length };
}

function queryMostImported(binaries: WinBinary[]): QueryResult {
  const importCount = new Map<string, number>();
  for (const bin of binaries) {
    for (const imp of bin.imports) {
      const dllId = imp.dll.toLowerCase();
      importCount.set(dllId, (importCount.get(dllId) || 0) + 1);
    }
  }

  // Show top 10 DLLs as hub nodes, and only up to 5 sample importers each
  const sorted = [...importCount.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10);
  const nodes: GraphNode[] = [];
  const links: GraphLink[] = [];
  const nodeSet = new Set<string>();
  const MAX_IMPORTERS_PER_DLL = 5;

  for (const [dllId, count] of sorted) {
    if (!nodeSet.has(dllId)) {
      nodeSet.add(dllId);
      const bin = binaries.find(b => b.id === dllId);
      nodes.push(bin ? { ...makeBinaryNode(bin), val: count * 3 } : { id: dllId, name: dllId, type: "binary", binaryType: "dll", val: count * 3 });
    }

    // find who imports this — limited to keep the graph clean
    let importerCount = 0;
    for (const bin of binaries) {
      if (importerCount >= MAX_IMPORTERS_PER_DLL) break;
      const imp = bin.imports.find(i => i.dll.toLowerCase() === dllId);
      if (imp) {
        if (!nodeSet.has(bin.id)) {
          nodeSet.add(bin.id);
          nodes.push(makeBinaryNode(bin));
        }
        links.push({ source: dllId, target: bin.id, type: "imports", functions: imp.functions, label: `${imp.functions.length} funcs` });
        importerCount++;
      }
    }
  }

  return { query: "SHOW MOST IMPORTED", graphData: { nodes, links }, summary: `Top ${sorted.length} most imported DLLs. #1: ${sorted[0]?.[0] || "N/A"} (${sorted[0]?.[1] || 0} importers)`, count: sorted.length };
}

function queryMostExports(binaries: WinBinary[]): QueryResult {
  const sorted = [...binaries].filter(b => b.exports.length > 0).sort((a, b) => b.exports.length - a.exports.length).slice(0, 20);
  const nodes: GraphNode[] = sorted.map(b => ({ ...makeBinaryNode(b), val: b.exports.length / 10 + 3 }));
  return { query: "SHOW MOST EXPORTS", graphData: { nodes, links: [] }, summary: `Top ${sorted.length} binaries by export count. Leader: ${sorted[0]?.name || "N/A"} (${sorted[0]?.exports.length || 0} exports)`, count: sorted.length };
}

function queryExeImports(binaries: WinBinary[]): QueryResult {
  const exes = binaries.filter(b => b.type === "exe").slice(0, 15); // Cap EXEs shown
  const nodes: GraphNode[] = [];
  const links: GraphLink[] = [];
  const nodeSet = new Set<string>();
  const FUNCS_PER_IMPORT = 2; // Show up to N function nodes per import relationship

  for (const exe of exes) {
    if (!nodeSet.has(exe.id)) {
      nodeSet.add(exe.id);
      nodes.push(makeBinaryNode(exe));
    }
    // Limit to top 6 imports per EXE
    const topImports = exe.imports.slice(0, 6);
    for (const imp of topImports) {
      const dllId = imp.dll.toLowerCase();
      if (!nodeSet.has(dllId)) {
        nodeSet.add(dllId);
        const target = binaries.find(b => b.id === dllId);
        nodes.push(target ? makeBinaryNode(target) : { id: dllId, name: imp.dll, type: "binary", binaryType: "dll", val: 3 });
      }

      // Create function nodes as intermediaries: DLL →(exports)→ func →(imports)→ EXE
      const shownFuncs = imp.functions.slice(0, FUNCS_PER_IMPORT);
      for (const funcName of shownFuncs) {
        const funcId = `func:${funcName.toLowerCase()}`;
        if (!nodeSet.has(funcId)) {
          nodeSet.add(funcId);
          nodes.push({ id: funcId, name: funcName, type: "function", val: 2, color: "#f59e0b" });
        }
        links.push({ source: dllId, target: funcId, type: "exports", label: "from" });
        links.push({ source: funcId, target: exe.id, type: "imports", label: "calls" });
      }

      // If there are more functions beyond the shown ones, keep a direct edge as summary
      if (imp.functions.length > FUNCS_PER_IMPORT) {
        links.push({ source: dllId, target: exe.id, type: "imports", label: `+${imp.functions.length - FUNCS_PER_IMPORT} more` });
      }
    }
  }

  const totalExes = binaries.filter(b => b.type === "exe").length;
  const funcCount = nodes.filter(n => n.type === "function").length;
  return { query: "SHOW EXE IMPORTS", graphData: { nodes, links }, summary: `${exes.length}${totalExes > 15 ? ` of ${totalExes}` : ""} executables, ${funcCount} functions, ${links.length} edges`, count: exes.length };
}

function querySharedImports(binaries: WinBinary[]): QueryResult {
  const importCount = new Map<string, string[]>();
  for (const bin of binaries) {
    for (const imp of bin.imports) {
      const dllId = imp.dll.toLowerCase();
      if (!importCount.has(dllId)) importCount.set(dllId, []);
      importCount.get(dllId)!.push(bin.id);
    }
  }

  const shared = [...importCount.entries()].filter(([, importers]) => importers.length > 1).sort((a, b) => b[1].length - a[1].length);
  const nodes: GraphNode[] = [];
  const links: GraphLink[] = [];
  const nodeSet = new Set<string>();
  const MAX_IMPORTERS = 5;

  for (const [dllId, importers] of shared.slice(0, 10)) {
    if (!nodeSet.has(dllId)) {
      nodeSet.add(dllId);
      const bin = binaries.find(b => b.id === dllId);
      nodes.push(bin ? { ...makeBinaryNode(bin), val: importers.length * 3 } : { id: dllId, name: dllId, type: "binary", binaryType: "dll", val: importers.length * 3 });
    }
    // Only show a sample of importers per DLL
    for (const importerId of importers.slice(0, MAX_IMPORTERS)) {
      if (!nodeSet.has(importerId)) {
        nodeSet.add(importerId);
        const bin = binaries.find(b => b.id === importerId);
        if (bin) nodes.push(makeBinaryNode(bin));
      }
      links.push({ source: dllId, target: importerId, type: "imports" });
    }
  }

  return { query: "SHOW SHARED IMPORTS", graphData: { nodes, links }, summary: `Top ${Math.min(shared.length, 10)} of ${shared.length} shared DLLs (showing ${MAX_IMPORTERS} importers each)`, count: shared.length };
}

function queryIsolated(binaries: WinBinary[]): QueryResult {
  const imported = new Set<string>();
  for (const bin of binaries) {
    for (const imp of bin.imports) {
      imported.add(imp.dll.toLowerCase());
    }
  }
  const isolated = binaries.filter(b => !imported.has(b.id) && b.type !== "exe");
  const nodes: GraphNode[] = isolated.map(b => makeBinaryNode(b));
  return { query: "SHOW ISOLATED", graphData: { nodes, links: [] }, summary: `${isolated.length} binaries not imported by any other binary`, count: isolated.length };
}

function queryCircular(binaries: WinBinary[]): QueryResult {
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
  const term = funcName.toLowerCase();
  const nodes: GraphNode[] = [];
  const links: GraphLink[] = [];
  const nodeSet = new Set<string>();

  // Function node in the center — use the original casing for display
  const funcNodeId = `func:${term}`;
  nodes.push({ id: funcNodeId, name: funcName, type: "function", val: 10, color: "#f59e0b" });
  nodeSet.add(funcNodeId);

  // Find binaries that export this function (show up to 30)
  // Arrow: DLL → function ("DLL provides/exports the function")
  let exporterCount = 0;
  for (const bin of binaries) {
    const matchingExports = bin.exports.filter(e => e.toLowerCase().includes(term));
    if (matchingExports.length > 0 && exporterCount < 30) {
      exporterCount++;
      if (!nodeSet.has(bin.id)) {
        nodeSet.add(bin.id);
        nodes.push(makeBinaryNode(bin));
      }
      links.push({ source: bin.id, target: funcNodeId, type: "exports", label: "exports" });
    }
  }

  // Find binaries that import this function (show up to 50)
  // Arrow: function → binary ("function consumed by binary"), DLL → function ("DLL provides function")
  let importerCount = 0;
  for (const bin of binaries) {
    for (const imp of bin.imports) {
      const matchingFuncs = imp.functions.filter(f => f.toLowerCase().includes(term));
      if (matchingFuncs.length > 0) {
        importerCount++;
        if (nodes.length < 80) { // keep graph manageable
          if (!nodeSet.has(bin.id)) {
            nodeSet.add(bin.id);
            nodes.push(makeBinaryNode(bin));
          }
          // Also show which DLL they import it from
          const dllId = imp.dll.toLowerCase();
          if (!nodeSet.has(dllId)) {
            nodeSet.add(dllId);
            const dllBin = binaries.find(b => b.id === dllId);
            nodes.push(dllBin ? makeBinaryNode(dllBin) : { id: dllId, name: imp.dll, type: "binary", binaryType: "dll", val: 3 });
          }
          links.push({ source: funcNodeId, target: bin.id, type: "imports", label: "calls" });
          links.push({ source: dllId, target: funcNodeId, type: "exports", label: "from" });
        }
        break; // one match per binary is enough
      }
    }
  }

  const totalRefs = exporterCount + importerCount;
  const shownRefs = nodes.length - 1; // minus the function node itself
  return {
    query: `FIND FUNCTION ${funcName}`,
    graphData: { nodes, links },
    summary: `"${funcName}": ${exporterCount} exporters, ${importerCount} importers${shownRefs < totalRefs ? ` (showing ${shownRefs})` : ""}`,
    count: totalRefs,
  };
}

function queryBinaryDeps(name: string, binaries: WinBinary[]): QueryResult {
  const term = name.toLowerCase();
  const bin = binaries.find(b => b.id === term || b.name.toLowerCase() === term || b.name.toLowerCase().includes(term));
  if (!bin) return { query: `SHOW BINARY ${name}`, graphData: { nodes: [], links: [] }, summary: `Binary "${name}" not found`, count: 0 };

  const nodes: GraphNode[] = [{ ...makeBinaryNode(bin), val: 10 }];
  const links: GraphLink[] = [];
  const nodeSet = new Set<string>([bin.id]);

  // Show its imports — arrows flow from DLL to this binary
  for (const imp of bin.imports) {
    const dllId = imp.dll.toLowerCase();
    if (!nodeSet.has(dllId)) {
      nodeSet.add(dllId);
      const target = binaries.find(b => b.id === dllId);
      nodes.push(target ? makeBinaryNode(target) : { id: dllId, name: imp.dll, type: "binary", binaryType: "dll", val: 3 });
    }
    links.push({ source: dllId, target: bin.id, type: "imports", functions: imp.functions, label: `${imp.functions.length} funcs` });
  }

  // Show who imports this binary — arrows flow from this binary to importers
  for (const other of binaries) {
    const imp = other.imports.find(i => i.dll.toLowerCase() === bin.id);
    if (imp) {
      if (!nodeSet.has(other.id)) {
        nodeSet.add(other.id);
        nodes.push(makeBinaryNode(other));
      }
      links.push({ source: bin.id, target: other.id, type: "imports", functions: imp.functions, label: `${imp.functions.length} funcs` });
    }
  }

  return { query: `SHOW BINARY ${name}`, graphData: { nodes, links }, summary: `${bin.name}: ${bin.imports.length} imports, ${bin.exports.length} exports, imported by ${links.length - bin.imports.length} binaries`, count: nodes.length };
}

function queryImportersOf(dllName: string, binaries: WinBinary[]): QueryResult {
  const term = dllName.toLowerCase();
  const nodes: GraphNode[] = [];
  const links: GraphLink[] = [];
  const nodeSet = new Set<string>();

  const dll = binaries.find(b => b.id === term || b.name.toLowerCase().includes(term));
  const dllId = dll?.id || term;
  const dllNodeName = dll?.name || dllName;
  nodes.push(dll ? { ...makeBinaryNode(dll), val: 10 } : { id: dllId, name: dllNodeName, type: "binary", binaryType: "dll", val: 10 });
  nodeSet.add(dllId);

  let totalImporters = 0;
  for (const bin of binaries) {
    const imp = bin.imports.find(i => i.dll.toLowerCase() === dllId || i.dll.toLowerCase().includes(term));
    if (imp) {
      totalImporters++;
      if (nodes.length < 31) { // Show up to 30 importers
        if (!nodeSet.has(bin.id)) {
          nodeSet.add(bin.id);
          nodes.push(makeBinaryNode(bin));
        }
        links.push({ source: dllId, target: bin.id, type: "imports", functions: imp.functions, label: `${imp.functions.length} funcs` });
      }
    }
  }

  return { query: `SHOW IMPORTERS OF ${dllName}`, graphData: { nodes, links }, summary: `${links.length}${totalImporters > links.length ? ` of ${totalImporters}` : ""} binaries import ${dllNodeName}`, count: totalImporters };
}

function queryExportersOf(funcName: string, binaries: WinBinary[]): QueryResult {
  const term = funcName.toLowerCase();
  const funcNodeId = `func:${term}`;
  const nodes: GraphNode[] = [{ id: funcNodeId, name: funcName, type: "function", val: 8, color: "#f59e0b" }];
  const links: GraphLink[] = [];
  const nodeSet = new Set<string>([funcNodeId]);

  for (const bin of binaries) {
    if (bin.exports.some(e => e.toLowerCase().includes(term))) {
      if (!nodeSet.has(bin.id)) {
        nodeSet.add(bin.id);
        nodes.push(makeBinaryNode(bin));
      }
      links.push({ source: bin.id, target: funcNodeId, type: "exports", label: "exports" });
    }
  }

  return { query: `FIND EXPORTERS OF ${funcName}`, graphData: { nodes, links }, summary: `${nodes.length - 1} binaries export "${funcName}"`, count: nodes.length - 1 };
}

function queryChain(name: string, binaries: WinBinary[]): QueryResult {
  const term = name.toLowerCase();
  const start = binaries.find(b => b.id === term || b.name.toLowerCase().includes(term));
  if (!start) return { query: `SHOW CHAIN ${name}`, graphData: { nodes: [], links: [] }, summary: `Binary "${name}" not found`, count: 0 };

  const nodes: GraphNode[] = [];
  const links: GraphLink[] = [];
  const nodeSet = new Set<string>();
  const visited = new Set<string>();

  function walk(bin: WinBinary, depth: number) {
    if (visited.has(bin.id) || depth > 3) return;
    visited.add(bin.id);
    if (!nodeSet.has(bin.id)) {
      nodeSet.add(bin.id);
      nodes.push({ ...makeBinaryNode(bin), val: Math.max(10 - depth * 2, 3) });
    }
    // Limit imports at each depth level to keep graph manageable
    const maxPerLevel = depth === 0 ? 10 : depth === 1 ? 6 : 3;
    for (const imp of bin.imports.slice(0, maxPerLevel)) {
      const dllId = imp.dll.toLowerCase();
      const target = binaries.find(b => b.id === dllId);
      if (!nodeSet.has(dllId)) {
        nodeSet.add(dllId);
        nodes.push(target ? { ...makeBinaryNode(target), val: Math.max(10 - (depth + 1) * 2, 3) } : { id: dllId, name: imp.dll, type: "binary", binaryType: "dll", val: 3 });
      }
      links.push({ source: dllId, target: bin.id, type: "imports", functions: imp.functions });
      if (target) walk(target, depth + 1);
    }
  }

  walk(start, 0);
  return { query: `SHOW CHAIN ${name}`, graphData: { nodes, links }, summary: `Dependency chain for ${start.name}: ${nodes.length} binaries, ${links.length} relationships (depth ≤ 4)`, count: nodes.length };
}

function querySearch(term: string, binaries: WinBinary[]): QueryResult {
  const t = term.toLowerCase();

  // ── Check if the term matches any function names (import or export) ──
  // If so, treat it as a function search with the central function node
  let isFunctionHit = false;
  for (const bin of binaries) {
    if (bin.exports.some(e => e.toLowerCase().includes(t))) { isFunctionHit = true; break; }
    for (const imp of bin.imports) {
      if (imp.functions.some(f => f.toLowerCase().includes(t))) { isFunctionHit = true; break; }
    }
    if (isFunctionHit) break;
  }

  // If the term matches function names, delegate to the full function search
  if (isFunctionHit) {
    return queryFindFunction(term, binaries);
  }

  // ── Otherwise search binary names with their import graph ──
  const nodes: GraphNode[] = [];
  const links: GraphLink[] = [];
  const nodeSet = new Set<string>();

  for (const bin of binaries) {
    if (bin.name.toLowerCase().includes(t) || bin.id.includes(t)) {
      if (!nodeSet.has(bin.id)) {
        nodeSet.add(bin.id);
        nodes.push(makeBinaryNode(bin));
      }

      // Show top imports for each matched binary — arrows from DLL to binary
      for (const imp of bin.imports.slice(0, 6)) {
        const dllId = imp.dll.toLowerCase();
        if (!nodeSet.has(dllId)) {
          nodeSet.add(dllId);
          const target = binaries.find(b => b.id === dllId);
          nodes.push(target ? makeBinaryNode(target) : { id: dllId, name: imp.dll, type: "binary", binaryType: "dll", val: 3 });
        }
        links.push({ source: dllId, target: bin.id, type: "imports", functions: imp.functions, label: `${imp.functions.length} funcs` });
      }

      // Show who imports this binary — arrows from this binary to importers
      for (const other of binaries) {
        const dep = other.imports.find(i => i.dll.toLowerCase() === bin.id);
        if (dep) {
          if (!nodeSet.has(other.id)) {
            nodeSet.add(other.id);
            nodes.push(makeBinaryNode(other));
          }
          links.push({ source: bin.id, target: other.id, type: "imports", functions: dep.functions, label: `${dep.functions.length} funcs` });
        }
      }
    }
  }

  return { query: term, graphData: { nodes, links }, summary: `Found ${nodes.length} results for "${term}"`, count: nodes.length };
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

function makeBinaryNode(bin: WinBinary): GraphNode {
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
