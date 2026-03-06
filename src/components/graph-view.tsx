"use client";

import { useWinGraphStore } from "@/lib/store";
import { getNodeColor } from "@/lib/query-engine";
import { GraphNode } from "@/lib/types";
import { useRef, useEffect, useState, useCallback } from "react";
import { Locate, ZoomIn, ZoomOut, Plus, ChevronsRight, PanelRightOpen, PanelRightClose, Download, Upload, Pin, PinOff, Search, X, Camera, ChevronDown, ChevronUp } from "lucide-react";
import * as d3 from "d3";

// ── Simulation types ──────────────────────────────────────────────────────────

interface SimNode extends d3.SimulationNodeDatum {
  id: string;
  name: string;
  type: "binary" | "function";
  binaryType?: "exe" | "dll" | "sys" | "ocx" | "other";
  val?: number;
  color?: string;
  exports?: number;
  imports?: number;
  x: number;
  y: number;
  fx?: number | null;
  fy?: number | null;
}

interface SimLink extends d3.SimulationLinkDatum<SimNode> {
  type: "imports" | "exports";
  functions?: string[];
  label?: string;
}

// ── BloodHound-style node drawing ────────────────────────────────────────────
// Clean flat circles with small type icons inside.

const NODE_RADIUS = 18;
const FUNC_RADIUS = 12;

/** Pre-computed icon for each binary type — avoid switch in hot loop */
const ICON_MAP: Record<string, string> = {
  exe: "E", dll: "D", sys: "S", ocx: "O", other: "B", function: "f",
};

/** BloodHound-style: flat circle with a 1-2 char icon centred inside */
function drawBHNode(
  ctx: CanvasRenderingContext2D,
  node: SimNode,
  r: number,
  color: string,
  highlighted: boolean,
  isNeighbor: boolean,
) {
  // Outer glow for selected / hovered
  if (highlighted) {
    ctx.save();
    ctx.shadowColor = color;
    ctx.shadowBlur = 18;
    ctx.beginPath();
    ctx.arc(node.x, node.y, r + 3, 0, Math.PI * 2);
    ctx.strokeStyle = "rgba(255,255,255,0.5)";
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.restore();
  } else if (isNeighbor) {
    ctx.save();
    ctx.shadowColor = color;
    ctx.shadowBlur = 8;
    ctx.beginPath();
    ctx.arc(node.x, node.y, r + 2, 0, Math.PI * 2);
    ctx.strokeStyle = "rgba(255,255,255,0.25)";
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.restore();
  }

  // Main circle
  ctx.beginPath();
  ctx.arc(node.x, node.y, r, 0, Math.PI * 2);
  ctx.fillStyle = color;
  ctx.fill();
  ctx.strokeStyle = "rgba(255,255,255,0.20)";
  ctx.lineWidth = 1.2;
  ctx.stroke();

  // Icon text inside
  ctx.fillStyle = "#fff";
  const isFunc = node.type === "function";
  const fs = isFunc ? r * 0.9 : r * 0.75;
  ctx.font = `bold ${fs}px 'Segoe UI', system-ui, sans-serif`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  const icon = isFunc ? "f" : (ICON_MAP[node.binaryType || "other"] || "B");
  ctx.fillText(icon, node.x, node.y + 1);
}

// ── Component ─────────────────────────────────────────────────────────────────

export default function GraphView() {
  const { graphData, setSelectedNode, selectedNode, fullGraphData, canExpand, expandGraph, showAll, visibleCount, expandNodeImports, expandNodeExports, pinnedNodes } = useWinGraphStore();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);

  // Stable refs for draw / interaction closures (avoid stale closures)
  const simulationRef = useRef<d3.Simulation<SimNode, SimLink> | null>(null);
  const transformRef = useRef<d3.ZoomTransform>(d3.zoomIdentity);
  const nodesRef = useRef<SimNode[]>([]);
  const linksRef = useRef<SimLink[]>([]);
  const hoveredIdRef = useRef<string | null>(null);
  const selectedIdRef = useRef<string | null>(null);
  const zoomBehaviorRef = useRef<d3.ZoomBehavior<HTMLCanvasElement, unknown> | null>(null);
  const canvasSelRef = useRef<d3.Selection<HTMLCanvasElement, unknown, null, undefined> | null>(null);
  const dimensionsRef = useRef({ width: 800, height: 600 });
  const quadtreeRef = useRef<d3.Quadtree<SimNode> | null>(null);
  const drawRafRef = useRef<number>(0);
  /** Survives cleanup so the next effect can detect expand vs fresh query */
  const prevNodePositionsRef = useRef<Map<string, { x: number; y: number; fx?: number | null; fy?: number | null }>>(new Map());
  /** Pre-computed adjacency: nodeId → Set<nodeId> for O(1) neighbor lookup */
  const adjMapRef = useRef<Map<string, Set<string>>>(new Map());
  /** Edge weight cache: "srcId\0tgtId" → function count — used for edge thickness */
  const edgeWeightRef = useRef<Map<string, number>>(new Map());
  /** Tick counter for throttled quadtree rebuild */
  const tickCountRef = useRef(0);
  /** Hovered link index for edge tooltip */
  const hoveredLinkRef = useRef<number>(-1);
  /** Off-screen canvas for double-buffering */
  const offscreenRef = useRef<HTMLCanvasElement | null>(null);
  /** Dirty flag — only draw when something changed */
  const needsDrawRef = useRef(true);
  /** Set of pinned node ids for draw-time indicators */
  const pinnedSetRef = useRef<Set<string>>(new Set());
  /** Set of graph-search matching node ids for highlight rings */
  const graphSearchMatchRef = useRef<Set<string>>(new Set());
  /** Ping animation phase: 0→1 cycling, used for pinned node ring */
  const pingPhaseRef = useRef(0);
  const pingRafRef = useRef<number>(0);
  const pingPrevTimeRef = useRef(0);

  const [dimensions, setDimensions] = useState({ width: 800, height: 600 });
  const [ctxMenu, setCtxMenu] = useState<{ x: number; y: number; nodeId: string; nodeName: string; isPinned: boolean } | null>(null);
  const [edgeTooltip, setEdgeTooltip] = useState<{ x: number; y: number; text: string } | null>(null);
  const [graphSearchTerm, setGraphSearchTerm] = useState("");
  const [graphSearchCount, setGraphSearchCount] = useState(0);
  const [graphSearchResults, setGraphSearchResults] = useState<{ id: string; name: string; type: string; binaryType?: string }[]>([]);
  const [legendOpen, setLegendOpen] = useState(true);
  const graphSearchInputRef = useRef<HTMLInputElement>(null);

  // Sync state → refs
  selectedIdRef.current = selectedNode;
  dimensionsRef.current = dimensions;
  pinnedSetRef.current = new Set(pinnedNodes);

  // ── Resize observer ─────────────────────────────────────────────────────────

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const update = () =>
      setDimensions({ width: el.offsetWidth, height: el.offsetHeight });
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // ── Canvas physical sizing (retina-aware) + off-screen canvas ───────────────

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = dimensions.width * dpr;
    canvas.height = dimensions.height * dpr;

    // Create / resize off-screen canvas for double-buffering
    if (!offscreenRef.current) {
      offscreenRef.current = document.createElement("canvas");
    }
    offscreenRef.current.width = canvas.width;
    offscreenRef.current.height = canvas.height;
    needsDrawRef.current = true;
  }, [dimensions]);

  // ── Hit detection via quadtree (O(log n)) ────────────────────────────────

  const findNodeAt = useCallback((sx: number, sy: number): SimNode | null => {
    const qt = quadtreeRef.current;
    if (!qt) return null;
    const searchRadius = 20;
    let best: SimNode | null = null;
    let bestDist = searchRadius * searchRadius;
    qt.visit((quad, x0, y0, x1, y1) => {
      // Skip this quadrant if it's too far away
      const cx = Math.max(x0, Math.min(sx, x1));
      const cy = Math.max(y0, Math.min(sy, y1));
      const dd = (sx - cx) * (sx - cx) + (sy - cy) * (sy - cy);
      if (dd > bestDist + searchRadius * searchRadius) return true;

      if (!("length" in quad)) {
        // Leaf — check data
        let leaf: d3.QuadtreeLeaf<SimNode> | undefined = quad as d3.QuadtreeLeaf<SimNode>;
        while (leaf) {
          const n = leaf.data;
          const r = n.type === "function" ? 12 : 18;
          const dx = sx - n.x;
          const dy = sy - n.y;
          const d2 = dx * dx + dy * dy;
          if (d2 < r * r && d2 < bestDist) {
            best = n;
            bestDist = d2;
          }
          leaf = leaf.next;
        }
      }
      return false;
    });
    return best;
  }, []);

  // ── Draw (BloodHound style — double-buffered, batched, O(1) neighbor lookup) ─

  const draw = useCallback(() => {
    const canvas = canvasRef.current;
    const offscreen = offscreenRef.current;
    if (!canvas || !offscreen) return;
    const ctx = offscreen.getContext("2d");
    if (!ctx) return;

    const dpr = window.devicePixelRatio || 1;
    const w = offscreen.width / dpr;
    const h = offscreen.height / dpr;

    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    // Background
    ctx.fillStyle = "#0f1117";
    ctx.fillRect(0, 0, w, h);

    const tf = transformRef.current;
    ctx.translate(tf.x, tf.y);
    ctx.scale(tf.k, tf.k);

    const links = linksRef.current;
    const nodes = nodesRef.current;
    const selId = selectedIdRef.current;
    const hovId = hoveredIdRef.current;
    const k = tf.k;

    // ── Neighbor set for selection highlighting (O(1) via adjacency map) ────
    const hasSelection = !!selId;
    const neighborSet = new Set<string>();
    const relatedLinkIndices = new Set<number>();
    if (hasSelection) {
      neighborSet.add(selId);
      const adj = adjMapRef.current.get(selId);
      if (adj) for (const nid of adj) neighborSet.add(nid);
      // Mark related link indices
      for (let i = 0; i < links.length; i++) {
        const src = (links[i].source as SimNode).id ?? links[i].source;
        const tgt = (links[i].target as SimNode).id ?? links[i].target;
        if (src === selId || tgt === selId) relatedLinkIndices.add(i);
      }
    }

    // ── Viewport bounds for culling ─────────────────────────────────────────
    const margin = 80 / k;
    const vx0 = -tf.x / k - margin;
    const vy0 = -tf.y / k - margin;
    const vx1 = (w - tf.x) / k + margin;
    const vy1 = (h - tf.y) / k + margin;
    const inView = (x: number, y: number) =>
      x >= vx0 && x <= vx1 && y >= vy0 && y <= vy1;

    // LOD
    const showLabels = k > 0.35;
    const showFuncLabels = k > 0.8;
    const showArrows = k > 0.2;

    // ── Edges (batched by style: dimmed → normal imports → normal exports → related) ─

    // Separate links into buckets to minimize ctx state changes
    const dimmedLinks: number[] = [];
    const normalImports: number[] = [];
    const normalExports: number[] = [];
    const relatedImports: number[] = [];
    const relatedExports: number[] = [];

    for (let li = 0; li < links.length; li++) {
      const link = links[li];
      const src = link.source as SimNode;
      const tgt = link.target as SimNode;
      if (!src || !tgt || typeof src.x !== "number" || typeof tgt.x !== "number") continue;
      if (!inView(src.x, src.y) && !inView(tgt.x, tgt.y)) continue;

      const isRelated = hasSelection && relatedLinkIndices.has(li);
      const isDimmed = hasSelection && !isRelated;
      const isExp = link.type === "exports";

      if (isDimmed) dimmedLinks.push(li);
      else if (isRelated) (isExp ? relatedExports : relatedImports).push(li);
      else (isExp ? normalExports : normalImports).push(li);
    }

    // Helper to draw a batch of edges with one style
    const drawEdgeBatch = (indices: number[], strokeStyle: string, lineWidth: number, arrowFill: string) => {
      if (indices.length === 0) return;
      ctx.strokeStyle = strokeStyle;
      ctx.lineWidth = lineWidth;

      for (const li of indices) {
        const link = links[li];
        const src = link.source as SimNode;
        const tgt = link.target as SimNode;
        const dx = tgt.x - src.x;
        const dy = tgt.y - src.y;
        const len = Math.sqrt(dx * dx + dy * dy);
        if (len < 1) continue;
        const ux = dx / len;
        const uy = dy / len;

        const srcR = src.type === "function" ? FUNC_RADIUS : NODE_RADIUS;
        const tgtR = tgt.type === "function" ? FUNC_RADIUS : NODE_RADIUS;
        const sx = src.x + ux * srcR;
        const sy = src.y + uy * srcR;
        const ex = tgt.x - ux * (tgtR + 6);
        const ey = tgt.y - uy * (tgtR + 6);

        // Edge thickness by weight (function count)
        const wKey = `${src.id}\0${tgt.id}`;
        const weight = edgeWeightRef.current.get(wKey) || 1;
        const wLine = lineWidth + Math.min(weight * 0.15, 2);
        if (wLine !== lineWidth) ctx.lineWidth = wLine;

        ctx.beginPath();
        ctx.moveTo(sx, sy);
        ctx.lineTo(ex, ey);
        ctx.stroke();

        if (wLine !== lineWidth) ctx.lineWidth = lineWidth;

        // Arrowhead
        if (showArrows && arrowFill) {
          const arrW = 4;
          const arrH = 7;
          ctx.beginPath();
          ctx.moveTo(ex + ux * arrH, ey + uy * arrH);
          ctx.lineTo(ex - uy * arrW, ey + ux * arrW);
          ctx.lineTo(ex + uy * arrW, ey - ux * arrW);
          ctx.closePath();
          ctx.fillStyle = arrowFill;
          ctx.fill();
        }
      }
    };

    // Draw edges in batches — fewest state changes possible
    drawEdgeBatch(dimmedLinks, "rgba(255,255,255,0.06)", 0.5, "");
    drawEdgeBatch(normalImports, "rgba(96,165,250,0.2)", 1, "rgba(96,165,250,0.35)");
    drawEdgeBatch(normalExports, "rgba(217,119,6,0.35)", 1, "rgba(217,119,6,0.5)");
    drawEdgeBatch(relatedImports, "rgba(96,165,250,0.8)", 2, "rgba(96,165,250,0.85)");
    drawEdgeBatch(relatedExports, "rgba(245,158,11,0.85)", 2, "rgba(245,158,11,0.9)");

    // ── Nodes (batched: dimmed first, then normal, then highlighted) ─────────

    const normalNodes: SimNode[] = [];
    const highlightedNodes: SimNode[] = [];

    for (const node of nodes) {
      if (!inView(node.x, node.y)) continue;
      const isSel = selId === node.id;
      const isHov = hovId === node.id;
      const isNeighbor = hasSelection && neighborSet.has(node.id);
      const isDimmed = hasSelection && !isNeighbor;

      if (isDimmed) {
        // Draw dimmed nodes inline to avoid extra pass
        ctx.save();
        ctx.globalAlpha = 0.25;
        const color = node.color || getNodeColor(node as GraphNode);
        const r = node.type === "function" ? FUNC_RADIUS : NODE_RADIUS;
        drawBHNode(ctx, node, r, color, false, false);
        ctx.restore();
      } else if (isSel || isHov) {
        highlightedNodes.push(node);
      } else {
        normalNodes.push(node);
      }
    }

    // Normal nodes
    for (const node of normalNodes) {
      const color = node.color || getNodeColor(node as GraphNode);
      const isNeighbor = hasSelection && neighborSet.has(node.id);
      const r = node.type === "function" ? FUNC_RADIUS : NODE_RADIUS;
      drawBHNode(ctx, node, r, color, false, isNeighbor);
    }

    // Highlighted nodes on top
    for (const node of highlightedNodes) {
      const color = node.color || getNodeColor(node as GraphNode);
      const r = node.type === "function" ? FUNC_RADIUS : NODE_RADIUS;
      drawBHNode(ctx, node, r * 1.15, color, true, false);
    }

    // ── Search-match highlight rings ────────────────────────────────────────
    const searchMatches = graphSearchMatchRef.current;
    if (searchMatches.size > 0) {
      for (const node of [...normalNodes, ...highlightedNodes]) {
        if (!searchMatches.has(node.id)) continue;
        const r = (node.type === "function" ? FUNC_RADIUS : NODE_RADIUS) + 4;
        ctx.save();
        ctx.shadowColor = "#facc15";
        ctx.shadowBlur = 12;
        ctx.beginPath();
        ctx.arc(node.x, node.y, r, 0, Math.PI * 2);
        ctx.strokeStyle = "#facc15";
        ctx.lineWidth = 2.5;
        ctx.stroke();
        ctx.restore();
      }
    }

    // ── Ping animation on pinned nodes ───────────────────────────────────────
    const pinnedSet = pinnedSetRef.current;
    if (pinnedSet.size > 0) {
      const phase = pingPhaseRef.current; // 0→1
      const allVisible = [...normalNodes, ...highlightedNodes];
      for (const node of allVisible) {
        if (!pinnedSet.has(node.id)) continue;
        const baseR = node.type === "function" ? FUNC_RADIUS : NODE_RADIUS;
        const color = node.color || getNodeColor(node as GraphNode);

        // Expanding ring (ping effect)
        const pingR = baseR + 4 + phase * 18;
        const pingAlpha = 0.7 * (1 - phase);
        ctx.save();
        ctx.beginPath();
        ctx.arc(node.x, node.y, pingR, 0, Math.PI * 2);
        ctx.strokeStyle = color;
        ctx.globalAlpha = pingAlpha;
        ctx.lineWidth = 2;
        ctx.stroke();
        ctx.restore();

        // Static inner ring (always visible)
        ctx.save();
        ctx.beginPath();
        ctx.arc(node.x, node.y, baseR + 4, 0, Math.PI * 2);
        ctx.strokeStyle = color;
        ctx.globalAlpha = 0.5;
        ctx.lineWidth = 1.5;
        ctx.stroke();
        ctx.restore();
      }
    }

    // ── Labels (only for visible, non-dimmed nodes) ─────────────────────────
    const labelNodes = [...normalNodes, ...highlightedNodes];
    for (const node of labelNodes) {
      const isSel = selId === node.id;
      const isHov = hovId === node.id;
      const highlighted = isSel || isHov;
      const isNeighbor = hasSelection && neighborSet.has(node.id);
      const isFunc = node.type === "function";
      const r = isFunc ? FUNC_RADIUS : NODE_RADIUS;
      const rr = highlighted ? r * 1.15 : r;
      const color = node.color || getNodeColor(node as GraphNode);

      const wantLabel = highlighted || isNeighbor || (isFunc ? showFuncLabels : showLabels);
      if (!wantLabel) continue;

      const fs = highlighted ? 11 : 9;
      ctx.font = `${highlighted ? "600 " : ""}${fs}px 'Segoe UI', system-ui, sans-serif`;
      ctx.textAlign = "center";
      ctx.textBaseline = "top";

      const ly = node.y + rr + 5;
      const label = node.name;

      // Text shadow for readability
      ctx.fillStyle = "rgba(0,0,0,0.7)";
      ctx.fillText(label, node.x + 1, ly + 1);
      ctx.fillStyle = highlighted ? "#ffffff" : "rgba(255,255,255,0.8)";
      ctx.fillText(label, node.x, ly);

      // Type badge for highlighted
      if (highlighted && node.binaryType) {
        const bt = node.binaryType.toUpperCase();
        ctx.font = `600 ${fs * 0.7}px 'Segoe UI', system-ui, sans-serif`;
        const bw = ctx.measureText(bt).width;
        const by = ly + fs + 3;
        ctx.fillStyle = color;
        ctx.globalAlpha = 0.85;
        ctx.beginPath();
        ctx.roundRect(node.x - bw / 2 - 3, by - 1, bw + 6, fs * 0.7 + 3, 2);
        ctx.fill();
        ctx.globalAlpha = 1;
        ctx.fillStyle = "#fff";
        ctx.fillText(bt, node.x, by);
      }
    }

    // ── Edge tooltip highlight ───────────────────────────────────────────────
    const hli = hoveredLinkRef.current;
    if (hli >= 0 && hli < links.length) {
      const link = links[hli];
      const src = link.source as SimNode;
      const tgt = link.target as SimNode;
      if (src && tgt && typeof src.x === "number") {
        const dx = tgt.x - src.x;
        const dy = tgt.y - src.y;
        const len = Math.sqrt(dx * dx + dy * dy);
        if (len > 1) {
          const ux = dx / len;
          const uy = dy / len;
          const srcR = src.type === "function" ? FUNC_RADIUS : NODE_RADIUS;
          const tgtR = tgt.type === "function" ? FUNC_RADIUS : NODE_RADIUS;
          ctx.beginPath();
          ctx.moveTo(src.x + ux * srcR, src.y + uy * srcR);
          ctx.lineTo(tgt.x - ux * (tgtR + 6), tgt.y - uy * (tgtR + 6));
          ctx.strokeStyle = "#fff";
          ctx.lineWidth = 2.5;
          ctx.stroke();
        }
      }
    }

    ctx.restore();

    // ── Blit off-screen → on-screen (single
    //    drawImage is faster than re-rendering) ──
    const mainCtx = canvas.getContext("2d");
    if (mainCtx) {
      mainCtx.clearRect(0, 0, canvas.width, canvas.height);
      mainCtx.drawImage(offscreen, 0, 0);
    }
    needsDrawRef.current = false;
  }, []);

  // ── Zoom-to-node helper ────────────────────────────────────────────────────

  const zoomToNode = useCallback((nodeId: string) => {
    const nodes = nodesRef.current;
    const zoom = zoomBehaviorRef.current;
    const sel = canvasSelRef.current;
    if (!zoom || !sel) return;
    const node = nodes.find(n => n.id === nodeId);
    if (!node) return;
    const dims = dimensionsRef.current;
    const scale = 1.8;
    const target = d3.zoomIdentity
      .translate(dims.width / 2, dims.height / 2)
      .scale(scale)
      .translate(-node.x, -node.y);
    (sel.transition().duration(500) as unknown as d3.Selection<HTMLCanvasElement, unknown, null, undefined>).call(
      zoom.transform,
      target
    );
    setSelectedNode(node.id);
  }, [setSelectedNode]);

  // ── Zoom-to-fit helper ──────────────────────────────────────────────────────

  const zoomToFit = useCallback((duration = 400, padding = 40) => {
    const nodes = nodesRef.current;
    const zoom = zoomBehaviorRef.current;
    const sel = canvasSelRef.current;
    if (!nodes.length || !zoom || !sel) return;

    const dims = dimensionsRef.current;
    let x0 = Infinity;
    let y0 = Infinity;
    let x1 = -Infinity;
    let y1 = -Infinity;
    for (const n of nodes) {
      if (n.x < x0) x0 = n.x;
      if (n.y < y0) y0 = n.y;
      if (n.x > x1) x1 = n.x;
      if (n.y > y1) y1 = n.y;
    }

    const gw = (x1 - x0) || 1;
    const gh = (y1 - y0) || 1;
    const scale = Math.min(
      dims.width / (gw + padding * 2),
      dims.height / (gh + padding * 2),
      2
    );
    const cx = (x0 + x1) / 2;
    const cy = (y0 + y1) / 2;

    const target = d3.zoomIdentity
      .translate(dims.width / 2, dims.height / 2)
      .scale(scale)
      .translate(-cx, -cy);

    if (duration > 0) {
      (sel.transition().duration(duration) as unknown as d3.Selection<HTMLCanvasElement, unknown, null, undefined>).call(
        zoom.transform,
        target
      );
    } else {
      sel.call(zoom.transform, target);
    }
  }, []);

  // ── Simulation & all interactions ───────────────────────────────────────────

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || graphData.nodes.length === 0) {
      // Cancel any pending animation frame
      cancelAnimationFrame(drawRafRef.current);
      drawRafRef.current = 0;
      // Stop any running simulation
      simulationRef.current?.stop();
      simulationRef.current = null;
      // Clear all data refs
      nodesRef.current = [];
      linksRef.current = [];
      quadtreeRef.current = null;
      adjMapRef.current = new Map();
      edgeWeightRef.current = new Map();
      hoveredIdRef.current = null;
      hoveredLinkRef.current = -1;
      // Clear zoom / selection refs
      zoomBehaviorRef.current = null;
      canvasSelRef.current = null;
      transformRef.current = d3.zoomIdentity;
      // Clear saved positions so next query is treated as fresh
      prevNodePositionsRef.current = new Map();
      // Clear the canvas so no stale frame lingers
      if (canvas) {
        const ctx = canvas.getContext("2d");
        if (ctx) {
          const dpr = window.devicePixelRatio || 1;
          const w = canvas.width / dpr;
          const h = canvas.height / dpr;
          ctx.save();
          ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
          ctx.clearRect(0, 0, w, h);
          ctx.fillStyle = "#0f1117";
          ctx.fillRect(0, 0, w, h);
          ctx.restore();
        }
      }
      return;
    }

    const sel = d3.select(canvas);
    canvasSelRef.current = sel;

    // Detect expand vs fresh query using the saved positions ref
    const prevPositions = prevNodePositionsRef.current;
    const isExpand = prevPositions.size > 0 &&
      graphData.nodes.some((n) => prevPositions.has(n.id));

    // Reset hover state; only reset zoom transform for fresh queries
    hoveredIdRef.current = null;
    hoveredLinkRef.current = -1;
    if (!isExpand) {
      transformRef.current = d3.zoomIdentity;
    }

    // Build simulation data from store graphData
    const rawLinks = graphData.links.map((l) => ({
      source: l.source,
      target: l.target,
      type: l.type,
      functions: l.functions,
      label: l.label,
    }));

    // ── Pre-compute adjacency map + edge weight map ─────────────────────────
    const adjMap = new Map<string, Set<string>>();
    const edgeWeight = new Map<string, number>();
    for (const l of rawLinks) {
      const s = typeof l.source === "string" ? l.source : (l.source as SimNode).id;
      const t = typeof l.target === "string" ? l.target : (l.target as SimNode).id;
      if (!adjMap.has(s)) adjMap.set(s, new Set());
      if (!adjMap.has(t)) adjMap.set(t, new Set());
      adjMap.get(s)!.add(t);
      adjMap.get(t)!.add(s);
      edgeWeight.set(`${s}\0${t}`, l.functions?.length || 1);
    }
    adjMapRef.current = adjMap;
    edgeWeightRef.current = edgeWeight;

    // Build a quick lookup: for each new node, find a neighbor that already has a position
    const neighborPosMap = new Map<string, { x: number; y: number }>();
    if (isExpand) {
      for (const link of rawLinks) {
        const src = typeof link.source === "string" ? link.source : (link.source as SimNode).id;
        const tgt = typeof link.target === "string" ? link.target : (link.target as SimNode).id;
        if (prevPositions.has(src) && !prevPositions.has(tgt)) {
          const p = prevPositions.get(src)!;
          neighborPosMap.set(tgt, { x: p.x, y: p.y });
        }
        if (prevPositions.has(tgt) && !prevPositions.has(src)) {
          const p = prevPositions.get(tgt)!;
          neighborPosMap.set(src, { x: p.x, y: p.y });
        }
      }
    }

    // Collect IDs of brand-new nodes (not in prevPositions)
    const newNodeIds = new Set<string>();
    for (const n of graphData.nodes) {
      if (!prevPositions.has(n.id)) newNodeIds.add(n.id);
    }

    // BloodHound-style expand: place new nodes in a neat fan/arc OUTSIDE
    // the existing graph, radiating away from the parent node.
    const expandPlacement = new Map<string, { x: number; y: number }>();
    if (isExpand && newNodeIds.size > 0) {
      // Find the parent (existing node that connects to new nodes)
      const parentCandidates = new Map<string, number>();
      for (const link of rawLinks) {
        const src = typeof link.source === "string" ? link.source : (link.source as SimNode).id;
        const tgt = typeof link.target === "string" ? link.target : (link.target as SimNode).id;
        if (newNodeIds.has(tgt) && prevPositions.has(src)) {
          parentCandidates.set(src, (parentCandidates.get(src) || 0) + 1);
        }
        if (newNodeIds.has(src) && prevPositions.has(tgt)) {
          parentCandidates.set(tgt, (parentCandidates.get(tgt) || 0) + 1);
        }
      }

      // Pick the parent with most new connections
      let parentId = "";
      let maxConn = 0;
      for (const [id, cnt] of parentCandidates) {
        if (cnt > maxConn) { maxConn = cnt; parentId = id; }
      }

      if (parentId && prevPositions.has(parentId)) {
        const parentPos = prevPositions.get(parentId)!;

        // Compute center of mass of all existing nodes EXCLUDING the parent
        let cx = 0, cy = 0, total = 0;
        for (const [id, p] of prevPositions) {
          if (id === parentId) continue;
          cx += p.x; cy += p.y; total++;
        }

        let outX: number, outY: number;
        if (total > 0) {
          cx /= total;
          cy /= total;
          const dirX = parentPos.x - cx;
          const dirY = parentPos.y - cy;
          const dirLen = Math.sqrt(dirX * dirX + dirY * dirY);
          if (dirLen > 5) {
            outX = dirX / dirLen;
            outY = dirY / dirLen;
          } else {
            outX = 1;
            outY = 0;
            let bestCount = Infinity;
            for (let angle = 0; angle < Math.PI * 2; angle += Math.PI / 4) {
              const dx = Math.cos(angle);
              const dy = Math.sin(angle);
              let cnt = 0;
              for (const [id, p] of prevPositions) {
                if (id === parentId) continue;
                const rx = p.x - parentPos.x;
                const ry = p.y - parentPos.y;
                const dot = rx * dx + ry * dy;
                if (dot > 0) cnt++;
              }
              if (cnt < bestCount) {
                bestCount = cnt;
                outX = dx;
                outY = dy;
              }
            }
          }
        } else {
          outX = 1;
          outY = 0;
        }

        const fanCount = newNodeIds.size;
        const offsetDist = 200;
        const arcAngle = Math.min(fanCount * 0.06, 1.5) * Math.PI;
        const baseAngle = Math.atan2(outY, outX);

        let i = 0;
        for (const nid of newNodeIds) {
          const t = fanCount === 1 ? 0 : (i / (fanCount - 1)) - 0.5;
          const angle = baseAngle + t * arcAngle;
          const r = offsetDist + (i % 3) * 30;
          expandPlacement.set(nid, {
            x: parentPos.x + Math.cos(angle) * r,
            y: parentPos.y + Math.sin(angle) * r,
          });
          i++;
        }
      }
    }

    // Place nodes
    const nodes: SimNode[] = graphData.nodes.map((n) => {
      const prev = prevPositions.get(n.id);
      if (prev) {
        return { ...n, x: prev.x, y: prev.y, fx: prev.fx, fy: prev.fy };
      }
      const fanPos = expandPlacement.get(n.id);
      if (fanPos) {
        return { ...n, x: fanPos.x, y: fanPos.y };
      }
      const neighbor = neighborPosMap.get(n.id);
      const baseX = neighbor ? neighbor.x : 0;
      const baseY = neighbor ? neighbor.y : 0;
      return {
        ...n,
        x: baseX + (Math.random() - 0.5) * 120,
        y: baseY + (Math.random() - 0.5) * 120,
      };
    });
    const links: SimLink[] = rawLinks;
    nodesRef.current = nodes;
    linksRef.current = links;

    // Adaptive force parameters
    const count = nodes.length;

    // Build degree map
    const degreeMap = new Map<string, number>();
    for (const l of links) {
      const s = typeof l.source === "string" ? l.source : (l.source as SimNode).id;
      const t = typeof l.target === "string" ? l.target : (l.target as SimNode).id;
      degreeMap.set(s, (degreeMap.get(s) || 0) + 1);
      degreeMap.set(t, (degreeMap.get(t) || 0) + 1);
    }

    const charge =
      count > 2000 ? -250 : count > 500 ? -350 : count > 200 ? -500 : count > 50 ? -650 : -800;
    const dist =
      count > 2000 ? 65 : count > 500 ? 90 : count > 200 ? 115 : count > 50 ? 140 : 165;
    const alphaDecay =
      count > 2000 ? 0.04 : count > 500 ? 0.03 : count > 200 ? 0.018 : 0.012;
    const warmupTicks =
      count > 2000 ? 10 : count > 500 ? 20 : count > 200 ? 30 : 50;
    const collideIter =
      count > 2000 ? 1 : count > 500 ? 2 : 3;

    // Create d3 force simulation
    const sim = d3
      .forceSimulation<SimNode>(nodes)
      .force(
        "link",
        d3
          .forceLink<SimNode, SimLink>(links)
          .id((d) => d.id)
          .distance(dist)
          .strength((l) => {
            const s = (l.source as SimNode).id ?? (l.source as string);
            const t = (l.target as SimNode).id ?? (l.target as string);
            const ds = degreeMap.get(s) || 1;
            const dt = degreeMap.get(t) || 1;
            return 1 / Math.max(ds, dt);
          })
      )
      .force("charge", d3.forceManyBody().strength(charge))
      .force("center", d3.forceCenter(0, 0).strength(0.005))
      .force("x", d3.forceX<SimNode>(0).strength(0.02))
      .force("y", d3.forceY<SimNode>(0).strength(0.02))
      .force(
        "collide",
        d3
          .forceCollide<SimNode>()
          .radius((n) => (n.type === "function" ? FUNC_RADIUS + 14 : NODE_RADIUS + 20))
          .strength(1)
          .iterations(collideIter)
      );

    // Soft outward force for expanded nodes
    if (isExpand && expandPlacement.size > 0) {
      let expandParentNode: SimNode | null = null;
      const expandedNodeIds = new Set(expandPlacement.keys());

      const parentCandidates2 = new Map<string, number>();
      for (const link of links) {
        const src = typeof link.source === "object" ? (link.source as SimNode) : null;
        const tgt = typeof link.target === "object" ? (link.target as SimNode) : null;
        const srcId = src?.id ?? (link.source as string);
        const tgtId = tgt?.id ?? (link.target as string);
        if (expandedNodeIds.has(tgtId) && !expandedNodeIds.has(srcId)) {
          parentCandidates2.set(srcId, (parentCandidates2.get(srcId) || 0) + 1);
        }
        if (expandedNodeIds.has(srcId) && !expandedNodeIds.has(tgtId)) {
          parentCandidates2.set(tgtId, (parentCandidates2.get(tgtId) || 0) + 1);
        }
      }
      let bestParentId = "";
      let bestCount = 0;
      for (const [id, cnt] of parentCandidates2) {
        if (cnt > bestCount) { bestCount = cnt; bestParentId = id; }
      }
      expandParentNode = nodes.find(n => n.id === bestParentId) || null;

      const outwardDirs = new Map<string, { ux: number; uy: number }>();
      if (expandParentNode) {
        const px = expandParentNode.x;
        const py = expandParentNode.y;
        for (const [nid, pos] of expandPlacement) {
          const dx = pos.x - px;
          const dy = pos.y - py;
          const len = Math.sqrt(dx * dx + dy * dy) || 1;
          outwardDirs.set(nid, { ux: dx / len, uy: dy / len });
        }
      }

      sim.force("expandOutward", () => {
        if (!expandParentNode) return;
        const px = expandParentNode.x;
        const py = expandParentNode.y;
        const minDist = 100;

        for (const node of nodes) {
          const dir = outwardDirs.get(node.id);
          if (!dir) continue;

          const dx = node.x - px;
          const dy = node.y - py;
          const dist = Math.sqrt(dx * dx + dy * dy) || 1;

          if (dist < minDist) {
            const push = (minDist - dist) * 0.08;
            node.vx = (node.vx || 0) + dir.ux * push;
            node.vy = (node.vy || 0) + dir.uy * push;
          }

          const dot = dx * dir.ux + dy * dir.uy;
          if (dot < 30) {
            node.vx = (node.vx || 0) + dir.ux * 0.5;
            node.vy = (node.vy || 0) + dir.uy * 0.5;
          }
        }
      });
    }

    // ── Tick handler with throttled quadtree + auto-stop ────────────────────
    tickCountRef.current = 0;
    const QUADTREE_INTERVAL = 3; // Rebuild quadtree every N ticks (not every tick)

    sim
      .alphaDecay(alphaDecay)
      .velocityDecay(0.35)
      .on("tick", () => {
        tickCountRef.current++;

        // Throttled quadtree rebuild — only every N ticks during simulation
        if (tickCountRef.current % QUADTREE_INTERVAL === 0) {
          quadtreeRef.current = d3
            .quadtree<SimNode>()
            .x((d) => d.x)
            .y((d) => d.y)
            .addAll(nodes);
        }

        // Update adjacency map after d3 resolves link references
        if (tickCountRef.current === 1) {
          const am = new Map<string, Set<string>>();
          const ew = new Map<string, number>();
          for (const l of links) {
            const s = (l.source as SimNode).id;
            const t = (l.target as SimNode).id;
            if (!am.has(s)) am.set(s, new Set());
            if (!am.has(t)) am.set(t, new Set());
            am.get(s)!.add(t);
            am.get(t)!.add(s);
            ew.set(`${s}\0${t}`, (l as SimLink).functions?.length || 1);
          }
          adjMapRef.current = am;
          edgeWeightRef.current = ew;
        }

        // Coalesce to single RAF draw
        needsDrawRef.current = true;
        cancelAnimationFrame(drawRafRef.current);
        drawRafRef.current = requestAnimationFrame(draw);
      });

    // Auto-stop: when alpha drops below threshold, stop completely to free CPU
    sim.on("end.autostop", () => {
      // Final quadtree rebuild & draw
      quadtreeRef.current = d3
        .quadtree<SimNode>()
        .x((d) => d.x)
        .y((d) => d.y)
        .addAll(nodes);
      needsDrawRef.current = true;
      cancelAnimationFrame(drawRafRef.current);
      drawRafRef.current = requestAnimationFrame(draw);
    });

    simulationRef.current = sim;

    // Build initial quadtree
    quadtreeRef.current = d3
      .quadtree<SimNode>()
      .x((d) => d.x)
      .y((d) => d.y)
      .addAll(nodes);

    // Warmup ticks
    if (isExpand) {
      sim.alpha(0.3);
      for (let i = 0; i < 5; i++) sim.tick();
    } else {
      for (let i = 0; i < warmupTicks; i++) sim.tick();
    }

    // ── d3-zoom ─────────────────────────────────────────────────────────────

    const zoom = d3
      .zoom<HTMLCanvasElement, unknown>()
      .scaleExtent([0.1, 10])
      .filter((event: Event) => {
        if (event.type === "wheel" || event.type === "dblclick") return true;
        if (event.type === "mousedown") {
          const me = event as MouseEvent;
          if (me.button !== 0) return false;
          const tr = transformRef.current;
          return !findNodeAt(tr.invertX(me.offsetX), tr.invertY(me.offsetY));
        }
        return true;
      })
      .on("start", (event) => {
        (zoom as any).__startTransform = event.transform;
        setCtxMenu(null);
        setEdgeTooltip(null);
      })
      .on("zoom", (event) => {
        transformRef.current = event.transform;
        needsDrawRef.current = true;
        cancelAnimationFrame(drawRafRef.current);
        drawRafRef.current = requestAnimationFrame(draw);
      })
      .on("end", (event) => {
        const st = (zoom as any).__startTransform as d3.ZoomTransform | undefined;
        if (
          st &&
          event.transform.k === st.k &&
          event.transform.x === st.x &&
          event.transform.y === st.y
        ) {
          const se = event.sourceEvent as MouseEvent | null;
          if (se) {
            const tr = transformRef.current;
            const node = findNodeAt(tr.invertX(se.offsetX), tr.invertY(se.offsetY));
            if (!node) {
              setSelectedNode(null);
              draw();
            }
          }
        }
      });

    if (isExpand) {
      sel.call(zoom.transform, transformRef.current);
    } else {
      sel.call(zoom.transform, d3.zoomIdentity);
    }
    sel.call(zoom);
    zoomBehaviorRef.current = zoom;

    // Zoom-to-fit (only for fresh queries)
    if (!isExpand) {
      requestAnimationFrame(() => {
        zoomToFit(0, 40);
        let fitted = false;
        sim.on("end.autofit", () => {
          if (!fitted) {
            fitted = true;
            zoomToFit(400, 40);
          }
        });
      });
    }

    // ── Node drag + click + hover + double-click expand + edge hover ────────

    let dragNode: SimNode | null = null;
    let dragChildren: SimNode[] = [];
    let lastDragX = 0;
    let lastDragY = 0;
    let startX = 0;
    let startY = 0;
    let moved = false;

    function getConnectedNodes(node: SimNode): SimNode[] {
      const adj = adjMapRef.current.get(node.id);
      if (!adj) return [];
      const nodeMap = new Map<string, SimNode>();
      for (const n of nodesRef.current) nodeMap.set(n.id, n);
      const result: SimNode[] = [];
      for (const nid of adj) {
        const n = nodeMap.get(nid);
        if (n && n !== node) result.push(n);
      }
      return result;
    }

    /** Find the nearest edge to a point (for edge hover tooltip) */
    function findLinkAt(mx: number, my: number, threshold = 6): number {
      const lnks = linksRef.current;
      let bestIdx = -1;
      let bestDist = threshold * threshold;
      for (let i = 0; i < lnks.length; i++) {
        const src = lnks[i].source as SimNode;
        const tgt = lnks[i].target as SimNode;
        if (!src || !tgt || typeof src.x !== "number") continue;
        // Point-to-segment distance squared
        const dx = tgt.x - src.x;
        const dy = tgt.y - src.y;
        const lenSq = dx * dx + dy * dy;
        if (lenSq < 1) continue;
        let t = ((mx - src.x) * dx + (my - src.y) * dy) / lenSq;
        t = Math.max(0, Math.min(1, t));
        const px = src.x + t * dx;
        const py = src.y + t * dy;
        const d2 = (mx - px) * (mx - px) + (my - py) * (my - py);
        if (d2 < bestDist) {
          bestDist = d2;
          bestIdx = i;
        }
      }
      return bestIdx;
    }

    const onDown = (e: MouseEvent) => {
      if (e.button !== 0) return;
      setCtxMenu(null);
      setEdgeTooltip(null);
      startX = e.offsetX;
      startY = e.offsetY;
      moved = false;
      const tr = transformRef.current;
      const mx = tr.invertX(e.offsetX);
      const my = tr.invertY(e.offsetY);
      const node = findNodeAt(mx, my);
      if (node) {
        dragNode = node;
        lastDragX = mx;
        lastDragY = my;
        node.fx = node.x;
        node.fy = node.y;

        dragChildren = getConnectedNodes(node);
        for (const child of dragChildren) {
          child.fx = child.x;
          child.fy = child.y;
        }

        sim.alphaTarget(0.3).restart();
      }
    };

    const onMove = (e: MouseEvent) => {
      const tr = transformRef.current;
      const dx = e.offsetX - startX;
      const dy = e.offsetY - startY;
      if (dx * dx + dy * dy > 9) moved = true;

      if (dragNode) {
        const newX = tr.invertX(e.offsetX);
        const newY = tr.invertY(e.offsetY);
        const deltaX = newX - lastDragX;
        const deltaY = newY - lastDragY;
        lastDragX = newX;
        lastDragY = newY;

        dragNode.x = newX;
        dragNode.y = newY;
        dragNode.fx = newX;
        dragNode.fy = newY;

        for (const child of dragChildren) {
          child.x += deltaX;
          child.y += deltaY;
          child.fx = child.x;
          child.fy = child.y;
        }

        draw();
        return;
      }

      // Hover detection (node + edge)
      const mx = tr.invertX(e.offsetX);
      const my = tr.invertY(e.offsetY);
      const node = findNodeAt(mx, my);
      const id = node?.id ?? null;
      let edgeDirty = false;

      if (hoveredIdRef.current !== id) {
        hoveredIdRef.current = id;
        canvas.style.cursor = node ? "pointer" : "grab";
        edgeDirty = true;
      }

      // Edge hover tooltip
      if (!node) {
        const li = findLinkAt(mx, my, 8 / tr.k);
        if (hoveredLinkRef.current !== li) {
          hoveredLinkRef.current = li;
          edgeDirty = true;
          if (li >= 0) {
            const link = links[li];
            const funcs = link.functions;
            const funcCount = funcs?.length || 0;
            const label = link.label || link.type;
            const text = funcCount > 0
              ? `${label} (${funcCount} fn${funcCount > 1 ? "s" : ""}): ${funcs!.slice(0, 5).join(", ")}${funcCount > 5 ? "..." : ""}`
              : label;
            setEdgeTooltip({ x: e.offsetX, y: e.offsetY - 30, text });
          } else {
            setEdgeTooltip(null);
          }
        }
      } else {
        if (hoveredLinkRef.current !== -1) {
          hoveredLinkRef.current = -1;
          setEdgeTooltip(null);
          edgeDirty = true;
        }
      }

      if (edgeDirty) draw();
    };

    const onUp = () => {
      if (!dragNode) return;
      dragNode.fx = dragNode.x;
      dragNode.fy = dragNode.y;

      for (const child of dragChildren) {
        child.fx = null;
        child.fy = null;
      }
      dragChildren = [];

      sim.alphaTarget(0);

      if (!moved) {
        setSelectedNode(dragNode.id);
        const target = d3.zoomIdentity
          .translate(
            dimensionsRef.current.width / 2,
            dimensionsRef.current.height / 2
          )
          .scale(2.5)
          .translate(-dragNode.x, -dragNode.y);
        (
          sel.transition().duration(600) as unknown as d3.Selection<
            HTMLCanvasElement,
            unknown,
            null,
            undefined
          >
        ).call(zoom.transform, target);
      }
      dragNode = null;
    };

    // ── Double-click to expand (BloodHound pattern) ─────────────────────────
    const onDblClick = (e: MouseEvent) => {
      e.preventDefault();
      e.stopPropagation();
      const tr = transformRef.current;
      const mx = tr.invertX(e.offsetX);
      const my = tr.invertY(e.offsetY);
      const node = findNodeAt(mx, my);
      if (node && node.type !== "function") {
        // Expand imports by default on double-click (most useful)
        expandNodeImports(node.id);
      }
    };

    // ── Keyboard shortcuts ──────────────────────────────────────────────────
    const onKeyDown = (e: KeyboardEvent) => {
      // Ctrl+F / Cmd+F — focus graph search
      if ((e.ctrlKey || e.metaKey) && (e.key === "f" || e.key === "F")) {
        e.preventDefault();
        graphSearchInputRef.current?.focus();
        graphSearchInputRef.current?.select();
        return;
      }
      if (e.target !== document.body && e.target !== canvas) return;
      switch (e.key) {
        case "Escape":
          setSelectedNode(null);
          setCtxMenu(null);
          setEdgeTooltip(null);
          draw();
          break;
        case "f":
        case "F":
          if (!e.ctrlKey && !e.metaKey) {
            zoomToFit(400, 60);
          }
          break;
        case "+":
        case "=": {
          const z = zoomBehaviorRef.current;
          const s2 = canvasSelRef.current;
          if (z && s2) {
            (s2.transition().duration(300) as unknown as d3.Selection<HTMLCanvasElement, unknown, null, undefined>).call(z.scaleBy, 1.5);
          }
          break;
        }
        case "-": {
          const z = zoomBehaviorRef.current;
          const s2 = canvasSelRef.current;
          if (z && s2) {
            (s2.transition().duration(300) as unknown as d3.Selection<HTMLCanvasElement, unknown, null, undefined>).call(z.scaleBy, 1 / 1.5);
          }
          break;
        }
      }
    };

    canvas.addEventListener("mousedown", onDown);
    canvas.addEventListener("mousemove", onMove);
    canvas.addEventListener("mouseup", onUp);
    canvas.addEventListener("dblclick", onDblClick);
    document.addEventListener("keydown", onKeyDown);

    // ── Cleanup ─────────────────────────────────────────────────────────────

    return () => {
      const posMap = new Map<string, { x: number; y: number; fx?: number | null; fy?: number | null }>();
      for (const n of sim.nodes()) {
        posMap.set(n.id, { x: n.x, y: n.y, fx: n.fx, fy: n.fy });
      }
      prevNodePositionsRef.current = posMap;

      cancelAnimationFrame(drawRafRef.current);
      drawRafRef.current = 0;
      sim.stop();
      simulationRef.current = null;
      quadtreeRef.current = null;
      zoomBehaviorRef.current = null;
      canvasSelRef.current = null;
      canvas.removeEventListener("mousedown", onDown);
      canvas.removeEventListener("mousemove", onMove);
      canvas.removeEventListener("mouseup", onUp);
      canvas.removeEventListener("dblclick", onDblClick);
      document.removeEventListener("keydown", onKeyDown);
      sel.on(".zoom", null);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [graphData, draw, findNodeAt, setSelectedNode, zoomToFit]);

  // Redraw when selection, dimensions, or pinned nodes change
  useEffect(() => {
    draw();
  }, [selectedNode, dimensions, draw, pinnedNodes]);

  // Continuous ping animation loop for pinned nodes
  useEffect(() => {
    if (pinnedNodes.length === 0) {
      if (pingRafRef.current) cancelAnimationFrame(pingRafRef.current);
      pingRafRef.current = 0;
      return;
    }
    const PING_DURATION = 1500; // ms per cycle
    const tick = (now: number) => {
      if (!pingPrevTimeRef.current) pingPrevTimeRef.current = now;
      const dt = now - pingPrevTimeRef.current;
      pingPrevTimeRef.current = now;
      pingPhaseRef.current = (pingPhaseRef.current + dt / PING_DURATION) % 1;
      needsDrawRef.current = true;
      draw();
      pingRafRef.current = requestAnimationFrame(tick);
    };
    pingPrevTimeRef.current = 0;
    pingRafRef.current = requestAnimationFrame(tick);
    return () => {
      if (pingRafRef.current) cancelAnimationFrame(pingRafRef.current);
      pingRafRef.current = 0;
    };
  }, [pinnedNodes.length, draw]);

  // Update graph search match set whenever the search term or visible nodes change
  useEffect(() => {
    const term = graphSearchTerm.trim().toLowerCase();
    if (!term) {
      graphSearchMatchRef.current = new Set();
      setGraphSearchCount(0);
      setGraphSearchResults([]);
      needsDrawRef.current = true;
      draw();
      return;
    }
    const matches = new Set<string>();
    const results: { id: string; name: string; type: string; binaryType?: string }[] = [];
    for (const node of graphData.nodes) {
      if (node.name.toLowerCase().includes(term)) {
        matches.add(node.id);
        if (results.length < 30) {
          results.push({ id: node.id, name: node.name, type: node.type ?? "binary", binaryType: node.binaryType });
        }
      }
    }
    graphSearchMatchRef.current = matches;
    setGraphSearchCount(matches.size);
    setGraphSearchResults(results);
    needsDrawRef.current = true;
    draw();
  }, [graphSearchTerm, graphData.nodes, draw]);

  // ── Zoom control handlers ───────────────────────────────────────────────────

  const handleZoomToFit = useCallback(() => zoomToFit(400, 60), [zoomToFit]);

  const handleZoomIn = useCallback(() => {
    const z = zoomBehaviorRef.current;
    const s = canvasSelRef.current;
    if (z && s) {
      (
        s.transition().duration(300) as unknown as d3.Selection<
          HTMLCanvasElement,
          unknown,
          null,
          undefined
        >
      ).call(z.scaleBy, 1.5);
    }
  }, []);

  const handleZoomOut = useCallback(() => {
    const z = zoomBehaviorRef.current;
    const s = canvasSelRef.current;
    if (z && s) {
      (
        s.transition().duration(300) as unknown as d3.Selection<
          HTMLCanvasElement,
          unknown,
          null,
          undefined
        >
      ).call(z.scaleBy, 1 / 1.5);
    }
  }, []);

  const handleExportPng = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const link = document.createElement("a");
    link.download = `wingraph-${Date.now()}.png`;
    link.href = canvas.toDataURL("image/png");
    link.click();
  }, []);

  // ── Context menu handlers ───────────────────────────────────────────────────

  const handleCtxExpandImports = useCallback(() => {
    if (!ctxMenu) return;
    expandNodeImports(ctxMenu.nodeId);
    setCtxMenu(null);
  }, [ctxMenu, expandNodeImports]);

  const handleCtxExpandExports = useCallback(() => {
    if (!ctxMenu) return;
    expandNodeExports(ctxMenu.nodeId);
    setCtxMenu(null);
  }, [ctxMenu, expandNodeExports]);

  const handleCtxTogglePin = useCallback(() => {
    if (!ctxMenu) return;
    const sim = simulationRef.current;
    const nodes = nodesRef.current;
    const node = nodes.find(n => n.id === ctxMenu.nodeId);
    if (node && sim) {
      if (node.fx != null) {
        node.fx = null;
        node.fy = null;
      } else {
        node.fx = node.x;
        node.fy = node.y;
      }
      sim.alphaTarget(0.3).restart();
      setTimeout(() => sim.alphaTarget(0), 500);
    }
    setCtxMenu(null);
  }, [ctxMenu]);

  // ── React-level right-click handler (immune to d3 stopImmediatePropagation) ─

  const handleCanvasContextMenu = useCallback((e: React.MouseEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const mx = e.clientX - rect.left;
    const my = e.clientY - rect.top;
    const tr = transformRef.current;
    const node = findNodeAt(tr.invertX(mx), tr.invertY(my));
    if (node && node.type !== "function") {
      setCtxMenu({
        x: mx,
        y: my,
        nodeId: node.id,
        nodeName: node.name,
        isPinned: node.fx != null,
      });
    } else {
      setCtxMenu(null);
    }
  }, [findNodeAt]);

  // ── Empty state ─────────────────────────────────────────────────────────────

  if (graphData.nodes.length === 0) {
    return (
      <div
        ref={containerRef}
        className="flex-1 h-full min-h-0 flex items-center justify-center bg-[#0f1117]"
      >
        <div className="text-center text-muted-foreground">
          <div className="text-6xl mb-4 opacity-30">🔍</div>
          <p className="text-lg">No data to display</p>
          <p className="text-sm mt-2">Run a query to see the graph</p>
        </div>
      </div>
    );
  }

  // ── Render ──────────────────────────────────────────────────────────────────

  return (
    <div
      ref={containerRef}
      className="flex-1 h-full min-h-0 relative overflow-hidden bg-[#0f1117] cursor-grab active:cursor-grabbing"
    >
      <canvas
        ref={canvasRef}
        onContextMenu={handleCanvasContextMenu}
        style={{ width: dimensions.width, height: dimensions.height }}
        className="block"
      />

      {/* Legend — collapsible */}
      <div className="absolute bottom-2 left-2 sm:bottom-4 sm:left-4 z-10 bg-card/90 border border-border rounded-lg text-xs text-foreground backdrop-blur-sm shadow-sm pointer-events-auto">
        <button
          onClick={() => setLegendOpen(v => !v)}
          className="flex items-center justify-between w-full px-2.5 py-1.5 sm:px-3 sm:py-2 font-semibold text-foreground hover:bg-accent/50 transition-colors rounded-lg"
        >
          Legend
          {legendOpen ? <ChevronDown className="w-3 h-3 text-muted-foreground" /> : <ChevronUp className="w-3 h-3 text-muted-foreground" />}
        </button>
        <div className={`flex flex-col gap-1.5 sm:gap-2 overflow-hidden transition-all duration-200 ${legendOpen ? "max-h-60 px-2.5 pb-2.5 sm:px-3 sm:pb-3 opacity-100" : "max-h-0 px-2.5 pb-0 opacity-0"}`}>
          <div className="flex items-center gap-2">
            <svg width="16" height="16" viewBox="0 0 16 16">
              <circle cx="8" cy="8" r="7" fill="#ef4444" stroke="#ffffff33" strokeWidth="0.8" />
              <text x="8" y="8.5" textAnchor="middle" dominantBaseline="middle" fill="#fff" fontSize="8" fontWeight="bold">E</text>
            </svg>
            <span>EXE</span>
          </div>
          <div className="flex items-center gap-2">
            <svg width="16" height="16" viewBox="0 0 16 16">
              <circle cx="8" cy="8" r="7" fill="#3b82f6" stroke="#ffffff33" strokeWidth="0.8" />
              <text x="8" y="8.5" textAnchor="middle" dominantBaseline="middle" fill="#fff" fontSize="8" fontWeight="bold">D</text>
            </svg>
            <span>DLL</span>
          </div>
          <div className="flex items-center gap-2">
            <svg width="16" height="16" viewBox="0 0 16 16">
              <circle cx="8" cy="8" r="7" fill="#8b5cf6" stroke="#ffffff33" strokeWidth="0.8" />
              <text x="8" y="8.5" textAnchor="middle" dominantBaseline="middle" fill="#fff" fontSize="8" fontWeight="bold">S</text>
            </svg>
            <span>SYS</span>
          </div>
          <div className="flex items-center gap-2">
            <svg width="16" height="16" viewBox="0 0 16 16">
              <circle cx="8" cy="8" r="7" fill="#10b981" stroke="#ffffff33" strokeWidth="0.8" />
              <text x="8" y="8.5" textAnchor="middle" dominantBaseline="middle" fill="#fff" fontSize="8" fontWeight="bold">O</text>
            </svg>
            <span>OCX</span>
          </div>
          <div className="flex items-center gap-2">
            <svg width="16" height="16" viewBox="0 0 16 16">
              <circle cx="8" cy="8" r="5.5" fill="#f59e0b" stroke="#ffffff33" strokeWidth="0.8" />
              <text x="8" y="8.5" textAnchor="middle" dominantBaseline="middle" fill="#fff" fontSize="7" fontWeight="bold" fontStyle="italic">f</text>
            </svg>
            <span>Function</span>
          </div>
          <div className="border-t my-0.5" />
          <div className="flex items-center gap-2">
            <svg width="20" height="8" viewBox="0 0 20 8">
              <line x1="0" y1="4" x2="16" y2="4" stroke="rgba(96,165,250,0.6)" strokeWidth="1.5" />
              <polygon points="16,1 20,4 16,7" fill="rgba(96,165,250,0.6)" />
            </svg>
            <span>imports</span>
          </div>
          <div className="flex items-center gap-2">
            <svg width="20" height="8" viewBox="0 0 20 8">
              <line x1="0" y1="4" x2="16" y2="4" stroke="rgba(245,158,11,0.6)" strokeWidth="1.5" />
              <polygon points="16,1 20,4 16,7" fill="rgba(245,158,11,0.6)" />
            </svg>
            <span>exports</span>
          </div>
        </div>
      </div>

      {/* Graph node search — top center */}
      <div className="absolute top-2 left-1/2 -translate-x-1/2 z-10 pointer-events-auto">
        <div className="flex items-center gap-1.5 bg-card/95 border border-border rounded-lg px-2.5 py-1.5 backdrop-blur-sm shadow-sm min-w-[220px] sm:min-w-[280px]">
          <Search className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
          <input
            ref={graphSearchInputRef}
            type="text"
            value={graphSearchTerm}
            onChange={(e) => setGraphSearchTerm(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                setGraphSearchTerm("");
                graphSearchInputRef.current?.blur();
              }
            }}
            placeholder="Find nodes... (Ctrl+F)"
            className="flex-1 bg-transparent text-xs text-foreground placeholder:text-muted-foreground outline-none min-w-0"
          />
          {graphSearchTerm && (
            <>
              <span className="text-[10px] text-muted-foreground whitespace-nowrap">
                {graphSearchCount} match{graphSearchCount !== 1 ? "es" : ""}
              </span>
              <button
                onClick={() => setGraphSearchTerm("")}
                className="shrink-0 text-muted-foreground hover:text-foreground transition-colors"
              >
                <X className="w-3 h-3" />
              </button>
            </>
          )}
        </div>
        {/* Search results dropdown */}
        {graphSearchResults.length > 0 && graphSearchTerm.trim() && (
          <div className="mt-1 bg-card/95 border border-border rounded-lg backdrop-blur-sm shadow-lg max-h-[240px] overflow-y-auto styled-scrollbar">
            {graphSearchResults.map((node) => {
              const typeColor = node.type === "function" ? "#f59e0b"
                : node.binaryType === "exe" ? "#ef4444"
                : node.binaryType === "sys" ? "#8b5cf6"
                : node.binaryType === "ocx" ? "#10b981"
                : "#3b82f6";
              const typeChar = node.type === "function" ? "f"
                : node.binaryType === "exe" ? "E"
                : node.binaryType === "sys" ? "S"
                : node.binaryType === "ocx" ? "O"
                : "D";
              return (
                <button
                  key={node.id}
                  onClick={() => {
                    zoomToNode(node.id);
                    setGraphSearchTerm("");
                  }}
                  className="flex items-center gap-2 w-full px-2.5 py-1.5 text-left hover:bg-accent transition-colors text-xs"
                >
                  <svg width="14" height="14" viewBox="0 0 16 16" className="shrink-0">
                    <circle cx="8" cy="8" r="7" fill={typeColor} />
                    <text x="8" y="8.5" textAnchor="middle" dominantBaseline="middle" fill="#fff" fontSize="8" fontWeight="bold">{typeChar}</text>
                  </svg>
                  <span className="truncate text-foreground">{node.name}</span>
                </button>
              );
            })}
            {graphSearchCount > graphSearchResults.length && (
              <div className="px-2.5 py-1 text-[10px] text-muted-foreground text-center border-t border-border">
                +{graphSearchCount - graphSearchResults.length} more
              </div>
            )}
          </div>
        )}
      </div>

      {/* Stats overlay */}
      <div className="absolute top-2 right-2 sm:top-4 sm:right-4 z-10 bg-card/90 border border-border rounded-lg px-3 py-1.5 text-xs text-foreground backdrop-blur-sm shadow-sm pointer-events-auto">
        <span className="font-semibold">{graphData.nodes.length}</span>
        {canExpand && (
          <span className="text-muted-foreground"> / {fullGraphData.nodes.length}</span>
        )}
        {" "}nodes ·{" "}
        <span className="font-semibold">{graphData.links.length}</span>
        {canExpand && (
          <span className="text-muted-foreground"> / {fullGraphData.links.length}</span>
        )}
        {" "}edges
      </div>

      {/* Expand controls — bottom center of graph */}
      {canExpand && (
        <div className="absolute bottom-4 left-1/2 -translate-x-1/2 z-10 flex flex-col items-center gap-2 pointer-events-auto">
          <div className="bg-card/95 border border-border rounded-xl px-5 py-3 backdrop-blur-sm shadow-lg flex flex-col items-center gap-2.5">
            <span className="text-xs text-muted-foreground">
              Showing <span className="font-semibold text-foreground">{visibleCount}</span> of <span className="font-semibold text-foreground">{fullGraphData.nodes.length}</span> nodes
            </span>
            <div className="flex items-center gap-2">
              <button
                onClick={expandGraph}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-600 text-white hover:bg-blue-500 transition-colors font-medium text-xs shadow-sm"
                title="Load 100 more nodes"
              >
                <Plus className="w-3.5 h-3.5" /> Load More
              </button>
              <button
                onClick={showAll}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-600 text-white hover:bg-slate-500 transition-colors font-medium text-xs shadow-sm"
                title="Load all remaining nodes"
              >
                <ChevronsRight className="w-3.5 h-3.5" /> Show All
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Context menu */}
      {ctxMenu && (
        <div
          className="absolute z-50 pointer-events-auto"
          style={{
            left: Math.min(ctxMenu.x, dimensions.width - 200),
            top: Math.min(ctxMenu.y, dimensions.height - 180),
          }}
        >
          <div className="bg-card/95 border border-border rounded-lg shadow-xl backdrop-blur-sm py-1 min-w-[180px] text-sm text-foreground">
            <div className="px-3 py-1.5 text-xs text-muted-foreground font-medium truncate max-w-[200px] border-b border-border mb-1">
              {ctxMenu.nodeName}
            </div>
            <button
              onClick={handleCtxExpandImports}
              className="flex items-center gap-2 w-full px-3 py-1.5 hover:bg-accent transition-colors text-left"
            >
              <Download className="w-3.5 h-3.5 text-blue-400" />
              Expand Imports
            </button>
            <button
              onClick={handleCtxExpandExports}
              className="flex items-center gap-2 w-full px-3 py-1.5 hover:bg-accent transition-colors text-left"
            >
              <Upload className="w-3.5 h-3.5 text-amber-400" />
              Expand Exports
            </button>
            <div className="border-t border-border my-1" />
            <button
              onClick={handleCtxTogglePin}
              className="flex items-center gap-2 w-full px-3 py-1.5 hover:bg-accent transition-colors text-left"
            >
              {ctxMenu.isPinned ? (
                <>
                  <PinOff className="w-3.5 h-3.5 text-muted-foreground" />
                  Unpin Node
                </>
              ) : (
                <>
                  <Pin className="w-3.5 h-3.5 text-muted-foreground" />
                  Pin Node
                </>
              )}
            </button>
          </div>
        </div>
      )}

      {/* Edge hover tooltip */}
      {edgeTooltip && (
        <div
          className="absolute z-40 pointer-events-none"
          style={{
            left: Math.min(edgeTooltip.x, dimensions.width - 260),
            top: Math.max(edgeTooltip.y, 4),
          }}
        >
          <div className="bg-card/95 border border-border rounded-md shadow-lg backdrop-blur-sm px-2.5 py-1.5 text-xs text-foreground max-w-[250px] truncate">
            {edgeTooltip.text}
          </div>
        </div>
      )}

      {/* Zoom controls */}
      <div className="absolute bottom-2 right-2 sm:bottom-4 sm:right-4 z-10 flex flex-col gap-1 pointer-events-auto">
        <DetailPanelToggle />
        <button
          onClick={handleExportPng}
          className="flex items-center justify-center w-8 h-8 rounded-lg bg-card/90 border border-border shadow-sm backdrop-blur-sm text-foreground hover:bg-accent transition-colors"
          title="Export as PNG"
        >
          <Camera className="w-4 h-4" />
        </button>
        <button
          onClick={handleZoomToFit}
          className="flex items-center justify-center w-8 h-8 rounded-lg bg-card/90 border border-border shadow-sm backdrop-blur-sm text-foreground hover:bg-accent transition-colors"
          title="Recenter"
        >
          <Locate className="w-4 h-4" />
        </button>
        <button
          onClick={handleZoomIn}
          className="flex items-center justify-center w-8 h-8 rounded-lg bg-card/90 border border-border shadow-sm backdrop-blur-sm text-foreground hover:bg-accent transition-colors"
          title="Zoom in"
        >
          <ZoomIn className="w-4 h-4" />
        </button>
        <button
          onClick={handleZoomOut}
          className="flex items-center justify-center w-8 h-8 rounded-lg bg-card/90 border border-border shadow-sm backdrop-blur-sm text-foreground hover:bg-accent transition-colors"
          title="Zoom out"
        >
          <ZoomOut className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
}

// ── Detail panel toggle button ────────────────────────────────────────────────

function DetailPanelToggle() {
  const { selectedNode, detailPanelOpen, toggleDetailPanel } = useWinGraphStore();
  if (!selectedNode) return null;
  return (
    <button
      onClick={toggleDetailPanel}
      className="flex items-center justify-center w-8 h-8 rounded-lg bg-card/90 border border-border shadow-sm backdrop-blur-sm text-foreground hover:bg-accent transition-colors"
      title={detailPanelOpen ? "Hide details" : "Show details"}
    >
      {detailPanelOpen ? <PanelRightClose className="w-4 h-4" /> : <PanelRightOpen className="w-4 h-4" />}
    </button>
  );
}
