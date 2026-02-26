"use client";

import dynamic from "next/dynamic";
import { useWinGraphStore } from "@/lib/store";
import { getNodeColor } from "@/lib/query-engine";
import { GraphNode } from "@/lib/types";
import { useCallback, useRef, useEffect, useState } from "react";
import { Locate, ZoomIn, ZoomOut } from "lucide-react";
import * as d3 from "d3-force";

const ForceGraph2D = dynamic(() => import("react-force-graph-2d"), { ssr: false });

// ── BloodHound-style icon paths (simplified outlines) ────────────────────────

function drawComputerIcon(ctx: CanvasRenderingContext2D, x: number, y: number, size: number) {
  const s = size;
  // Monitor body
  ctx.beginPath();
  ctx.roundRect(x - s, y - s * 0.7, s * 2, s * 1.3, s * 0.15);
  ctx.fill();
  ctx.stroke();
  // Screen inner
  ctx.fillStyle = "rgba(255,255,255,0.35)";
  ctx.beginPath();
  ctx.roundRect(x - s * 0.82, y - s * 0.55, s * 1.64, s * 0.95, s * 0.08);
  ctx.fill();
  // Stand
  ctx.beginPath();
  ctx.moveTo(x - s * 0.3, y + s * 0.6);
  ctx.lineTo(x + s * 0.3, y + s * 0.6);
  ctx.lineTo(x + s * 0.2, y + s * 0.9);
  ctx.lineTo(x - s * 0.2, y + s * 0.9);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  // Base
  ctx.beginPath();
  ctx.roundRect(x - s * 0.5, y + s * 0.85, s * 1, s * 0.15, s * 0.05);
  ctx.fill();
  ctx.stroke();
}

function drawDllIcon(ctx: CanvasRenderingContext2D, x: number, y: number, size: number) {
  const s = size;
  // Gear/cog shape
  const teeth = 8;
  const outerR = s;
  const innerR = s * 0.65;
  const toothDepth = s * 0.25;
  ctx.beginPath();
  for (let i = 0; i < teeth; i++) {
    const angle1 = (i / teeth) * Math.PI * 2 - Math.PI / 2;
    const angle2 = ((i + 0.35) / teeth) * Math.PI * 2 - Math.PI / 2;
    const angle3 = ((i + 0.5) / teeth) * Math.PI * 2 - Math.PI / 2;
    const angle4 = ((i + 0.85) / teeth) * Math.PI * 2 - Math.PI / 2;
    if (i === 0) {
      ctx.moveTo(x + Math.cos(angle1) * outerR, y + Math.sin(angle1) * outerR);
    }
    ctx.lineTo(x + Math.cos(angle2) * outerR, y + Math.sin(angle2) * outerR);
    ctx.lineTo(x + Math.cos(angle3) * (outerR - toothDepth), y + Math.sin(angle3) * (outerR - toothDepth));
    ctx.lineTo(x + Math.cos(angle4) * (outerR - toothDepth), y + Math.sin(angle4) * (outerR - toothDepth));
    const nextAngle = ((i + 1) / teeth) * Math.PI * 2 - Math.PI / 2;
    ctx.lineTo(x + Math.cos(nextAngle) * outerR, y + Math.sin(nextAngle) * outerR);
  }
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  // Inner hole
  ctx.beginPath();
  ctx.arc(x, y, innerR * 0.45, 0, Math.PI * 2);
  ctx.fillStyle = "rgba(255,255,255,0.5)";
  ctx.fill();
}

function drawDriverIcon(ctx: CanvasRenderingContext2D, x: number, y: number, size: number) {
  const s = size;
  // Chip / circuit shape
  ctx.beginPath();
  ctx.roundRect(x - s * 0.65, y - s * 0.65, s * 1.3, s * 1.3, s * 0.12);
  ctx.fill();
  ctx.stroke();
  // Inner square
  ctx.fillStyle = "rgba(255,255,255,0.3)";
  ctx.beginPath();
  ctx.roundRect(x - s * 0.4, y - s * 0.4, s * 0.8, s * 0.8, s * 0.06);
  ctx.fill();
  // Pins
  const pinCount = 3;
  ctx.fillStyle = "rgba(0,0,0,0.15)";
  for (let i = 0; i < pinCount; i++) {
    const offset = (i - 1) * s * 0.4;
    // Top pins
    ctx.fillRect(x + offset - s * 0.06, y - s * 0.9, s * 0.12, s * 0.28);
    // Bottom pins
    ctx.fillRect(x + offset - s * 0.06, y + s * 0.62, s * 0.12, s * 0.28);
    // Left pins
    ctx.fillRect(x - s * 0.9, y + offset - s * 0.06, s * 0.28, s * 0.12);
    // Right pins
    ctx.fillRect(x + s * 0.62, y + offset - s * 0.06, s * 0.28, s * 0.12);
  }
}

function drawFunctionIcon(ctx: CanvasRenderingContext2D, x: number, y: number, size: number) {
  const s = size;
  // Diamond
  ctx.beginPath();
  ctx.moveTo(x, y - s);
  ctx.lineTo(x + s, y);
  ctx.lineTo(x, y + s);
  ctx.lineTo(x - s, y);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  // f(x) text
  ctx.fillStyle = "rgba(255,255,255,0.8)";
  ctx.font = `bold ${s * 0.7}px monospace`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText("f", x, y);
}

export default function GraphView() {
  const { graphData, setSelectedNode, selectedNode } = useWinGraphStore();
  const fgRef = useRef<any>(null); // eslint-disable-line @typescript-eslint/no-explicit-any
  const containerRef = useRef<HTMLDivElement>(null);
  const [dimensions, setDimensions] = useState({ width: 800, height: 600 });
  const [hoveredNode, setHoveredNode] = useState<string | null>(null);

  useEffect(() => {
    const updateDimensions = () => {
      if (containerRef.current) {
        setDimensions({
          width: containerRef.current.offsetWidth,
          height: containerRef.current.offsetHeight,
        });
      }
    };
    updateDimensions();
    const ro = new ResizeObserver(updateDimensions);
    if (containerRef.current) ro.observe(containerRef.current);
    return () => ro.disconnect();
  }, []);

  // Tune forces based on node count
  useEffect(() => {
    if (!fgRef.current) return;
    const n = graphData.nodes.length;
    const fg = fgRef.current;

    // Strong repulsion so nodes don't overlap; small graphs need MORE spread
    const chargeStrength = n > 200 ? -400 : n > 80 ? -350 : n > 30 ? -300 : -350;
    const linkDist = n > 200 ? 80 : n > 80 ? 65 : n > 30 ? 70 : 100;

    fg.d3Force("charge")?.strength(chargeStrength);
    fg.d3Force("link")?.distance(linkDist);
    fg.d3Force("center")?.strength(0.05);

    // Per-node collision radius: must exceed hit area to prevent overlap
    fg.d3Force("collide", d3.forceCollide()
      .radius((node: any) => (node as any).type === "function" ? 18 : 28) // eslint-disable-line @typescript-eslint/no-explicit-any
      .strength(1)
      .iterations(4)
    );

    // Reheat so the new forces actually apply
    fg.d3ReheatSimulation();
  }, [graphData]);

  // Center graph only on initial data load
  const hasAutoFitted = useRef(false);
  useEffect(() => {
    // Reset when data changes
    hasAutoFitted.current = false;
  }, [graphData]);

  // Center once when engine first stops after new data
  const handleEngineStop = useCallback(() => {
    if (!hasAutoFitted.current) {
      hasAutoFitted.current = true;
      fgRef.current?.zoomToFit(400, 40);
    }
  }, []);

  const handleNodeClick = useCallback(
    (node: any) => { // eslint-disable-line @typescript-eslint/no-explicit-any
      setSelectedNode(node.id);
      if (fgRef.current) {
        fgRef.current.centerAt(node.x, node.y, 600);
        fgRef.current.zoom(2.5, 600);
      }
    },
    [setSelectedNode]
  );

  // Pin node in place after dragging
  const handleNodeDragEnd = useCallback((node: any) => { // eslint-disable-line @typescript-eslint/no-explicit-any
    node.fx = node.x;
    node.fy = node.y;
  }, []);

  // Unpin node on right-click so it rejoins the simulation
  const handleNodeRightClick = useCallback((node: any) => { // eslint-disable-line @typescript-eslint/no-explicit-any
    node.fx = undefined;
    node.fy = undefined;
    fgRef.current?.d3ReheatSimulation();
  }, []);

  const NODE_BASE_SIZE = 14;
  const FUNC_NODE_SIZE = 7;

  const paintNode = useCallback(
    (node: any, ctx: CanvasRenderingContext2D, globalScale: number) => { // eslint-disable-line @typescript-eslint/no-explicit-any
      const gNode = node as GraphNode & { x: number; y: number };
      const label = gNode.name;
      const isSelected = selectedNode === gNode.id;
      const isHovered = hoveredNode === gNode.id;
      const highlighted = isSelected || isHovered;
      const color = gNode.color || getNodeColor(gNode);

      // Function nodes are smaller than binary nodes
      const isFunc = gNode.type === "function";
      const baseSize = isFunc ? FUNC_NODE_SIZE : NODE_BASE_SIZE;
      const size = highlighted ? baseSize * 1.25 : baseSize;

      ctx.save();

      // ── Glow / selection ring ──
      if (highlighted) {
        ctx.shadowColor = color;
        ctx.shadowBlur = 15;
        ctx.beginPath();
        ctx.arc(gNode.x, gNode.y, size + 4, 0, Math.PI * 2);
        ctx.strokeStyle = "rgba(0,0,0,0.25)";
        ctx.lineWidth = 2;
        ctx.stroke();
        ctx.shadowBlur = 0;
      }

      // ── Draw node icon ──
      ctx.fillStyle = color;
      ctx.strokeStyle = "rgba(0,0,0,0.1)";
      ctx.lineWidth = 1;

      if (gNode.type === "function") {
        drawFunctionIcon(ctx, gNode.x, gNode.y, size);
      } else if (gNode.binaryType === "exe") {
        drawComputerIcon(ctx, gNode.x, gNode.y, size);
      } else if (gNode.binaryType === "sys") {
        drawDriverIcon(ctx, gNode.x, gNode.y, size);
      } else {
        drawDllIcon(ctx, gNode.x, gNode.y, size);
      }

      ctx.restore();

      // ── Label ──
      // Function labels hidden unless zoomed in or hovered/selected
      const showLabel = highlighted || (isFunc ? globalScale > 1.2 : globalScale > 0.5);
      if (showLabel) {
        const fontSize = highlighted ? 11 : Math.min(10, Math.max(8, 10 / globalScale * 0.7));
        ctx.font = `${highlighted ? "600 " : ""}${fontSize}px 'Segoe UI', system-ui, sans-serif`;
        ctx.textAlign = "center";
        ctx.textBaseline = "top";

        const labelY = gNode.y + size + 4;
        const textWidth = ctx.measureText(label).width;

        // Label background pill
        const px = 4, py = 1.5;
        ctx.fillStyle = highlighted ? "rgba(255,255,255,0.95)" : "rgba(255,255,255,0.8)";
        ctx.beginPath();
        ctx.roundRect(
          gNode.x - textWidth / 2 - px,
          labelY - py,
          textWidth + px * 2,
          fontSize + py * 2,
          3
        );
        ctx.fill();
        // Subtle border
        ctx.strokeStyle = "rgba(0,0,0,0.1)";
        ctx.lineWidth = 0.5;
        ctx.stroke();

        // Label text
        ctx.fillStyle = highlighted ? "#111" : "rgba(0,0,0,0.7)";
        ctx.fillText(label, gNode.x, labelY);

        // Type badge for highlighted
        if (highlighted && gNode.binaryType) {
          const badgeText = gNode.binaryType.toUpperCase();
          ctx.font = `600 ${fontSize * 0.7}px 'Segoe UI', system-ui, sans-serif`;
          const badgeW = ctx.measureText(badgeText).width;
          const badgeY = labelY + fontSize + py * 2 + 2;
          ctx.fillStyle = color;
          ctx.globalAlpha = 0.9;
          ctx.beginPath();
          ctx.roundRect(gNode.x - badgeW / 2 - 3, badgeY - 1, badgeW + 6, fontSize * 0.7 + 3, 2);
          ctx.fill();
          ctx.globalAlpha = 1;
          ctx.fillStyle = "#fff";
          ctx.textBaseline = "top";
          ctx.fillText(badgeText, gNode.x, badgeY);
        }
      }
    },
    [selectedNode, hoveredNode]
  );

  const paintLink = useCallback(
    (link: any, ctx: CanvasRenderingContext2D) => { // eslint-disable-line @typescript-eslint/no-explicit-any
      const start = link.source;
      const end = link.target;
      if (!start || !end || typeof start.x !== "number") return;

      const isExport = link.type === "exports";

      // Curved edge (quadratic bezier) like BloodHound
      const dx = end.x - start.x;
      const dy = end.y - start.y;
      const len = Math.sqrt(dx * dx + dy * dy);
      if (len < 1) return;

      // Offset control point perpendicular for curvature
      const curvature = 0.15;
      const mx = (start.x + end.x) / 2;
      const my = (start.y + end.y) / 2;
      const nx = -dy / len; // perpendicular normal
      const ny = dx / len;
      const cpx = mx + nx * len * curvature;
      const cpy = my + ny * len * curvature;

      // Edge line
      ctx.beginPath();
      ctx.moveTo(start.x, start.y);
      ctx.quadraticCurveTo(cpx, cpy, end.x, end.y);
      ctx.strokeStyle = isExport ? "rgba(217, 119, 6, 0.45)" : "rgba(59, 130, 246, 0.25)";
      ctx.lineWidth = isExport ? 1.5 : 1;
      ctx.stroke();

      // Arrowhead at 75% along the curve
      const t = 0.75;
      const t1 = 1 - t;
      // Point on quadratic bezier
      const ax = t1 * t1 * start.x + 2 * t1 * t * cpx + t * t * end.x;
      const ay = t1 * t1 * start.y + 2 * t1 * t * cpy + t * t * end.y;
      // Tangent
      const tdx = 2 * t1 * (cpx - start.x) + 2 * t * (end.x - cpx);
      const tdy = 2 * t1 * (cpy - start.y) + 2 * t * (end.y - cpy);
      const tLen = Math.sqrt(tdx * tdx + tdy * tdy);
      if (tLen < 0.01) return;
      const ux = tdx / tLen;
      const uy = tdy / tLen;

      const arrowSize = 5;
      ctx.beginPath();
      ctx.moveTo(ax + ux * arrowSize, ay + uy * arrowSize);
      ctx.lineTo(ax - ux * arrowSize * 0.5 + uy * arrowSize * 0.5, ay - uy * arrowSize * 0.5 - ux * arrowSize * 0.5);
      ctx.lineTo(ax - ux * arrowSize * 0.5 - uy * arrowSize * 0.5, ay - uy * arrowSize * 0.5 + ux * arrowSize * 0.5);
      ctx.closePath();
      ctx.fillStyle = isExport ? "rgba(217, 119, 6, 0.6)" : "rgba(59, 130, 246, 0.4)";
      ctx.fill();
    },
    []
  );

  if (graphData.nodes.length === 0) {
    return (
      <div ref={containerRef} className="flex-1 flex items-center justify-center bg-slate-50">
        <div className="text-center text-muted-foreground">
          <div className="text-6xl mb-4 opacity-30">🔍</div>
          <p className="text-lg">No data to display</p>
          <p className="text-sm mt-2">Run a query to see the graph</p>
        </div>
      </div>
    );
  }

  return (
    <div ref={containerRef} className="flex-1 relative bg-slate-50 cursor-grab active:cursor-grabbing">
      <ForceGraph2D
        ref={fgRef}
        graphData={graphData as any} // eslint-disable-line @typescript-eslint/no-explicit-any
        width={dimensions.width}
        height={dimensions.height}
        nodeCanvasObject={paintNode}
        nodeCanvasObjectMode={() => "replace"}
        linkCanvasObject={paintLink}
        linkCanvasObjectMode={() => "replace"}
        onNodeClick={handleNodeClick}
        onNodeDragEnd={handleNodeDragEnd}
        onNodeRightClick={handleNodeRightClick}
        onNodeHover={(node: any) => setHoveredNode(node?.id || null)} // eslint-disable-line @typescript-eslint/no-explicit-any
        onEngineStop={handleEngineStop}
        nodeLabel={() => ""} // We handle labels in canvas
        backgroundColor="#f8fafc"
        cooldownTicks={200}
        d3AlphaDecay={0.02}
        d3VelocityDecay={0.3}
        warmupTicks={30}
        enableNodeDrag={true}
        enableZoomInteraction={true}
        enablePanInteraction={true}
        minZoom={0.1}
        maxZoom={10}
        nodePointerAreaPaint={(node: any, color: string, ctx: CanvasRenderingContext2D) => { // eslint-disable-line @typescript-eslint/no-explicit-any
          // Hit area proportional to visual size — avoids overlap blocking
          const isFunc = (node as any).type === "function";
          const r = isFunc ? 12 : 18;
          ctx.fillStyle = color;
          ctx.beginPath();
          ctx.arc(node.x, node.y, r, 0, Math.PI * 2);
          ctx.fill();
        }}
      />

      {/* Legend */}
      <div className="absolute bottom-2 left-2 sm:bottom-4 sm:left-4 z-10 bg-white/90 border border-border rounded-lg p-2.5 sm:p-3 text-xs text-foreground backdrop-blur-sm shadow-sm pointer-events-auto">
        <div className="font-semibold mb-2 text-foreground">Legend</div>
        <div className="flex flex-col gap-1.5 sm:gap-2">
          <div className="flex items-center gap-2">
            <div className="w-4 h-3 bg-[#ef4444] rounded-[2px]" /> <span>EXE</span>
          </div>
          <div className="flex items-center gap-2">
            <svg width="14" height="14" viewBox="0 0 16 16"><circle cx="8" cy="8" r="6" fill="#3b82f6" stroke="#00000015" strokeWidth="1"/></svg> <span>DLL</span>
          </div>
          <div className="flex items-center gap-2">
            <div className="w-3.5 h-3.5 bg-[#8b5cf6] rounded-[2px]" /> <span>SYS</span>
          </div>
          <div className="flex items-center gap-2">
            <svg width="14" height="14" viewBox="0 0 16 16"><polygon points="8,2 14,8 8,14 2,8" fill="#f59e0b" stroke="#00000015" strokeWidth="0.5"/></svg> <span>Function</span>
          </div>
          <div className="border-t my-0.5" />
          <div className="flex items-center gap-2">
            <div className="w-5 h-0.5 bg-blue-500/40 rounded" /> <span>imports</span>
          </div>
          <div className="flex items-center gap-2">
            <div className="w-5 h-0.5 bg-amber-500/50 rounded" /> <span>exports</span>
          </div>
        </div>
      </div>

      {/* Stats overlay */}
      <div className="absolute top-2 right-2 sm:top-4 sm:right-4 z-10 bg-white/90 border border-border rounded-lg px-3 py-1.5 text-xs text-foreground backdrop-blur-sm shadow-sm pointer-events-auto">
        <span className="font-semibold">{graphData.nodes.length}</span> nodes ·{" "}
        <span className="font-semibold">{graphData.links.length}</span> edges
      </div>

      {/* Zoom controls */}
      <div className="absolute bottom-2 right-2 sm:bottom-4 sm:right-4 z-10 flex flex-col gap-1 pointer-events-auto">
        <button
          onClick={() => fgRef.current?.zoomToFit(400, 60)}
          className="flex items-center justify-center w-8 h-8 rounded-lg bg-white/90 border border-border shadow-sm backdrop-blur-sm text-foreground hover:bg-accent transition-colors"
          title="Recenter"
        >
          <Locate className="w-4 h-4" />
        </button>
        <button
          onClick={() => {
            const fg = fgRef.current;
            if (fg) fg.zoom(fg.zoom() * 1.5, 300);
          }}
          className="flex items-center justify-center w-8 h-8 rounded-lg bg-white/90 border border-border shadow-sm backdrop-blur-sm text-foreground hover:bg-accent transition-colors"
          title="Zoom in"
        >
          <ZoomIn className="w-4 h-4" />
        </button>
        <button
          onClick={() => {
            const fg = fgRef.current;
            if (fg) fg.zoom(fg.zoom() / 1.5, 300);
          }}
          className="flex items-center justify-center w-8 h-8 rounded-lg bg-white/90 border border-border shadow-sm backdrop-blur-sm text-foreground hover:bg-accent transition-colors"
          title="Zoom out"
        >
          <ZoomOut className="w-4 h-4" />
        </button>
        <div className="text-[9px] text-muted-foreground/50 text-center select-none mt-0.5 leading-tight">
          Drag to pin<br />Right-click unpin
        </div>
      </div>
    </div>
  );
}
