<#
.SYNOPSIS
    Scans Windows System32 directory and extracts import/export data from PE binaries.
.DESCRIPTION
    Generates a JSON file (wingraph-data.json) containing all binaries with their
    imported DLLs, imported functions, and exported functions.
    Place the output in the Next.js public folder so the app can load it.
.EXAMPLE
    .\scan-system32.ps1
    .\scan-system32.ps1 -OutputPath .\public\wingraph-data.json -MaxBinaries 500
#>

param(
    [string]$ScanPath = "$env:SystemRoot\System32",
    [string]$OutputPath = (Join-Path $PSScriptRoot "public\wingraph-data.json"),
    [int]$MaxBinaries = 0,
    [string[]]$Extensions = @("*.dll", "*.exe", "*.sys", "*.ocx")
)

Add-Type -TypeDefinition @"
using System;
using System.IO;
using System.Runtime.InteropServices;
using System.Collections.Generic;
using System.Text;

public class PEParser {
    // DOS Header
    [StructLayout(LayoutKind.Sequential)]
    struct IMAGE_DOS_HEADER {
        public ushort e_magic;
        public ushort e_cblp;
        public ushort e_cp;
        public ushort e_crlc;
        public ushort e_cparhdr;
        public ushort e_minalloc;
        public ushort e_maxalloc;
        public ushort e_ss;
        public ushort e_sp;
        public ushort e_csum;
        public ushort e_ip;
        public ushort e_cs;
        public ushort e_lfarlc;
        public ushort e_ovno;
        [MarshalAs(UnmanagedType.ByValArray, SizeConst = 4)]
        public ushort[] e_res;
        public ushort e_oemid;
        public ushort e_oeminfo;
        [MarshalAs(UnmanagedType.ByValArray, SizeConst = 10)]
        public ushort[] e_res2;
        public int e_lfanew;
    }

    public static Dictionary<string, object> ParsePE(string filePath) {
        var result = new Dictionary<string, object>();
        result["imports"] = new List<Dictionary<string, object>>();
        result["exports"] = new List<string>();

        try {
            byte[] data = File.ReadAllBytes(filePath);
            if (data.Length < 64) return result;

            // Check MZ signature
            if (data[0] != 0x4D || data[1] != 0x5A) return result;

            int peOffset = BitConverter.ToInt32(data, 60);
            if (peOffset < 0 || peOffset + 4 >= data.Length) return result;

            // Check PE signature
            if (data[peOffset] != 0x50 || data[peOffset + 1] != 0x45 ||
                data[peOffset + 2] != 0x00 || data[peOffset + 3] != 0x00)
                return result;

            // COFF header
            int coffOffset = peOffset + 4;
            ushort machine = BitConverter.ToUInt16(data, coffOffset);
            ushort numSections = BitConverter.ToUInt16(data, coffOffset + 2);
            ushort optHeaderSize = BitConverter.ToUInt16(data, coffOffset + 16);

            // Optional header
            int optOffset = coffOffset + 20;
            if (optOffset + 2 >= data.Length) return result;
            ushort magic = BitConverter.ToUInt16(data, optOffset);
            bool is64 = (magic == 0x20b);

            // Data directories
            int ddOffset;
            int numDirs;
            if (is64) {
                numDirs = BitConverter.ToInt32(data, optOffset + 108);
                ddOffset = optOffset + 112;
            } else {
                numDirs = BitConverter.ToInt32(data, optOffset + 92);
                ddOffset = optOffset + 96;
            }

            // Section headers
            int sectionOffset = optOffset + optHeaderSize;
            var sections = new List<Tuple<string, uint, uint, uint>>();
            for (int i = 0; i < numSections; i++) {
                int so = sectionOffset + i * 40;
                if (so + 40 > data.Length) break;
                string name = Encoding.ASCII.GetString(data, so, 8).TrimEnd('\0');
                uint virtualSize = BitConverter.ToUInt32(data, so + 8);
                uint virtualAddr = BitConverter.ToUInt32(data, so + 12);
                uint rawSize = BitConverter.ToUInt32(data, so + 16);
                uint rawPtr = BitConverter.ToUInt32(data, so + 20);
                sections.Add(Tuple.Create(name, virtualAddr, rawSize, rawPtr));
            }

            // RVA to file offset
            Func<uint, long> rvaToOffset = (rva) => {
                foreach (var s in sections) {
                    if (rva >= s.Item2 && rva < s.Item2 + s.Item3) {
                        return rva - s.Item2 + s.Item4;
                    }
                }
                return -1;
            };

            // Read null-terminated ASCII string
            Func<long, string> readString = (offset) => {
                if (offset < 0 || offset >= data.Length) return "";
                var sb = new StringBuilder();
                while (offset < data.Length && data[offset] != 0 && sb.Length < 512) {
                    sb.Append((char)data[offset]);
                    offset++;
                }
                return sb.ToString();
            };

            // Parse Import Directory (index 1)
            if (numDirs > 1) {
                int impDirOffset = ddOffset + 8; // 2nd directory entry
                uint impRva = BitConverter.ToUInt32(data, impDirOffset);
                uint impSize = BitConverter.ToUInt32(data, impDirOffset + 4);

                if (impRva != 0 && impSize != 0) {
                    long impFileOffset = rvaToOffset(impRva);
                    if (impFileOffset >= 0) {
                        // Each import descriptor is 20 bytes
                        for (int i = 0; ; i++) {
                            long descOffset = impFileOffset + i * 20;
                            if (descOffset + 20 > data.Length) break;

                            uint origFirstThunk = BitConverter.ToUInt32(data, (int)descOffset);
                            uint nameRva = BitConverter.ToUInt32(data, (int)descOffset + 12);
                            uint firstThunk = BitConverter.ToUInt32(data, (int)descOffset + 16);

                            if (nameRva == 0 && firstThunk == 0) break;

                            string dllName = readString(rvaToOffset(nameRva));
                            if (string.IsNullOrEmpty(dllName)) continue;

                            var functions = new List<string>();
                            uint thunkRva = origFirstThunk != 0 ? origFirstThunk : firstThunk;
                            long thunkOffset = rvaToOffset(thunkRva);

                            if (thunkOffset >= 0) {
                                int entrySize = is64 ? 8 : 4;
                                for (int j = 0; ; j++) {
                                    long tOffset = thunkOffset + j * entrySize;
                                    if (tOffset + entrySize > data.Length) break;

                                    ulong thunkData;
                                    if (is64)
                                        thunkData = BitConverter.ToUInt64(data, (int)tOffset);
                                    else
                                        thunkData = BitConverter.ToUInt32(data, (int)tOffset);

                                    if (thunkData == 0) break;

                                    // Check ordinal flag
                                    ulong ordinalFlag = is64 ? 0x8000000000000000UL : 0x80000000UL;
                                    if ((thunkData & ordinalFlag) != 0) {
                                        functions.Add("Ordinal_" + (thunkData & 0xFFFF));
                                    } else {
                                        long hintNameOffset = rvaToOffset((uint)(thunkData & 0x7FFFFFFF));
                                        if (hintNameOffset >= 0 && hintNameOffset + 2 < data.Length) {
                                            string funcName = readString(hintNameOffset + 2);
                                            if (!string.IsNullOrEmpty(funcName))
                                                functions.Add(funcName);
                                        }
                                    }
                                }
                            }

                            var impEntry = new Dictionary<string, object>();
                            impEntry["dll"] = dllName;
                            impEntry["functions"] = functions;
                            ((List<Dictionary<string, object>>)result["imports"]).Add(impEntry);
                        }
                    }
                }
            }

            // Parse Export Directory (index 0)
            if (numDirs > 0) {
                uint expRva = BitConverter.ToUInt32(data, ddOffset);
                uint expSize = BitConverter.ToUInt32(data, ddOffset + 4);

                if (expRva != 0 && expSize != 0) {
                    long expFileOffset = rvaToOffset(expRva);
                    if (expFileOffset >= 0 && expFileOffset + 40 <= data.Length) {
                        uint numNames = BitConverter.ToUInt32(data, (int)expFileOffset + 24);
                        uint namesRva = BitConverter.ToUInt32(data, (int)expFileOffset + 32);

                        long namesOffset = rvaToOffset(namesRva);
                        if (namesOffset >= 0) {
                            for (uint i = 0; i < numNames; i++) {
                                long namePtr = namesOffset + i * 4;
                                if (namePtr + 4 > data.Length) break;

                                uint nameRva = BitConverter.ToUInt32(data, (int)namePtr);
                                string funcName = readString(rvaToOffset(nameRva));
                                if (!string.IsNullOrEmpty(funcName))
                                    ((List<string>)result["exports"]).Add(funcName);
                            }
                        }
                    }
                }
            }
        }
        catch {
            // Silently skip files we can't parse
        }

        return result;
    }
}
"@

Write-Host "========================================" -ForegroundColor Cyan
Write-Host "  WinGraph System32 Scanner" -ForegroundColor Cyan
Write-Host "========================================" -ForegroundColor Cyan
Write-Host ""
Write-Host "Scan path:  $ScanPath"
Write-Host "Output:     $OutputPath"
Write-Host ""

# Collect files
$files = @()
foreach ($ext in $Extensions) {
    $files += Get-ChildItem -Path $ScanPath -Filter $ext -File -ErrorAction SilentlyContinue
}
$files = $files | Sort-Object Name -Unique

if ($MaxBinaries -gt 0) {
    $files = $files | Select-Object -First $MaxBinaries
}

Write-Host "Found $($files.Count) binaries to scan..." -ForegroundColor Yellow
Write-Host ""

$binaries = [System.Collections.ArrayList]::new()
$count = 0
$errors = 0

foreach ($file in $files) {
    $count++
    $pct = [math]::Round(($count / $files.Count) * 100)
    Write-Progress -Activity "Scanning binaries" -Status "$count / $($files.Count) - $($file.Name)" -PercentComplete $pct

    try {
        $pe = [PEParser]::ParsePE($file.FullName)

        $ext = $file.Extension.TrimStart('.').ToLower()
        $type = switch ($ext) {
            "exe" { "exe" }
            "sys" { "sys" }
            "ocx" { "ocx" }
            default { "dll" }
        }

        $imports = @()
        foreach ($imp in $pe["imports"]) {
            $imports += @{
                dll       = [string]$imp["dll"]
                functions = @($imp["functions"] | ForEach-Object { [string]$_ })
            }
        }

        $exports = @($pe["exports"] | ForEach-Object { [string]$_ })

        $entry = @{
            id      = $file.Name.ToLower()
            name    = $file.Name
            path    = $file.FullName
            type    = $type
            imports = $imports
            exports = $exports
        }

        [void]$binaries.Add($entry)
    }
    catch {
        $errors++
    }
}

Write-Progress -Activity "Scanning binaries" -Completed

# Gather OS version info
$osInfo = Get-CimInstance Win32_OperatingSystem
$winVersion = "$($osInfo.Caption) (Build $($osInfo.BuildNumber))"

$output = @{
    metadata = @{
        generatedAt    = (Get-Date).ToString("o")
        system         = $env:COMPUTERNAME
        windowsVersion = $winVersion
        scanPath       = $ScanPath
        totalBinaries  = $binaries.Count
    }
    binaries = $binaries.ToArray()
}

# Ensure output directory exists
$outDir = Split-Path $OutputPath -Parent
if (!(Test-Path $outDir)) {
    New-Item -ItemType Directory -Path $outDir -Force | Out-Null
}

$output | ConvertTo-Json -Depth 10 -Compress | Set-Content -Path $OutputPath -Encoding UTF8

Write-Host ""
Write-Host "========================================" -ForegroundColor Green
Write-Host "  Scan Complete!" -ForegroundColor Green
Write-Host "========================================" -ForegroundColor Green
Write-Host ""
Write-Host "  Binaries scanned:  $($binaries.Count)" -ForegroundColor White
Write-Host "  Errors/skipped:    $errors" -ForegroundColor $(if ($errors -gt 0) { "Yellow" } else { "White" })
Write-Host "  Output file:       $OutputPath" -ForegroundColor White

$totalImports = ($binaries | ForEach-Object { $_.imports.Count } | Measure-Object -Sum).Sum
$totalExports = ($binaries | ForEach-Object { $_.exports.Count } | Measure-Object -Sum).Sum
Write-Host "  Total import DLLs: $totalImports" -ForegroundColor White
Write-Host "  Total exports:     $totalExports" -ForegroundColor White

$fileSize = (Get-Item $OutputPath).Length
$sizeMB = [math]::Round($fileSize / 1MB, 2)
Write-Host "  File size:         $sizeMB MB" -ForegroundColor White
Write-Host ""
