import { WinBinary, WinGraphData } from "./types";

/**
 * Parse various file formats containing Windows binary import/export data.
 *
 * Supported formats:
 * 1. JSON – WinGraphData schema (our native format)
 * 2. CSV  – columns: binary, type, import_dll, import_function, export_function
 * 3. Dependency Walker (.dwi-like) text format
 * 4. dumpbin /imports /exports output
 */

export function parseWinGraphFile(content: string, filename: string): WinGraphData {
  const ext = filename.split(".").pop()?.toLowerCase();

  if (ext === "json") return parseJSON(content);
  if (ext === "csv") return parseCSV(content);
  return parseText(content);
}

function parseJSON(content: string): WinGraphData {
  const data = JSON.parse(content);

  // Native format
  if (data.binaries && Array.isArray(data.binaries)) {
    return data as WinGraphData;
  }

  // Array of binaries at top level
  if (Array.isArray(data)) {
    return { binaries: data.map(normalizeBinary) };
  }

  throw new Error("Unrecognized JSON format. Expected { binaries: [...] } or an array of binary objects.");
}

function normalizeBinary(obj: Record<string, unknown>): WinBinary {
  const name = (obj.name || obj.Name || obj.filename || obj.FileName || "") as string;
  const id = name.toLowerCase().replace(/\\/g, "/").split("/").pop() || name.toLowerCase();
  const ext = name.split(".").pop()?.toLowerCase() || "";
  const type = (obj.type as string) || (ext === "exe" ? "exe" : ext === "sys" ? "sys" : ext === "ocx" ? "ocx" : ext === "dll" ? "dll" : "other");

  let imports: { dll: string; functions: string[] }[] = [];
  if (Array.isArray(obj.imports)) {
    imports = (obj.imports as Array<Record<string, unknown>>).map(i => {
      if (typeof i === "string") return { dll: i, functions: [] };
      return {
        dll: (i.dll || i.DLL || i.module || i.Module || "") as string,
        functions: Array.isArray(i.functions) ? i.functions as string[] : Array.isArray(i.Functions) ? i.Functions as string[] : [],
      };
    });
  }

  const exports = Array.isArray(obj.exports)
    ? (obj.exports as string[])
    : Array.isArray(obj.Exports) ? (obj.Exports as string[]) : [];

  return { id, name, path: (obj.path || obj.Path || "") as string, type: type as WinBinary["type"], imports, exports };
}

function parseCSV(content: string): WinGraphData {
  const lines = content.split("\n").map(l => l.trim()).filter(Boolean);
  if (lines.length < 2) throw new Error("CSV file appears empty");

  const header = lines[0].toLowerCase().split(",").map(h => h.trim());
  const binaryCol = header.findIndex(h => h.includes("binary") || h.includes("module") || h.includes("name"));
  const typeCol = header.findIndex(h => h === "type");
  const importDllCol = header.findIndex(h => h.includes("import") && h.includes("dll"));
  const importFuncCol = header.findIndex(h => h.includes("import") && h.includes("func"));
  const exportFuncCol = header.findIndex(h => h.includes("export"));

  if (binaryCol === -1) throw new Error("CSV must have a column containing 'binary', 'module', or 'name'");

  const binMap = new Map<string, WinBinary>();

  for (let i = 1; i < lines.length; i++) {
    const cols = parseCSVLine(lines[i]);
    const rawName = cols[binaryCol]?.trim();
    if (!rawName) continue;

    const id = rawName.toLowerCase();
    if (!binMap.has(id)) {
      const ext = rawName.split(".").pop()?.toLowerCase() || "";
      const rawType = typeCol >= 0 ? cols[typeCol]?.trim().toLowerCase() : "";
      const type = rawType || (ext === "exe" ? "exe" : ext === "sys" ? "sys" : ext === "ocx" ? "ocx" : "dll");
      binMap.set(id, { id, name: rawName, type: type as WinBinary["type"], imports: [], exports: [] });
    }

    const bin = binMap.get(id)!;

    if (importDllCol >= 0 && cols[importDllCol]?.trim()) {
      const dllName = cols[importDllCol].trim();
      let impEntry = bin.imports.find(i => i.dll.toLowerCase() === dllName.toLowerCase());
      if (!impEntry) {
        impEntry = { dll: dllName, functions: [] };
        bin.imports.push(impEntry);
      }
      if (importFuncCol >= 0 && cols[importFuncCol]?.trim()) {
        const func = cols[importFuncCol].trim();
        if (!impEntry.functions.includes(func)) impEntry.functions.push(func);
      }
    }

    if (exportFuncCol >= 0 && cols[exportFuncCol]?.trim()) {
      const func = cols[exportFuncCol].trim();
      if (!bin.exports.includes(func)) bin.exports.push(func);
    }
  }

  return { binaries: [...binMap.values()] };
}

function parseCSVLine(line: string): string[] {
  const result: string[] = [];
  let current = "";
  let inQuotes = false;
  for (const ch of line) {
    if (ch === '"') {
      inQuotes = !inQuotes;
    } else if (ch === "," && !inQuotes) {
      result.push(current);
      current = "";
    } else {
      current += ch;
    }
  }
  result.push(current);
  return result;
}

function parseText(content: string): WinGraphData {
  const lines = content.split("\n");
  const binMap = new Map<string, WinBinary>();
  let currentBinary: WinBinary | null = null;
  let currentSection: "imports" | "exports" | null = null;
  let currentImportDll: string | null = null;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;

    // Detect binary header line (e.g. "Module: kernel32.dll" or file path patterns)
    const moduleMatch = line.match(/^(?:Module|File|Binary|Image)[:\s]+(.+)$/i);
    if (moduleMatch) {
      const fullPath = moduleMatch[1].trim();
      const name = fullPath.replace(/\\/g, "/").split("/").pop() || fullPath;
      const id = name.toLowerCase();
      const ext = name.split(".").pop()?.toLowerCase() || "";
      const type = ext === "exe" ? "exe" : ext === "sys" ? "sys" : ext === "ocx" ? "ocx" : ext === "dll" ? "dll" : "other";
      if (!binMap.has(id)) {
        binMap.set(id, { id, name, path: fullPath, type: type as WinBinary["type"], imports: [], exports: [] });
      }
      currentBinary = binMap.get(id)!;
      currentSection = null;
      currentImportDll = null;
      continue;
    }

    // Detect section headers
    if (/^(section|import|imports|dependencies)/i.test(line)) {
      currentSection = "imports";
      continue;
    }
    if (/^(export|exports|exported\s+functions)/i.test(line)) {
      currentSection = "exports";
      continue;
    }

    // Detect dumpbin-style import DLL header "DLL_NAME.dll"
    if (currentBinary && currentSection === "imports") {
      const dllMatch = line.match(/^(\S+\.(?:dll|sys|ocx|drv))$/i);
      if (dllMatch) {
        currentImportDll = dllMatch[1];
        let impEntry = currentBinary.imports.find(i => i.dll.toLowerCase() === currentImportDll!.toLowerCase());
        if (!impEntry) {
          impEntry = { dll: currentImportDll, functions: [] };
          currentBinary.imports.push(impEntry);
        }
        continue;
      }
    }

    if (currentBinary && currentSection === "imports" && currentImportDll) {
      // Function names under an import DLL
      const funcMatch = line.match(/(?:[\da-fA-F]+\s+[\da-fA-F]+\s+)?(\w+)/);
      if (funcMatch) {
        const impEntry = currentBinary.imports.find(i => i.dll.toLowerCase() === currentImportDll!.toLowerCase());
        if (impEntry && funcMatch[1] !== "Summary") {
          impEntry.functions.push(funcMatch[1]);
        }
      }
    }

    if (currentBinary && currentSection === "exports") {
      const funcMatch = line.match(/(?:\d+\s+[\da-fA-F]+\s+[\da-fA-F]+\s+)?(\w+)/);
      if (funcMatch && funcMatch[1] !== "Summary" && funcMatch[1] !== "ordinal") {
        currentBinary.exports.push(funcMatch[1]);
      }
    }
  }

  if (binMap.size === 0) {
    throw new Error("Could not parse any binary data from the file. Supported formats: JSON, CSV, or dumpbin text output.");
  }

  return { binaries: [...binMap.values()] };
}
