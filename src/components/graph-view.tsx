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
  let icon = "";
  if (isFunc) {
    icon = "f";
  } else {
    switch (node.binaryType) {
      case "exe": icon = "E"; break;
      case "dll": icon = "D"; break;
      case "sys": icon = "S"; break;
      case "ocx": icon = "O"; break;
      default: icon = "B";
    }
  }
  ctx.fillText(icon, node.x, node.y + 1);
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
  // (clusters removed — BloodHound style uses open graph)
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

  // ── Draw (BloodHound style — clean flat nodes, straight edges, always labels) ─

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

    // ── Neighbor set for selection highlighting ─────────────────────────────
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

    // ── Edges (straight lines with arrowheads) ──────────────────────────────

    for (let li = 0; li < links.length; li++) {
      const link = links[li];
      const src = link.source as SimNode;
      const tgt = link.target as SimNode;
      if (!src || !tgt || typeof src.x !== "number" || typeof tgt.x !== "number") continue;
      if (!inView(src.x, src.y) && !inView(tgt.x, tgt.y)) continue;

      const isExp = link.type === "exports";
      const isRelated = hasSelection && relatedLinkIndices.has(li);
      const isDimmed = hasSelection && !isRelated;

      const dx = tgt.x - src.x;
      const dy = tgt.y - src.y;
      const len = Math.sqrt(dx * dx + dy * dy);
      if (len < 1) continue;
      const ux = dx / len;
      const uy = dy / len;

      // Shorten line to stop at node edge
      const srcR = src.type === "function" ? FUNC_RADIUS : NODE_RADIUS;
      const tgtR = tgt.type === "function" ? FUNC_RADIUS : NODE_RADIUS;
      const sx = src.x + ux * srcR;
      const sy = src.y + uy * srcR;
      const ex = tgt.x - ux * (tgtR + 6); // 6px gap for arrowhead
      const ey = tgt.y - uy * (tgtR + 6);

      // Line
      ctx.beginPath();
      ctx.moveTo(sx, sy);
      ctx.lineTo(ex, ey);
      if (isDimmed) {
        ctx.strokeStyle = "rgba(255,255,255,0.06)";
        ctx.lineWidth = 0.5;
      } else if (isRelated) {
        ctx.strokeStyle = isExp ? "rgba(245,158,11,0.85)" : "rgba(96,165,250,0.8)";
        ctx.lineWidth = 2;
      } else {
        ctx.strokeStyle = isExp ? "rgba(217,119,6,0.35)" : "rgba(96,165,250,0.2)";
        ctx.lineWidth = 1;
      }
      ctx.stroke();

      // Arrowhead
      if (showArrows && !isDimmed) {
        const arrW = 4;
        const arrH = 7;
        ctx.beginPath();
        ctx.moveTo(ex + ux * arrH, ey + uy * arrH);
        ctx.lineTo(ex - uy * arrW, ey + ux * arrW);
        ctx.lineTo(ex + uy * arrW, ey - ux * arrW);
        ctx.closePath();
        ctx.fillStyle = isRelated
          ? (isExp ? "rgba(245,158,11,0.9)" : "rgba(96,165,250,0.85)")
          : (isExp ? "rgba(217,119,6,0.5)" : "rgba(96,165,250,0.35)");
        ctx.fill();
      }
    }

    // ── Nodes ────────────────────────────────────────────────────────────────

    for (const node of nodes) {
      if (!inView(node.x, node.y)) continue;

      const isSel = selId === node.id;
      const isHov = hovId === node.id;
      const isNeighbor = hasSelection && neighborSet.has(node.id);
      const isDimmed = hasSelection && !isNeighbor;
      const highlighted = isSel || isHov;
      const color = node.color || getNodeColor(node as GraphNode);
      const isFunc = node.type === "function";
      const r = isFunc ? FUNC_RADIUS : NODE_RADIUS;
      const rr = highlighted ? r * 1.15 : r;

      ctx.save();
      if (isDimmed) ctx.globalAlpha = 0.25;

      drawBHNode(ctx, node, rr, color, highlighted, isNeighbor && !isSel);

      ctx.restore();

      // ── Label ──────────────────────────────────────────────────────────
      if (isDimmed) continue;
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
        // so the outward direction is always away from the rest of the graph
        let cx = 0, cy = 0, total = 0;
        for (const [id, p] of prevPositions) {
          if (id === parentId) continue;
          cx += p.x; cy += p.y; total++;
        }

        let outX: number, outY: number;
        if (total > 0) {
          cx /= total;
          cy /= total;
          // Direction: from other-nodes-center → parent (i.e. outward away from the graph)
          const dirX = parentPos.x - cx;
          const dirY = parentPos.y - cy;
          const dirLen = Math.sqrt(dirX * dirX + dirY * dirY);
          if (dirLen > 5) {
            outX = dirX / dirLen;
            outY = dirY / dirLen;
          } else {
            // Parent is at the dead center — pick a direction with fewest nearby nodes
            // Default: go right
            outX = 1;
            outY = 0;
            // Sample 8 directions, pick the one with fewest nodes in a cone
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
                if (dot > 0) cnt++; // node is in this half-plane
              }
              if (cnt < bestCount) {
                bestCount = cnt;
                outX = dx;
                outY = dy;
              }
            }
          }
        } else {
          // Only one node (the parent) — go right
          outX = 1;
          outY = 0;
        }

        // Place new nodes in a radial arc around the outward direction
        const fanCount = newNodeIds.size;
        const offsetDist = 200; // how far from parent
        // Spread across a wider arc (up to 270°) based on count
        const arcAngle = Math.min(fanCount * 0.06, 1.5) * Math.PI; // up to 270°
        const baseAngle = Math.atan2(outY, outX); // outward direction angle

        let i = 0;
        for (const nid of newNodeIds) {
          // Distribute evenly across the arc, centered on the outward direction
          const t = fanCount === 1 ? 0 : (i / (fanCount - 1)) - 0.5; // -0.5 .. +0.5
          const angle = baseAngle + t * arcAngle;
          // Vary radius slightly so nodes don't all sit on the same ring
          const r = offsetDist + (i % 3) * 30;
          expandPlacement.set(nid, {
            x: parentPos.x + Math.cos(angle) * r,
            y: parentPos.y + Math.sin(angle) * r,
          });
          i++;
        }
      }
    }

    // Place nodes: restore previous positions for existing nodes, place new ones in fan
    const nodes: SimNode[] = graphData.nodes.map((n) => {
      const prev = prevPositions.get(n.id);
      if (prev) {
        return {
          ...n,
          x: prev.x,
          y: prev.y,
          fx: prev.fx,
          fy: prev.fy,
        };
      }
      // New node — use fan placement if available, else near neighbor, else origin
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

    // Adaptive force parameters — BloodHound-style: spread out, readable
    const count = nodes.length;
    const linkCount = links.length;
    const density = linkCount / Math.max(count, 1);

    // Build degree map so we can weaken links on high-degree nodes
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

    // Create d3 force simulation — open graph, no clusters
    const sim = d3
      .forceSimulation<SimNode>(nodes)
      .force(
        "link",
        d3
          .forceLink<SimNode, SimLink>(links)
          .id((d) => d.id)
          .distance(dist)
          // Per-link strength: inversely proportional to the less-connected endpoint's degree
          // This prevents high-degree hub nodes from collapsing the graph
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

    // For expand operations: add a soft outward force that keeps expanded nodes
    // on the outward side of their parent, but lets them settle freely.
    // No fixed positions — just a gentle push away from the graph center through the parent.
    if (isExpand && expandPlacement.size > 0) {
      // Find the parent node object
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

      // Store the initial outward direction unit vector per child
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
        const minDist = 100; // minimum distance from parent

        for (const node of nodes) {
          const dir = outwardDirs.get(node.id);
          if (!dir) continue;

          const dx = node.x - px;
          const dy = node.y - py;
          const dist = Math.sqrt(dx * dx + dy * dy) || 1;

          // If child is too close to parent, push it outward
          if (dist < minDist) {
            const push = (minDist - dist) * 0.08;
            node.vx = (node.vx || 0) + dir.ux * push;
            node.vy = (node.vy || 0) + dir.uy * push;
          }

          // Gentle nudge to stay in the outward direction (dot product check)
          // If node drifted to the wrong side of the parent, push it back outward
          const dot = dx * dir.ux + dy * dir.uy;
          if (dot < 30) {
            node.vx = (node.vx || 0) + dir.ux * 0.5;
            node.vy = (node.vy || 0) + dir.uy * 0.5;
          }
        }
      });
    }

    sim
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
    let dragChildren: SimNode[] = [];
    let lastDragX = 0;
    let lastDragY = 0;
    let startX = 0;
    let startY = 0;
    let moved = false;

    /** At drag start, find all directly connected neighbors using live link refs.
     *  After d3 forceLink runs, link.source/target are SimNode objects. */
    function getConnectedNodes(node: SimNode): SimNode[] {
      const neighborSet = new Set<SimNode>();
      const liveLinks = linksRef.current;

      for (const link of liveLinks) {
        // After simulation tick, source/target are resolved to SimNode objects
        const src = link.source as SimNode;
        const tgt = link.target as SimNode;
        if (src?.id === node.id && tgt && tgt !== node) neighborSet.add(tgt);
        if (tgt?.id === node.id && src && src !== node) neighborSet.add(src);
      }

      return Array.from(neighborSet);
    }

    const onDown = (e: MouseEvent) => {
      if (e.button !== 0) return;
      setCtxMenu(null);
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

        // Collect all connected neighbors to drag as a group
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

      // Track movement for click detection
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

        // Move dragged node
        dragNode.x = newX;
        dragNode.y = newY;
        dragNode.fx = newX;
        dragNode.fy = newY;

        // Move all connected children by the same delta (set both x/y and fx/fy)
        for (const child of dragChildren) {
          child.x += deltaX;
          child.y += deltaY;
          child.fx = child.x;
          child.fy = child.y;
        }

        // Force immediate redraw
        draw();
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
      // Keep dragged node pinned
      dragNode.fx = dragNode.x;
      dragNode.fy = dragNode.y;

      // Unpin children — they stay at new position, simulation gently settles them
      for (const child of dragChildren) {
        child.fx = null;
        child.fy = null;
      }
      dragChildren = [];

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

      {/* Legend — BloodHound style circles with letters */}
      <div className="absolute bottom-2 left-2 sm:bottom-4 sm:left-4 z-10 bg-card/90 border border-border rounded-lg p-2.5 sm:p-3 text-xs text-foreground backdrop-blur-sm shadow-sm pointer-events-auto">
        <div className="font-semibold mb-2 text-foreground">Legend</div>
        <div className="flex flex-col gap-1.5 sm:gap-2">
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
