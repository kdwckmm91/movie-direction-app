import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { EpisodeManifest } from '@remotion-studio/types';
import type { LiveStageDragPatch, LiveStageItemPatch } from './LiveRemotionStage';
import {
  measureLiveStageGeometry,
  rectsIntersect,
  type CompRect,
  type MeasuredStageItem,
  type StageGeometrySnapshot,
} from '../utils/measureLiveStageGeometry';

type HandleKind = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w';

interface SnapGuide {
  axis: 'x' | 'y';
  /** stageRect 基準の % (0..100) */
  pct: number;
  kind: 'center' | 'edge' | 'sibling';
}

interface DragSession {
  mode: 'move' | 'resize';
  handle?: HandleKind;
  beatId: string;
  itemIndex: number;
  blockId: string;
  anchor: 'top_left' | 'center';
  allowAvatarOverlap: boolean;
  startClientX: number;
  startClientY: number;
  stageClientW: number;
  stageClientH: number;
  origX: number;
  origY: number;
  origW: number;
  origH: number | undefined;
  /** h === undefined の要素を上下リサイズする際の実測開始高さ (%) */
  measuredStartHPct: number;
  /** スナップ候補 (stageRect 相対 %) */
  xTargets: Array<{ pct: number; kind: 'center' | 'edge' | 'sibling' }>;
  yTargets: Array<{ pct: number; kind: 'center' | 'edge' | 'sibling' }>;
}

interface DirectManipOverlayProps {
  enabled: boolean;
  liveContainerRef: React.RefObject<HTMLDivElement | null>;
  manifest: EpisodeManifest | null;
  currentTimeSec: number;
  compWidth: number;
  compHeight: number;
  videoHeightVh: number;
  selectedBlockId: string | null;
  onSelectBlock: (blockId: string | null, itemIndex: number | null, beatId: string) => void;
  onEnsurePausedForEdit: () => void;
  onDragPreview: (patch: LiveStageDragPatch | null) => void;
  onCommitStageItemPatch: (beatId: string, itemIndex: number, patch: LiveStageItemPatch) => void;
}

const SNAP_THRESHOLD_PCT = 1.2;
const MIN_W_PCT = 8;
const MIN_H_PCT = 6;

const HANDLE_DEFS: Array<{ kind: HandleKind; fx: number; fy: number; cursor: string }> = [
  { kind: 'nw', fx: 0, fy: 0, cursor: 'nwse-resize' },
  { kind: 'n', fx: 0.5, fy: 0, cursor: 'ns-resize' },
  { kind: 'ne', fx: 1, fy: 0, cursor: 'nesw-resize' },
  { kind: 'e', fx: 1, fy: 0.5, cursor: 'ew-resize' },
  { kind: 'se', fx: 1, fy: 1, cursor: 'nwse-resize' },
  { kind: 's', fx: 0.5, fy: 1, cursor: 'ns-resize' },
  { kind: 'sw', fx: 0, fy: 1, cursor: 'nesw-resize' },
  { kind: 'w', fx: 0, fy: 0.5, cursor: 'ew-resize' },
];

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

function clamp(n: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, n));
}

function buildSnapTargets(
  snapshot: StageGeometrySnapshot,
  excludeIndex: number
): {
  xTargets: Array<{ pct: number; kind: 'center' | 'edge' | 'sibling' }>;
  yTargets: Array<{ pct: number; kind: 'center' | 'edge' | 'sibling' }>;
} {
  const xTargets: Array<{ pct: number; kind: 'center' | 'edge' | 'sibling' }> = [
    { pct: 0, kind: 'edge' },
    { pct: 50, kind: 'center' },
    { pct: 100, kind: 'edge' },
  ];
  const yTargets: Array<{ pct: number; kind: 'center' | 'edge' | 'sibling' }> = [
    { pct: 0, kind: 'edge' },
    { pct: 50, kind: 'center' },
    { pct: 100, kind: 'edge' },
  ];

  const sr = snapshot.stageRect;
  if (!sr || sr.width <= 0 || sr.height <= 0) return { xTargets, yTargets };

  for (const other of snapshot.items) {
    if (other.index === excludeIndex) continue;
    const leftPct = ((other.rect.x - sr.x) / sr.width) * 100;
    const rightPct = ((other.rect.x + other.rect.width - sr.x) / sr.width) * 100;
    const cxPct = (leftPct + rightPct) / 2;
    const topPct = ((other.rect.y - sr.y) / sr.height) * 100;
    const bottomPct = ((other.rect.y + other.rect.height - sr.y) / sr.height) * 100;
    const cyPct = (topPct + bottomPct) / 2;

    xTargets.push(
      { pct: leftPct, kind: 'sibling' },
      { pct: cxPct, kind: 'sibling' },
      { pct: rightPct, kind: 'sibling' }
    );
    yTargets.push(
      { pct: topPct, kind: 'sibling' },
      { pct: cyPct, kind: 'sibling' },
      { pct: bottomPct, kind: 'sibling' }
    );
  }
  return { xTargets, yTargets };
}

function findBestSnap(
  edges: number[],
  targets: Array<{ pct: number; kind: 'center' | 'edge' | 'sibling' }>
): { delta: number; guide: SnapGuide | null } {
  let bestAbs = SNAP_THRESHOLD_PCT + 0.001;
  let bestDelta = 0;
  let bestGuide: { pct: number; kind: 'center' | 'edge' | 'sibling' } | null = null;

  for (const edge of edges) {
    for (const t of targets) {
      const diff = t.pct - edge;
      const abs = Math.abs(diff);
      if (abs < bestAbs) {
        bestAbs = abs;
        bestDelta = diff;
        bestGuide = t;
      }
    }
  }
  return {
    delta: bestGuide ? bestDelta : 0,
    guide: bestGuide ? { axis: 'x', pct: bestGuide.pct, kind: bestGuide.kind } : null,
  };
}

function computePredictedCompRect(
  stageRect: CompRect,
  x: number,
  y: number,
  w: number,
  h: number,
  anchor: 'top_left' | 'center'
): CompRect {
  const width = (w / 100) * stageRect.width;
  const height = (h / 100) * stageRect.height;
  const left =
    anchor === 'center'
      ? stageRect.x + (x / 100) * stageRect.width - width / 2
      : stageRect.x + (x / 100) * stageRect.width;
  const top =
    anchor === 'center'
      ? stageRect.y + (y / 100) * stageRect.height - height / 2
      : stageRect.y + (y / 100) * stageRect.height;
  return { x: left, y: top, width, height };
}

export const DirectManipOverlay: React.FC<DirectManipOverlayProps> = ({
  enabled,
  liveContainerRef,
  manifest,
  currentTimeSec,
  compWidth,
  compHeight,
  videoHeightVh,
  selectedBlockId,
  onSelectBlock,
  onEnsurePausedForEdit,
  onDragPreview,
  onCommitStageItemPatch,
}) => {
  const [snapshot, setSnapshot] = useState<StageGeometrySnapshot | null>(null);
  const [hoveredBlockId, setHoveredBlockId] = useState<string | null>(null);
  const [activeGuides, setActiveGuides] = useState<SnapGuide[]>([]);
  const [activePatchState, setActivePatchState] = useState<LiveStageItemPatch | null>(null);
  const [warnings, setWarnings] = useState<string[]>([]);

  const dragRef = useRef<DragSession | null>(null);
  const latestPatchRef = useRef<LiveStageItemPatch | null>(null);
  const rafRef = useRef<number | null>(null);

  const fps = Math.max(1, Number(manifest?.fps) || 30);
  const currentFrame = Math.round(Math.max(0, currentTimeSec) * fps);

  const runMeasure = useCallback(() => {
    if (!enabled) {
      setSnapshot(null);
      return;
    }
    const next = measureLiveStageGeometry(
      liveContainerRef.current,
      manifest,
      currentFrame,
      compWidth,
      compHeight
    );
    setSnapshot(next);
  }, [enabled, liveContainerRef, manifest, currentFrame, compWidth, compHeight]);

  // Re-measure on frame, manifest, or layout size change
  useEffect(() => {
    if (!enabled) {
      setSnapshot(null);
      return;
    }
    runMeasure();
    const rafId = requestAnimationFrame(() => runMeasure());
    const container = liveContainerRef.current;
    const ro = new ResizeObserver(() => {
      requestAnimationFrame(() => runMeasure());
    });
    if (container) ro.observe(container);
    window.addEventListener('resize', runMeasure);
    return () => {
      cancelAnimationFrame(rafId);
      ro.disconnect();
      window.removeEventListener('resize', runMeasure);
    };
  }, [enabled, liveContainerRef, videoHeightVh, runMeasure]);

  // Re-measure right after active drag patch renders so bounding box tracks live DOM
  useEffect(() => {
    if (!enabled || !activePatchState) return;
    const rafId = requestAnimationFrame(() => runMeasure());
    return () => cancelAnimationFrame(rafId);
  }, [enabled, activePatchState, runMeasure]);

  const selectedItem: MeasuredStageItem | null = useMemo(() => {
    if (!snapshot || !selectedBlockId) return null;
    return snapshot.items.find((it) => it.blockId === selectedBlockId) ?? null;
  }, [snapshot, selectedBlockId]);

  // Keyboard fine-tuning (Arrow = 1%, Shift+Arrow = 0.2%, Escape = deselect)
  useEffect(() => {
    if (!enabled || !snapshot || snapshot.mode !== 'free_stage') return;

    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }

      if (e.key === 'Escape' && selectedBlockId) {
        e.preventDefault();
        onSelectBlock(null, null, snapshot.beatId);
        return;
      }

      if (!selectedItem || !selectedItem.item || selectedItem.hasMoveTo) return;
      if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) return;

      e.preventDefault();
      e.stopPropagation();
      onEnsurePausedForEdit();

      const step = e.shiftKey ? 0.2 : 1.0;
      const curX = selectedItem.item.x;
      const curY = selectedItem.item.y;
      let nextX = curX;
      let nextY = curY;
      if (e.key === 'ArrowLeft') nextX = round1(clamp(curX - step, -20, 100));
      if (e.key === 'ArrowRight') nextX = round1(clamp(curX + step, -20, 100));
      if (e.key === 'ArrowUp') nextY = round1(clamp(curY - step, -20, 100));
      if (e.key === 'ArrowDown') nextY = round1(clamp(curY + step, -20, 100));

      onCommitStageItemPatch(snapshot.beatId, selectedItem.index, { x: nextX, y: nextY });
      requestAnimationFrame(() => runMeasure());
    };

    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [
    enabled,
    snapshot,
    selectedBlockId,
    selectedItem,
    onSelectBlock,
    onEnsurePausedForEdit,
    onCommitStageItemPatch,
    runMeasure,
  ]);

  // Global pointer move / up while dragging
  useEffect(() => {
    const handlePointerMove = (e: PointerEvent) => {
      const sess = dragRef.current;
      if (!sess || !snapshot?.stageRect) return;

      const dxPct = ((e.clientX - sess.startClientX) / sess.stageClientW) * 100;
      const dyPct = ((e.clientY - sess.startClientY) / sess.stageClientH) * 100;
      const snapEnabled = !e.shiftKey;

      let nextX = sess.origX;
      let nextY = sess.origY;
      let nextW = sess.origW;
      let nextH: number | undefined = sess.origH;
      const guides: SnapGuide[] = [];

      const effectiveH = sess.origH ?? sess.measuredStartHPct;

      if (sess.mode === 'move') {
        nextX = sess.origX + dxPct;
        nextY = sess.origY + dyPct;

        if (snapEnabled) {
          const left = sess.anchor === 'center' ? nextX - nextW / 2 : nextX;
          const cx = left + nextW / 2;
          const right = left + nextW;
          const sx = findBestSnap([left, cx, right], sess.xTargets);
          if (sx.guide) {
            nextX += sx.delta;
            guides.push({ ...sx.guide, axis: 'x' });
          }

          const top = sess.anchor === 'center' ? nextY - effectiveH / 2 : nextY;
          const cy = top + effectiveH / 2;
          const bottom = top + effectiveH;
          const sy = findBestSnap([top, cy, bottom], sess.yTargets);
          if (sy.guide) {
            nextY += sy.delta;
            guides.push({ ...sy.guide, axis: 'y' });
          }
        }

        nextX = round1(clamp(nextX, -20, 100));
        nextY = round1(clamp(nextY, -20, 100));
      } else if (sess.mode === 'resize' && sess.handle) {
        const h = sess.handle;
        const hasW = h.includes('w');
        const hasE = h.includes('e');
        const hasN = h.includes('n');
        const hasS = h.includes('s');

        if (sess.anchor === 'center') {
          if (hasE) nextW = Math.max(MIN_W_PCT, sess.origW + dxPct * 2);
          if (hasW) nextW = Math.max(MIN_W_PCT, sess.origW - dxPct * 2);
          if (hasS) nextH = Math.max(MIN_H_PCT, effectiveH + dyPct * 2);
          if (hasN) nextH = Math.max(MIN_H_PCT, effectiveH - dyPct * 2);
        } else {
          if (hasE) {
            nextW = Math.max(MIN_W_PCT, sess.origW + dxPct);
          }
          if (hasW) {
            const clampedDx = Math.min(dxPct, sess.origW - MIN_W_PCT);
            nextX = sess.origX + clampedDx;
            nextW = sess.origW - clampedDx;
          }
          if (hasS) {
            nextH = Math.max(MIN_H_PCT, effectiveH + dyPct);
          }
          if (hasN) {
            const clampedDy = Math.min(dyPct, effectiveH - MIN_H_PCT);
            nextY = sess.origY + clampedDy;
            nextH = effectiveH - clampedDy;
          }
        }

        // Maintain auto height (h === undefined) on horizontal-only resize
        if (!hasN && !hasS && sess.origH === undefined) {
          nextH = undefined;
        }

        nextX = round1(clamp(nextX, -20, 100));
        nextY = round1(clamp(nextY, -20, 100));
        nextW = round1(clamp(nextW, MIN_W_PCT, 100));
        if (nextH !== undefined) {
          nextH = round1(clamp(nextH, MIN_H_PCT, 100));
        }
      }

      const patch: LiveStageItemPatch = {
        x: nextX,
        y: nextY,
        w: nextW,
        ...(nextH !== undefined ? { h: nextH } : sess.origH !== undefined ? {} : { h: undefined }),
      };

      // Safe zone overlap warnings
      const predH = nextH ?? effectiveH;
      const predRect = computePredictedCompRect(
        snapshot.stageRect,
        nextX,
        nextY,
        nextW,
        predH,
        sess.anchor
      );
      const nextWarnings: string[] = [];
      if (snapshot.safeZones.subtitle && rectsIntersect(predRect, snapshot.safeZones.subtitle, 2)) {
        nextWarnings.push('字幕帯に干渉');
      }
      if (
        !sess.allowAvatarOverlap &&
        snapshot.safeZones.avatar &&
        rectsIntersect(predRect, snapshot.safeZones.avatar, 2)
      ) {
        nextWarnings.push('アバター領域に干渉');
      }

      latestPatchRef.current = patch;
      setActiveGuides(guides);
      setWarnings(nextWarnings);

      if (rafRef.current === null) {
        rafRef.current = requestAnimationFrame(() => {
          rafRef.current = null;
          if (latestPatchRef.current && dragRef.current) {
            setActivePatchState(latestPatchRef.current);
            onDragPreview({
              beatId: dragRef.current.beatId,
              itemIndex: dragRef.current.itemIndex,
              patch: latestPatchRef.current,
            });
          }
        });
      }
    };

    const handlePointerUp = () => {
      const sess = dragRef.current;
      if (!sess) return;
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      const finalPatch = latestPatchRef.current;
      dragRef.current = null;
      latestPatchRef.current = null;
      setActiveGuides([]);
      setWarnings([]);
      setActivePatchState(null);
      onDragPreview(null);

      if (finalPatch) {
        onCommitStageItemPatch(sess.beatId, sess.itemIndex, finalPatch);
      }
      requestAnimationFrame(() => runMeasure());
    };

    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', handlePointerUp);
    window.addEventListener('pointercancel', handlePointerUp);
    return () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
      window.removeEventListener('pointercancel', handlePointerUp);
    };
  }, [snapshot, onDragPreview, onCommitStageItemPatch, runMeasure]);

  if (!enabled || !snapshot) return null;

  const { overlayBox, compWidth: cw, compHeight: ch, stageRect, stageClientRect } = snapshot;

  const startDrag = (
    e: React.PointerEvent,
    item: MeasuredStageItem,
    mode: 'move' | 'resize',
    handle?: HandleKind
  ) => {
    e.preventDefault();
    e.stopPropagation();
    onEnsurePausedForEdit();
    onSelectBlock(item.blockId, item.index, snapshot.beatId);

    if (item.hasMoveTo || !item.item || !stageRect || !stageClientRect) {
      return;
    }

    const targets = buildSnapTargets(snapshot, item.index);
    const measuredStartHPct =
      stageRect.height > 0 ? round1((item.rect.height / stageRect.height) * 100) : 20;

    dragRef.current = {
      mode,
      handle,
      beatId: snapshot.beatId,
      itemIndex: item.index,
      blockId: item.blockId,
      anchor: item.anchor,
      allowAvatarOverlap: item.allowAvatarOverlap,
      startClientX: e.clientX,
      startClientY: e.clientY,
      stageClientW: stageClientRect.width,
      stageClientH: stageClientRect.height,
      origX: item.item.x,
      origY: item.item.y,
      origW: item.item.w,
      origH: item.item.h,
      measuredStartHPct,
      xTargets: targets.xTargets,
      yTargets: targets.yTargets,
    };
    latestPatchRef.current = null;
  };

  const toOverlayPctStyle = (r: CompRect): React.CSSProperties => ({
    left: `${(r.x / cw) * 100}%`,
    top: `${(r.y / ch) * 100}%`,
    width: `${(r.width / cw) * 100}%`,
    height: `${(r.height / ch) * 100}%`,
  });

  const hasWarning = warnings.length > 0;

  return (
    <div
      data-testid="direct-manip-overlay"
      onPointerDown={(e) => {
        if (e.target === e.currentTarget) {
          onSelectBlock(null, null, snapshot.beatId);
        }
      }}
      style={{
        left: `${overlayBox.left}px`,
        top: `${overlayBox.top}px`,
        width: `${overlayBox.width}px`,
        height: `${overlayBox.height}px`,
      }}
      className="absolute z-25 select-none overflow-hidden"
    >
      {/* Non-free_stage info banner */}
      {snapshot.mode !== 'free_stage' && (
        <div
          data-testid="direct-manip-non-freestage-banner"
          className="pointer-events-none absolute top-2 left-1/2 -translate-x-1/2 px-2.5 py-1 rounded bg-black/80 border border-amber-400/45 text-[11px] font-mono text-amber-200 shadow"
        >
          選択・編集モード（このビートは {snapshot.mode === 'grid' ? '固定グリッド' : '非 free_stage'} のためドラッグ対象外）
        </div>
      )}

      {/* Stage bounds subtle dashed frame when free_stage */}
      {snapshot.mode === 'free_stage' && stageRect && (
        <div
          style={toOverlayPctStyle(stageRect)}
          className="pointer-events-none absolute border border-dashed border-cyan-400/25"
        />
      )}

      {/* Snap guide lines */}
      {snapshot.mode === 'free_stage' &&
        stageRect &&
        activeGuides.map((g, idx) => {
          const isX = g.axis === 'x';
          const compPos = isX
            ? stageRect.x + (g.pct / 100) * stageRect.width
            : stageRect.y + (g.pct / 100) * stageRect.height;
          const colorClass =
            g.kind === 'center'
              ? 'bg-fuchsia-400/90'
              : g.kind === 'sibling'
                ? 'bg-cyan-400/90'
                : 'bg-emerald-400/80';
          return (
            <div
              key={`${g.axis}_${g.pct}_${idx}`}
              style={
                isX
                  ? {
                      left: `${(compPos / cw) * 100}%`,
                      top: `${(stageRect.y / ch) * 100}%`,
                      height: `${(stageRect.height / ch) * 100}%`,
                      width: '1px',
                    }
                  : {
                      top: `${(compPos / ch) * 100}%`,
                      left: `${(stageRect.x / cw) * 100}%`,
                      width: `${(stageRect.width / cw) * 100}%`,
                      height: '1px',
                    }
              }
              className={`pointer-events-none absolute z-40 ${colorClass}`}
            />
          );
        })}

      {/* Safe zone warning highlight when overlapping */}
      {hasWarning && snapshot.safeZones.subtitle && warnings.includes('字幕帯に干渉') && (
        <div
          style={toOverlayPctStyle(snapshot.safeZones.subtitle)}
          className="pointer-events-none absolute z-30 bg-rose-500/25 border-t-2 border-rose-400"
        />
      )}
      {hasWarning && snapshot.safeZones.avatar && warnings.includes('アバター領域に干渉') && (
        <div
          style={toOverlayPctStyle(snapshot.safeZones.avatar)}
          className="pointer-events-none absolute z-30 bg-orange-500/25 border-2 border-dashed border-orange-400"
        />
      )}

      {/* Selectable free_stage items */}
      {snapshot.mode === 'free_stage' &&
        snapshot.items.map((item) => {
          const isSelected = item.blockId === selectedBlockId;
          const isHovered = item.blockId === hoveredBlockId;
          const displayX = isSelected && activePatchState?.x !== undefined ? activePatchState.x : item.item?.x;
          const displayY = isSelected && activePatchState?.y !== undefined ? activePatchState.y : item.item?.y;
          const displayW = isSelected && activePatchState?.w !== undefined ? activePatchState.w : item.item?.w;
          const displayH =
            isSelected && activePatchState && 'h' in activePatchState
              ? activePatchState.h
              : item.item?.h;

          return (
            <div
              key={item.blockId}
              data-testid={`manip-item-${item.blockId}`}
              data-selected={isSelected ? 'true' : 'false'}
              style={{
                ...toOverlayPctStyle(item.rect),
                zIndex: isSelected ? 35 : 10 + item.zIndex,
              }}
              onPointerEnter={() => setHoveredBlockId(item.blockId)}
              onPointerLeave={() =>
                setHoveredBlockId((prev) => (prev === item.blockId ? null : prev))
              }
              onPointerDown={(e) => startDrag(e, item, 'move')}
              className={`absolute transition-colors ${
                item.hasMoveTo ? 'cursor-not-allowed' : 'cursor-move'
              } ${
                isSelected
                  ? hasWarning
                    ? 'border-2 border-rose-400 bg-rose-500/10 shadow-[0_0_0_1px_rgba(251,113,133,0.6)]'
                    : item.hasMoveTo
                      ? 'border-2 border-amber-400 bg-amber-400/10'
                      : 'border-2 border-sky-400 bg-sky-400/10 shadow-[0_0_0_1px_rgba(56,189,248,0.45)]'
                  : isHovered
                    ? 'border border-dashed border-sky-300/85 bg-sky-400/5'
                    : 'border border-transparent hover:border-sky-300/60'
              }`}
            >
              {/* Top status & coordinate badge */}
              {isSelected && (
                <div
                  className={`pointer-events-none absolute -top-6 left-0 flex items-center gap-1.5 px-1.5 py-0.5 rounded text-[10px] font-mono whitespace-nowrap shadow ${
                    hasWarning
                      ? 'bg-rose-600 text-white'
                      : item.hasMoveTo
                        ? 'bg-amber-600 text-white'
                        : 'bg-sky-600 text-white'
                  }`}
                >
                  <span className="font-semibold">{item.blockId}</span>
                  {item.hasMoveTo ? (
                    <span>move_to あり（インスペクタ編集）</span>
                  ) : (
                    <span>
                      x:{displayX ?? '-'}% y:{displayY ?? '-'}% w:{displayW ?? '-'}% h:
                      {displayH !== undefined ? `${displayH}%` : 'auto'}
                    </span>
                  )}
                  {hasWarning && <span className="font-bold">⚠ {warnings.join(' / ')}</span>}
                </div>
              )}

              {/* 8 resize handles */}
              {isSelected &&
                !item.hasMoveTo &&
                HANDLE_DEFS.map((h) => (
                  <div
                    key={h.kind}
                    data-testid={`manip-handle-${h.kind}`}
                    onPointerDown={(e) => startDrag(e, item, 'resize', h.kind)}
                    style={{
                      left: `${h.fx * 100}%`,
                      top: `${h.fy * 100}%`,
                      cursor: h.cursor,
                    }}
                    className="absolute -translate-x-1/2 -translate-y-1/2 w-2.5 h-2.5 rounded-[2px] bg-white border-2 border-sky-500 shadow hover:scale-125 transition-transform"
                  />
                ))}
            </div>
          );
        })}
    </div>
  );
};
