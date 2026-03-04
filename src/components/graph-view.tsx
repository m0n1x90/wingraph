"use client";

import { useWinGraphStore } from "@/lib/store";
import { getNodeColor } from "@/lib/query-engine";
import { GraphNode } from "@/lib/types";
import { useRef, useEffect, useState, useCallback } from "react";
import { Locate, ZoomIn, ZoomOut, Plus, ChevronsRight, PanelRightOpen, PanelRightClose, Download, Upload, Pin, PinOff } from "lucide-react";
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
  clusterId: number;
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

// ── LOD icon drawing ─────────────────────────────────────────────────────────
// At low zoom we draw simple circles; full icons only when zoom is high enough.

function drawNodeSimple(
  ctx: CanvasRenderingContext2D,
  node: SimNode,
  color: string,
  sz: number,
) {
  ctx.fillStyle = color;
  ctx.beginPath();
  if (node.type === "function") {
    // Small diamond
    ctx.moveTo(node.x, node.y - sz);
    ctx.lineTo(node.x + sz, node.y);
    ctx.lineTo(node.x, node.y + sz);
    ctx.lineTo(node.x - sz, node.y);
    ctx.closePath();
  } else {
    ctx.arc(node.x, node.y, sz, 0, Math.PI * 2);
  }
  ctx.fill();
}

function drawComputerIcon(ctx: CanvasRenderingContext2D, x: number, y: number, size: number) {
  const s = size;
  ctx.beginPath();
  ctx.roundRect(x - s, y - s * 0.7, s * 2, s * 1.3, s * 0.15);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = "rgba(255,255,255,0.35)";
  ctx.beginPath();
  ctx.roundRect(x - s * 0.82, y - s * 0.55, s * 1.64, s * 0.95, s * 0.08);
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(x - s * 0.3, y + s * 0.6);
  ctx.lineTo(x + s * 0.3, y + s * 0.6);
  ctx.lineTo(x + s * 0.2, y + s * 0.9);
  ctx.lineTo(x - s * 0.2, y + s * 0.9);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  ctx.beginPath();
  ctx.roundRect(x - s * 0.5, y + s * 0.85, s * 1, s * 0.15, s * 0.05);
  ctx.fill();
  ctx.stroke();
}

function drawDllIcon(ctx: CanvasRenderingContext2D, x: number, y: number, size: number) {
  const s = size;
  const teeth = 8;
  const outerR = s;
  const toothDepth = s * 0.25;
  const innerR = s * 0.65;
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
  ctx.beginPath();
  ctx.arc(x, y, innerR * 0.45, 0, Math.PI * 2);
  ctx.fillStyle = "rgba(255,255,255,0.5)";
  ctx.fill();
}

function drawDriverIcon(ctx: CanvasRenderingContext2D, x: number, y: number, size: number) {
  const s = size;
  ctx.beginPath();
  ctx.roundRect(x - s * 0.65, y - s * 0.65, s * 1.3, s * 1.3, s * 0.12);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = "rgba(255,255,255,0.3)";
  ctx.beginPath();
  ctx.roundRect(x - s * 0.4, y - s * 0.4, s * 0.8, s * 0.8, s * 0.06);
  ctx.fill();
  const pinCount = 3;
  ctx.fillStyle = "rgba(255,255,255,0.2)";
  for (let i = 0; i < pinCount; i++) {
    const offset = (i - 1) * s * 0.4;
    ctx.fillRect(x + offset - s * 0.06, y - s * 0.9, s * 0.12, s * 0.28);
    ctx.fillRect(x + offset - s * 0.06, y + s * 0.62, s * 0.12, s * 0.28);
    ctx.fillRect(x - s * 0.9, y + offset - s * 0.06, s * 0.28, s * 0.12);
    ctx.fillRect(x + s * 0.62, y + offset - s * 0.06, s * 0.28, s * 0.12);
  }
}

function drawFunctionIcon(ctx: CanvasRenderingContext2D, x: number, y: number, size: number) {
  const s = size;
  ctx.beginPath();
  ctx.moveTo(x, y - s);
  ctx.lineTo(x + s, y);
  ctx.lineTo(x, y + s);
  ctx.lineTo(x - s, y);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = "rgba(255,255,255,0.8)";
  ctx.font = `bold ${s * 0.7}px monospace`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText("f", x, y);
}

// ── Constants ─────────────────────────────────────────────────────────────────

const NODE_BASE_SIZE = 14;
const FUNC_NODE_SIZE = 7;

// ── Cluster colours (translucent bubble fills) ────────────────────────────────

const CLUSTER_PALETTE = [
  "rgba(59,130,246,0.10)",   // blue
  "rgba(239,68,68,0.10)",    // red
  "rgba(139,92,246,0.10)",   // violet
  "rgba(16,185,129,0.10)",   // emerald
  "rgba(245,158,11,0.10)",   // amber
  "rgba(236,72,153,0.10)",   // pink
  "rgba(14,165,233,0.10)",   // sky
  "rgba(168,85,247,0.10)",   // purple
  "rgba(34,197,94,0.10)",    // green
  "rgba(234,88,12,0.10)",    // orange
];
const CLUSTER_STROKE_PALETTE = [
  "rgba(59,130,246,0.25)",
  "rgba(239,68,68,0.25)",
  "rgba(139,92,246,0.25)",
  "rgba(16,185,129,0.25)",
  "rgba(245,158,11,0.25)",
  "rgba(236,72,153,0.25)",
  "rgba(14,165,233,0.25)",
  "rgba(168,85,247,0.25)",
  "rgba(34,197,94,0.25)",
  "rgba(234,88,12,0.25)",
];

// ── Cluster detection via Union-Find ──────────────────────────────────────────

interface ClusterInfo {
  id: number;
  cx: number;
  cy: number;
  radius: number;
  nodeCount: number;
  fill: string;
  stroke: string;
}

function computeClusters(
  nodes: SimNode[],
  links: { source: string; target: string }[]
): Map<string, number> {
  const parent = new Map<string, string>();
  const rank = new Map<string, number>();

  const find = (x: string): string => {
    let r = x;
    while (parent.get(r) !== r) r = parent.get(r)!;
    let c = x;
    while (c !== r) {
      const p = parent.get(c)!;
      parent.set(c, r);
      c = p;
    }
    return r;
  };

  const union = (a: string, b: string) => {
    const ra = find(a);
    const rb = find(b);
    if (ra === rb) return;
    const ka = rank.get(ra) || 0;
    const kb = rank.get(rb) || 0;
    if (ka < kb) parent.set(ra, rb);
    else if (ka > kb) parent.set(rb, ra);
    else {
      parent.set(rb, ra);
      rank.set(ra, ka + 1);
    }
  };

  for (const n of nodes) {
    parent.set(n.id, n.id);
    rank.set(n.id, 0);
  }
  for (const l of links) union(l.source, l.target);

  // Map roots → sequential cluster ids, sorted by size (largest first)
  const rootToMembers = new Map<string, string[]>();
  for (const n of nodes) {
    const r = find(n.id);
    if (!rootToMembers.has(r)) rootToMembers.set(r, []);
    rootToMembers.get(r)!.push(n.id);
  }
  const sorted = [...rootToMembers.entries()].sort(
    (a, b) => b[1].length - a[1].length
  );

  const mapping = new Map<string, number>();
  sorted.forEach(([, members], idx) => {
    for (const id of members) mapping.set(id, idx);
  });
  return mapping;
}

// ── Component ─────────────────────────────────────────────────────────────────

export default function GraphView() {
  const { graphData, setSelectedNode, selectedNode, fullGraphData, canExpand, expandGraph, showAll, visibleCount, expandNodeImports, expandNodeExports } = useWinGraphStore();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);

  // Stable refs for draw / interaction closures (avoid stale closures)
  const simulationRef = useRef<d3.Simulation<SimNode, SimLink> | null>(null);
  const transformRef = useRef<d3.ZoomTransform>(d3.zoomIdentity);
  const nodesRef = useRef<SimNode[]>([]);
  const linksRef = useRef<SimLink[]>([]);
  const hoveredIdRef = useRef<string | null>(null);
  const selectedIdRef = useRef<string | null>(null);
  const clustersRef = useRef<ClusterInfo[]>([]);
  const zoomBehaviorRef = useRef<d3.ZoomBehavior<HTMLCanvasElement, unknown> | null>(null);
  const canvasSelRef = useRef<d3.Selection<HTMLCanvasElement, unknown, null, undefined> | null>(null);
  const dimensionsRef = useRef({ width: 800, height: 600 });
  const quadtreeRef = useRef<d3.Quadtree<SimNode> | null>(null);
  const drawRafRef = useRef<number>(0);
  /** Survives cleanup so the next effect can detect expand vs fresh query */
  const prevNodePositionsRef = useRef<Map<string, { x: number; y: number; fx?: number | null; fy?: number | null }>>(new Map());

  const [dimensions, setDimensions] = useState({ width: 800, height: 600 });
  const [ctxMenu, setCtxMenu] = useState<{ x: number; y: number; nodeId: string; nodeName: string; isPinned: boolean } | null>(null);

  // Sync state → refs
  selectedIdRef.current = selectedNode;
  dimensionsRef.current = dimensions;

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

  // ── Canvas physical sizing (retina-aware) ───────────────────────────────────

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = dimensions.width * dpr;
    canvas.height = dimensions.height * dpr;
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

  // ── Draw (reads only from refs — zero React dependencies) ───────────────────
  // Uses viewport culling (skip off-screen items) and LOD (simplify at low zoom)

  const draw = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const dpr = window.devicePixelRatio || 1;
    const w = canvas.width / dpr;
    const h = canvas.height / dpr;

    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    // Background (dark theme)
    ctx.fillStyle = "#0f1117";
    ctx.fillRect(0, 0, w, h);

    const tf = transformRef.current;
    ctx.translate(tf.x, tf.y);
    ctx.scale(tf.k, tf.k);

    const links = linksRef.current;
    const nodes = nodesRef.current;
    const clusters = clustersRef.current;
    const selId = selectedIdRef.current;
    const hovId = hoveredIdRef.current;
    const k = tf.k; // global zoom scale

    // ── Build neighbor set for selection highlighting ───────────────────────
    const hasSelection = !!selId;
    const neighborSet = new Set<string>();
    const relatedLinkIndices = new Set<number>();
    if (hasSelection) {
      neighborSet.add(selId);
      for (let i = 0; i < links.length; i++) {
        const src = (links[i].source as SimNode).id ?? links[i].source;
        const tgt = (links[i].target as SimNode).id ?? links[i].target;
        if (src === selId || tgt === selId) {
          neighborSet.add(src as string);
          neighborSet.add(tgt as string);
          relatedLinkIndices.add(i);
        }
      }
    }

    // ── Viewport bounds (simulation-space) for culling ─────────────────────
    const margin = 60 / k; // extra margin so partially visible items render
    const vx0 = -tf.x / k - margin;
    const vy0 = -tf.y / k - margin;
    const vx1 = (w - tf.x) / k + margin;
    const vy1 = (h - tf.y) / k + margin;

    const inView = (x: number, y: number) =>
      x >= vx0 && x <= vx1 && y >= vy0 && y <= vy1;

    // LOD thresholds
    const showDetailedIcons = k > 0.4;
    const showLabels = k > 0.45;
    const showFuncLabels = k > 1.2;
    const showClusterBubbles = k > 0.15;
    const showArrowheads = k > 0.3;

    // ── Cluster bubbles (spheres) ──────────────────────────────────────────

    if (showClusterBubbles) {
      // Re-compute cluster bounds from live node positions
      const clusterNodes = new Map<number, SimNode[]>();
      for (const n of nodes) {
        if (!clusterNodes.has(n.clusterId)) clusterNodes.set(n.clusterId, []);
        clusterNodes.get(n.clusterId)!.push(n);
      }

      for (const cl of clusters) {
        const members = clusterNodes.get(cl.id);
        if (!members || members.length === 0) continue;
        let sumX = 0;
        let sumY = 0;
        for (const m of members) {
          sumX += m.x;
          sumY += m.y;
        }
        cl.cx = sumX / members.length;
        cl.cy = sumY / members.length;
        let maxDist = 0;
        for (const m of members) {
          const ddx = m.x - cl.cx;
          const ddy = m.y - cl.cy;
          const dist = Math.sqrt(ddx * ddx + ddy * ddy);
          if (dist > maxDist) maxDist = dist;
        }
        cl.radius = maxDist + 35;
      }

      for (const cl of clusters) {
        if (cl.nodeCount <= 1) continue;
        // Cull: check if bubble overlaps viewport
        if (
          cl.cx + cl.radius < vx0 ||
          cl.cx - cl.radius > vx1 ||
          cl.cy + cl.radius < vy0 ||
          cl.cy - cl.radius > vy1
        )
          continue;

        const grad = ctx.createRadialGradient(
          cl.cx - cl.radius * 0.15,
          cl.cy - cl.radius * 0.15,
          cl.radius * 0.1,
          cl.cx,
          cl.cy,
          cl.radius
        );
        grad.addColorStop(0, cl.fill.replace("0.10", "0.18"));
        grad.addColorStop(0.7, cl.fill);
        grad.addColorStop(1, cl.fill.replace("0.10", "0.03"));
        ctx.beginPath();
        ctx.arc(cl.cx, cl.cy, cl.radius, 0, Math.PI * 2);
        ctx.fillStyle = grad;
        ctx.fill();
        ctx.strokeStyle = cl.stroke;
        ctx.lineWidth = 1;
        ctx.setLineDash([4, 4]);
        ctx.stroke();
        ctx.setLineDash([]);
      }
    }

    // ── Links ──────────────────────────────────────────────────────────────

    for (let li = 0; li < links.length; li++) {
      const link = links[li];
      const src = link.source as SimNode;
      const tgt = link.target as SimNode;
      if (
        !src ||
        !tgt ||
        typeof src.x !== "number" ||
        typeof tgt.x !== "number"
      )
        continue;

      // Viewport cull: skip if both endpoints are off-screen
      if (!inView(src.x, src.y) && !inView(tgt.x, tgt.y)) continue;

      const isExp = link.type === "exports";
      const isRelatedLink = hasSelection && relatedLinkIndices.has(li);
      const isDimmedLink = hasSelection && !isRelatedLink;
      const dx = tgt.x - src.x;
      const dy = tgt.y - src.y;
      const len = Math.sqrt(dx * dx + dy * dy);
      if (len < 1) continue;

      // Curved edge (quadratic bézier)
      const curv = 0.15;
      const mx = (src.x + tgt.x) / 2;
      const my = (src.y + tgt.y) / 2;
      const nx = -dy / len;
      const ny = dx / len;
      const cpx = mx + nx * len * curv;
      const cpy = my + ny * len * curv;

      ctx.beginPath();
      ctx.moveTo(src.x, src.y);
      ctx.quadraticCurveTo(cpx, cpy, tgt.x, tgt.y);
      if (isDimmedLink) {
        ctx.strokeStyle = "rgba(255,255,255,0.15)";
        ctx.lineWidth = 0.5;
      } else if (isRelatedLink) {
        ctx.strokeStyle = isExp
          ? "rgba(245,158,11,0.9)"
          : "rgba(96,165,250,0.85)";
        ctx.lineWidth = isExp ? 2.5 : 2;
        ctx.shadowColor = isExp ? "rgba(245,158,11,0.6)" : "rgba(96,165,250,0.5)";
        ctx.shadowBlur = 6;
      } else {
        ctx.strokeStyle = isExp
          ? "rgba(217,119,6,0.45)"
          : "rgba(59,130,246,0.25)";
        ctx.lineWidth = isExp ? 1.5 : 1;
      }
      ctx.stroke();
      ctx.shadowBlur = 0;

      // Arrowhead at 75% along the curve (skip at very low zoom)
      if (showArrowheads && !isDimmedLink) {
        const at = 0.75;
        const at1 = 1 - at;
        const ax =
          at1 * at1 * src.x + 2 * at1 * at * cpx + at * at * tgt.x;
        const ay =
          at1 * at1 * src.y + 2 * at1 * at * cpy + at * at * tgt.y;
        const adx = 2 * at1 * (cpx - src.x) + 2 * at * (tgt.x - cpx);
        const ady = 2 * at1 * (cpy - src.y) + 2 * at * (tgt.y - cpy);
        const aLen = Math.sqrt(adx * adx + ady * ady);
        if (aLen > 0.01) {
          const ux = adx / aLen;
          const uy = ady / aLen;
          const arrSz = 5;

          ctx.beginPath();
          ctx.moveTo(ax + ux * arrSz, ay + uy * arrSz);
          ctx.lineTo(
            ax - ux * arrSz * 0.5 + uy * arrSz * 0.5,
            ay - uy * arrSz * 0.5 - ux * arrSz * 0.5
          );
          ctx.lineTo(
            ax - ux * arrSz * 0.5 - uy * arrSz * 0.5,
            ay - uy * arrSz * 0.5 + ux * arrSz * 0.5
          );
          ctx.closePath();
          ctx.fillStyle = isRelatedLink
            ? (isExp ? "rgba(245,158,11,0.95)" : "rgba(96,165,250,0.9)")
            : (isExp ? "rgba(217,119,6,0.6)" : "rgba(59,130,246,0.4)");
          ctx.fill();
        }
      }
    }

    // ── Nodes ──────────────────────────────────────────────────────────────

    for (const node of nodes) {
      // Viewport culling
      if (!inView(node.x, node.y)) continue;

      const isSel = selId === node.id;
      const isHov = hovId === node.id;
      const isNeighbor = hasSelection && neighborSet.has(node.id);
      const isDimmedNode = hasSelection && !isNeighbor;
      const highlighted = isSel || isHov;
      const color = node.color || getNodeColor(node as GraphNode);
      const isFunc = node.type === "function";
      const base = isFunc ? FUNC_NODE_SIZE : NODE_BASE_SIZE;
      const sz = highlighted ? base * 1.25 : (isNeighbor && !isSel ? base * 1.1 : base);

      ctx.save();

      // Dim unrelated nodes
      if (isDimmedNode) {
        ctx.globalAlpha = 0.35;
      }

      // Glow / selection ring
      if (highlighted) {
        ctx.globalAlpha = 1;
        ctx.shadowColor = color;
        ctx.shadowBlur = 15;
        ctx.beginPath();
        ctx.arc(node.x, node.y, sz + 4, 0, Math.PI * 2);
        ctx.strokeStyle = "rgba(255,255,255,0.35)";
        ctx.lineWidth = 2;
        ctx.stroke();
        ctx.shadowBlur = 0;
      } else if (isNeighbor && !isDimmedNode) {
        // Subtle ring for neighbor nodes
        ctx.shadowColor = color;
        ctx.shadowBlur = 10;
        ctx.beginPath();
        ctx.arc(node.x, node.y, sz + 3, 0, Math.PI * 2);
        ctx.strokeStyle = "rgba(255,255,255,0.25)";
        ctx.lineWidth = 1.5;
        ctx.stroke();
        ctx.shadowBlur = 0;
      }

      ctx.fillStyle = color;
      ctx.strokeStyle = "rgba(255,255,255,0.15)";
      ctx.lineWidth = 1;

      // LOD: use simple shapes at low zoom, detailed icons at high zoom
      if (!showDetailedIcons && !highlighted) {
        drawNodeSimple(ctx, node, color, sz * 0.7);
      } else if (node.type === "function") {
        drawFunctionIcon(ctx, node.x, node.y, sz);
      } else if (node.binaryType === "exe") {
        drawComputerIcon(ctx, node.x, node.y, sz);
      } else if (node.binaryType === "sys") {
        drawDriverIcon(ctx, node.x, node.y, sz);
      } else {
        drawDllIcon(ctx, node.x, node.y, sz);
      }

      ctx.restore();

      // Label (skip at low zoom for performance; hide for dimmed nodes)
      if (isDimmedNode) continue;
      const showThisLabel =
        highlighted || isNeighbor || (isFunc ? showFuncLabels : showLabels);
      if (showThisLabel) {
        const fs = highlighted
          ? 11
          : Math.min(10, Math.max(8, (10 / k) * 0.7));
        ctx.font = `${highlighted ? "600 " : ""}${fs}px 'Segoe UI', system-ui, sans-serif`;
        ctx.textAlign = "center";
        ctx.textBaseline = "top";

        const ly = node.y + sz + 4;
        const tw = ctx.measureText(node.name).width;
        const px = 4;
        const py = 1.5;

        // Label pill background (dark theme)
        ctx.fillStyle = highlighted
          ? "rgba(30,30,40,0.95)"
          : "rgba(20,20,30,0.8)";
        ctx.beginPath();
        ctx.roundRect(
          node.x - tw / 2 - px,
          ly - py,
          tw + px * 2,
          fs + py * 2,
          3
        );
        ctx.fill();
        ctx.strokeStyle = "rgba(255,255,255,0.12)";
        ctx.lineWidth = 0.5;
        ctx.stroke();

        ctx.fillStyle = highlighted ? "#f0f0f0" : "rgba(255,255,255,0.75)";
        ctx.fillText(node.name, node.x, ly);

        // Type badge on hover / select
        if (highlighted && node.binaryType) {
          const bt = node.binaryType.toUpperCase();
          ctx.font = `600 ${fs * 0.7}px 'Segoe UI', system-ui, sans-serif`;
          const bw = ctx.measureText(bt).width;
          const by = ly + fs + py * 2 + 2;
          ctx.fillStyle = color;
          ctx.globalAlpha = 0.9;
          ctx.beginPath();
          ctx.roundRect(
            node.x - bw / 2 - 3,
            by - 1,
            bw + 6,
            fs * 0.7 + 3,
            2
          );
          ctx.fill();
          ctx.globalAlpha = 1;
          ctx.fillStyle = "#fff";
          ctx.textBaseline = "top";
          ctx.fillText(bt, node.x, by);
        }
      }
    }

    ctx.restore();
  }, []);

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
      clustersRef.current = [];
      quadtreeRef.current = null;
      hoveredIdRef.current = null;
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

    // Compute clusters before creating SimNodes (need cluster id)
    const clusterMap = computeClusters(
      graphData.nodes as unknown as SimNode[],
      rawLinks
    );

    // Count unique clusters & size for layout
    const clusterSizes = new Map<number, number>();
    for (const [, cid] of clusterMap) {
      clusterSizes.set(cid, (clusterSizes.get(cid) || 0) + 1);
    }
    const numClusters = clusterSizes.size;

    // Arrange cluster centers on a circle
    const layoutRadius = Math.max(150, numClusters * 45);
    const clusterCenters = new Map<number, { x: number; y: number }>();
    let ci = 0;
    for (const [cid] of clusterSizes) {
      const angle = (ci / numClusters) * Math.PI * 2 - Math.PI / 2;
      clusterCenters.set(cid, {
        x: Math.cos(angle) * layoutRadius,
        y: Math.sin(angle) * layoutRadius,
      });
      ci++;
    }

    // Build ClusterInfo array
    const clusterInfos: ClusterInfo[] = [];
    for (const [cid, size] of clusterSizes) {
      const center = clusterCenters.get(cid)!;
      clusterInfos.push({
        id: cid,
        cx: center.x,
        cy: center.y,
        radius: Math.sqrt(size) * 30 + 40,
        nodeCount: size,
        fill: CLUSTER_PALETTE[cid % CLUSTER_PALETTE.length],
        stroke: CLUSTER_STROKE_PALETTE[cid % CLUSTER_STROKE_PALETTE.length],
      });
    }
    clustersRef.current = clusterInfos;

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

    // Place nodes: restore previous positions for existing nodes, place new ones near neighbor
    const nodes: SimNode[] = graphData.nodes.map((n) => {
      const cid = clusterMap.get(n.id) ?? 0;
      const center = clusterCenters.get(cid) || { x: 0, y: 0 };
      const prev = prevPositions.get(n.id);
      if (prev) {
        return {
          ...n,
          clusterId: cid,
          x: prev.x,
          y: prev.y,
          fx: prev.fx,
          fy: prev.fy,
        };
      }
      // New node — place near connected neighbor if possible
      const neighbor = neighborPosMap.get(n.id);
      const baseX = neighbor ? neighbor.x : center.x;
      const baseY = neighbor ? neighbor.y : center.y;
      return {
        ...n,
        clusterId: cid,
        x: baseX + (Math.random() - 0.5) * 80,
        y: baseY + (Math.random() - 0.5) * 80,
      };
    });
    const links: SimLink[] = rawLinks;
    nodesRef.current = nodes;
    linksRef.current = links;

    // Adaptive force parameters based on graph size
    const count = nodes.length;
    const charge =
      count > 2000 ? -120 : count > 500 ? -160 : count > 200 ? -200 : count > 80 ? -200 : -250;
    const dist =
      count > 2000 ? 40 : count > 500 ? 50 : count > 200 ? 55 : count > 80 ? 60 : 70;
    const alphaDecay =
      count > 2000 ? 0.04 : count > 500 ? 0.03 : count > 200 ? 0.02 : 0.015;
    const warmupTicks =
      count > 2000 ? 10 : count > 500 ? 15 : count > 200 ? 20 : 30;
    const collideIter =
      count > 2000 ? 1 : count > 500 ? 1 : 3;

    // Custom clustering force — pulls nodes toward their cluster centroid
    function forceCluster(alpha: number) {
      const centroids = new Map<number, { x: number; y: number; count: number }>();
      for (const n of nodes) {
        const c = centroids.get(n.clusterId);
        if (c) {
          c.x += n.x;
          c.y += n.y;
          c.count++;
        } else {
          centroids.set(n.clusterId, { x: n.x, y: n.y, count: 1 });
        }
      }
      for (const c of centroids.values()) {
        c.x /= c.count;
        c.y /= c.count;
      }
      const strength = alpha * 0.3;
      for (const n of nodes) {
        const c = centroids.get(n.clusterId)!;
        n.vx = (n.vx || 0) + (c.x - n.x) * strength;
        n.vy = (n.vy || 0) + (c.y - n.y) * strength;
      }
    }

    // Custom force to separate cluster centroids
    function forceClusterSeparation(alpha: number) {
      const centroids: { id: number; x: number; y: number; count: number }[] = [];
      const cMap = new Map<number, { x: number; y: number; count: number }>();
      for (const n of nodes) {
        const c = cMap.get(n.clusterId);
        if (c) {
          c.x += n.x;
          c.y += n.y;
          c.count++;
        } else {
          cMap.set(n.clusterId, { x: n.x, y: n.y, count: 1 });
        }
      }
      for (const [id, c] of cMap) {
        c.x /= c.count;
        c.y /= c.count;
        centroids.push({ id, ...c });
      }

      // Push apart overlapping cluster centroids
      const minDist = 120;
      for (let i = 0; i < centroids.length; i++) {
        for (let j = i + 1; j < centroids.length; j++) {
          const a = centroids[i];
          const b = centroids[j];
          const ddx = b.x - a.x;
          const ddy = b.y - a.y;
          const d = Math.sqrt(ddx * ddx + ddy * ddy) || 1;
          if (d < minDist) {
            const push = (minDist - d) * alpha * 0.05;
            const ux = ddx / d;
            const uy = ddy / d;
            // Apply to all nodes in each cluster
            for (const n of nodes) {
              if (n.clusterId === a.id) {
                n.vx = (n.vx || 0) - ux * push;
                n.vy = (n.vy || 0) - uy * push;
              } else if (n.clusterId === b.id) {
                n.vx = (n.vx || 0) + ux * push;
                n.vy = (n.vy || 0) + uy * push;
              }
            }
          }
        }
      }
    }

    // Create d3 force simulation
    const sim = d3
      .forceSimulation<SimNode>(nodes)
      .force(
        "link",
        d3
          .forceLink<SimNode, SimLink>(links)
          .id((d) => d.id)
          .distance(dist)
      )
      .force("charge", d3.forceManyBody().strength(charge))
      .force("center", d3.forceCenter(0, 0).strength(0.03))
      .force("x", d3.forceX<SimNode>(0).strength(0.15))
      .force("y", d3.forceY<SimNode>(0).strength(0.15))
      .force(
        "collide",
        d3
          .forceCollide<SimNode>()
          .radius((n) => (n.type === "function" ? 18 : 28))
          .strength(0.8)
          .iterations(collideIter)
      )
      .force("cluster", forceCluster)
      .force("clusterSep", forceClusterSeparation)
      .alphaDecay(alphaDecay)
      .velocityDecay(0.35)
      .on("tick", () => {
        // Update quadtree on every tick
        quadtreeRef.current = d3
          .quadtree<SimNode>()
          .x((d) => d.x)
          .y((d) => d.y)
          .addAll(nodes);
        // Throttle draw to one per animation frame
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

    // Warmup ticks (synchronous, no events dispatched)
    if (isExpand) {
      // Gentler restart for expand — lower alpha so existing nodes barely move
      sim.alpha(0.3);
      for (let i = 0; i < 5; i++) sim.tick();
    } else {
      for (let i = 0; i < warmupTicks; i++) sim.tick();
    }

    // ── d3-zoom (pan + scroll-wheel zoom) ───────────────────────────────────

    const zoom = d3
      .zoom<HTMLCanvasElement, unknown>()
      .scaleExtent([0.1, 10])
      .filter((event: Event) => {
        // Always allow wheel zoom & double-click zoom
        if (event.type === "wheel" || event.type === "dblclick") return true;
        // For mousedown: only allow left-button zoom-pan and only when NOT on a node
        if (event.type === "mousedown") {
          const me = event as MouseEvent;
          if (me.button !== 0) return false; // reject right / middle click
          const tr = transformRef.current;
          return !findNodeAt(tr.invertX(me.offsetX), tr.invertY(me.offsetY));
        }
        return true;
      })
      .on("start", (event) => {
        (zoom as any).__startTransform = event.transform;
        setCtxMenu(null); // close context menu on pan/zoom
      })
      .on("zoom", (event) => {
        transformRef.current = event.transform;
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
          // Transform unchanged → was a click, not a pan/zoom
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

    // Reset d3-zoom's internal DOM state
    if (isExpand) {
      // Preserve current zoom transform for expand
      sel.call(zoom.transform, transformRef.current);
    } else {
      sel.call(zoom.transform, d3.zoomIdentity);
    }
    sel.call(zoom);
    zoomBehaviorRef.current = zoom;

    // Zoom-to-fit (only for fresh queries, not expands)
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

    // ── Node drag + click + hover ───────────────────────────────────────────

    let dragNode: SimNode | null = null;
    let startX = 0;
    let startY = 0;
    let moved = false;

    const onDown = (e: MouseEvent) => {
      if (e.button !== 0) return; // only handle left-click; right-click handled by React onContextMenu
      setCtxMenu(null); // close context menu on any left click
      startX = e.offsetX;
      startY = e.offsetY;
      moved = false;
      const tr = transformRef.current;
      const node = findNodeAt(tr.invertX(e.offsetX), tr.invertY(e.offsetY));
      if (node) {
        dragNode = node;
        node.fx = node.x;
        node.fy = node.y;
        sim.alphaTarget(0.3).restart();
      }
    };

    const onMove = (e: MouseEvent) => {
      const tr = transformRef.current;

      // Track movement for click detection
      const dx = e.offsetX - startX;
      const dy = e.offsetY - startY;
      if (dx * dx + dy * dy > 9) moved = true;

      if (dragNode) {
        dragNode.fx = tr.invertX(e.offsetX);
        dragNode.fy = tr.invertY(e.offsetY);
        return;
      }

      // Hover detection
      const node = findNodeAt(tr.invertX(e.offsetX), tr.invertY(e.offsetY));
      const id = node?.id ?? null;
      if (hoveredIdRef.current !== id) {
        hoveredIdRef.current = id;
        canvas.style.cursor = node ? "pointer" : "grab";
        draw();
      }
    };

    const onUp = () => {
      if (!dragNode) return;
      // Pin node in place
      dragNode.fx = dragNode.x;
      dragNode.fy = dragNode.y;
      sim.alphaTarget(0);

      // Treat as click if mouse barely moved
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

    canvas.addEventListener("mousedown", onDown);
    canvas.addEventListener("mousemove", onMove);
    canvas.addEventListener("mouseup", onUp);

    // ── Cleanup ─────────────────────────────────────────────────────────────

    return () => {
      // Save current node positions BEFORE tearing down the simulation
      // so the next effect can restore them (expand vs fresh query).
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
      sel.on(".zoom", null);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [graphData, draw, findNodeAt, setSelectedNode, zoomToFit]);

  // Redraw when selection or dimensions change
  useEffect(() => {
    draw();
  }, [selectedNode, dimensions, draw]);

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

      {/* Legend */}
      <div className="absolute bottom-2 left-2 sm:bottom-4 sm:left-4 z-10 bg-card/90 border border-border rounded-lg p-2.5 sm:p-3 text-xs text-foreground backdrop-blur-sm shadow-sm pointer-events-auto">
        <div className="font-semibold mb-2 text-foreground">Legend</div>
        <div className="flex flex-col gap-1.5 sm:gap-2">
          <div className="flex items-center gap-2">
            <div className="w-4 h-3 bg-[#ef4444] rounded-[2px]" />{" "}
            <span>EXE</span>
          </div>
          <div className="flex items-center gap-2">
            <svg width="14" height="14" viewBox="0 0 16 16">
              <circle
                cx="8"
                cy="8"
                r="6"
                fill="#3b82f6"
                stroke="#ffffff20"
                strokeWidth="1"
              />
            </svg>{" "}
            <span>DLL</span>
          </div>
          <div className="flex items-center gap-2">
            <div className="w-3.5 h-3.5 bg-[#8b5cf6] rounded-[2px]" />{" "}
            <span>SYS</span>
          </div>
          <div className="flex items-center gap-2">
            <svg width="14" height="14" viewBox="0 0 16 16">
              <circle
                cx="8"
                cy="8"
                r="6"
                fill="#10b981"
                stroke="#ffffff20"
                strokeWidth="1"
              />
            </svg>{" "}
            <span>OCX</span>
          </div>
          <div className="flex items-center gap-2">
            <svg width="14" height="14" viewBox="0 0 16 16">
              <polygon
                points="8,2 14,8 8,14 2,8"
                fill="#f59e0b"
                stroke="#ffffff20"
                strokeWidth="0.5"
              />
            </svg>{" "}
            <span>Function</span>
          </div>
          <div className="border-t my-0.5" />
          <div className="flex items-center gap-2">
            <div className="w-5 h-0.5 bg-blue-500/40 rounded" />{" "}
            <span>imports</span>
          </div>
          <div className="flex items-center gap-2">
            <div className="w-5 h-0.5 bg-amber-500/50 rounded" />{" "}
            <span>exports</span>
          </div>
        </div>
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

      {/* Zoom controls */}
      <div className="absolute bottom-2 right-2 sm:bottom-4 sm:right-4 z-10 flex flex-col gap-1 pointer-events-auto">
        <DetailPanelToggle />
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
