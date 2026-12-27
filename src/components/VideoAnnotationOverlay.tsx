import React, { useCallback, useEffect, useRef, useState } from 'react';
import type {
  AnnotationType,
  CompareLayoutMode,
  CoordBaseMode,
  CoordPoint,
  DirectionAnnotation,
  VideoOrientation,
} from '../types/direction';
import {
  clientToVideoCoords,
  getRenderedVideoRect,
  normalizeAngleDeg,
  resolveCoordBaseResolution,
  roundCoord,
  type RenderedVideoRect,
} from '../utils/directionUtils';

interface VideoAnnotationOverlayProps {
  videoRef: React.RefObject<HTMLVideoElement | null>;
  videoUrl: string;
  liveContainerRef?: React.RefObject<HTMLDivElement | null>;
  liveResolution?: { width: number; height: number } | null;
  videoHeightVh: number;
  orientation: VideoOrientation;
  compareMode: CompareLayoutMode;
  pickModeEnabled: boolean;
  pickTool: AnnotationType;
  coordBaseMode: CoordBaseMode;
  showAnnotations: boolean;
  annotations: DirectionAnnotation[];
  selectedAnnotationId: string | null;
  onSelectAnnotation: (annotationId: string | null) => void;
  onEnsurePausedForPick: () => number;
  onAddAnnotation: (ann: Omit<DirectionAnnotation, 'id' | 'inserted_text'>) => void;
  onUpdateAnnotation: (updated: DirectionAnnotation) => void;
  onDeleteAnnotation: (annotationId: string) => void;
  onNativeResolutionChange?: (res: { width: number; height: number }) => void;
}

type RectHandleKind = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w';

type DragTarget =
  | { kind: 'point'; id: string; orig: DirectionAnnotation }
  | { kind: 'arrow-from'; id: string; orig: DirectionAnnotation }
  | { kind: 'arrow-to'; id: string; orig: DirectionAnnotation }
  | { kind: 'box-move'; id: string; orig: DirectionAnnotation; startMouse: CoordPoint }
  | { kind: 'box-se'; id: string; orig: DirectionAnnotation }
  | { kind: 'rect-move'; id: string; orig: DirectionAnnotation; startMouse: CoordPoint }
  | { kind: 'rect-resize'; id: string; orig: DirectionAnnotation; handle: RectHandleKind }
  | { kind: 'rect-rotate'; id: string; orig: DirectionAnnotation }
  | { kind: 'circle-move'; id: string; orig: DirectionAnnotation; startMouse: CoordPoint }
  | { kind: 'circle-radius'; id: string; orig: DirectionAnnotation };

function rotateVec(dx: number, dy: number, deg: number): { x: number; y: number } {
  const rad = (deg * Math.PI) / 180;
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  return {
    x: dx * c - dy * s,
    y: dx * s + dy * c,
  };
}

function buildRectFromPoints(
  start: CoordPoint,
  end: CoordPoint,
  lockSquare: boolean
): { center: CoordPoint; width: number; height: number } {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  let ex = end.x;
  let ey = end.y;
  if (lockSquare) {
    const side = Math.max(Math.abs(dx), Math.abs(dy));
    ex = start.x + (dx >= 0 ? side : -side);
    ey = start.y + (dy >= 0 ? side : -side);
  }
  const width = roundCoord(Math.max(4, Math.abs(ex - start.x)));
  const height = roundCoord(Math.max(4, Math.abs(ey - start.y)));
  const center = {
    x: roundCoord((start.x + ex) / 2),
    y: roundCoord((start.y + ey) / 2),
  };
  return { center, width, height };
}

function hasAnnotationGeometryChanged(a: DirectionAnnotation, b: DirectionAnnotation): boolean {
  if (a.type !== b.type) return true;
  if (a.type === 'point') {
    return a.point?.x !== b.point?.x || a.point?.y !== b.point?.y;
  }
  if (a.type === 'arrow') {
    return (
      a.from?.x !== b.from?.x ||
      a.from?.y !== b.from?.y ||
      a.to?.x !== b.to?.x ||
      a.to?.y !== b.to?.y
    );
  }
  if (a.type === 'box') {
    return (
      a.box?.x !== b.box?.x ||
      a.box?.y !== b.box?.y ||
      a.box?.width !== b.box?.width ||
      a.box?.height !== b.box?.height
    );
  }
  if (a.type === 'rect') {
    return (
      a.center?.x !== b.center?.x ||
      a.center?.y !== b.center?.y ||
      a.width !== b.width ||
      a.height !== b.height ||
      (a.angle_deg ?? 0) !== (b.angle_deg ?? 0)
    );
  }
  if (a.type === 'circle') {
    return (
      a.center?.x !== b.center?.x ||
      a.center?.y !== b.center?.y ||
      a.radius !== b.radius
    );
  }
  return false;
}

const RECT_HANDLE_POSITIONS: Array<{
  kind: RectHandleKind;
  fx: number;
  fy: number;
  cursor: string;
}> = [
  { kind: 'nw', fx: -0.5, fy: -0.5, cursor: 'nwse-resize' },
  { kind: 'n', fx: 0, fy: -0.5, cursor: 'ns-resize' },
  { kind: 'ne', fx: 0.5, fy: -0.5, cursor: 'nesw-resize' },
  { kind: 'e', fx: 0.5, fy: 0, cursor: 'ew-resize' },
  { kind: 'se', fx: 0.5, fy: 0.5, cursor: 'nwse-resize' },
  { kind: 's', fx: 0, fy: 0.5, cursor: 'ns-resize' },
  { kind: 'sw', fx: -0.5, fy: 0.5, cursor: 'nesw-resize' },
  { kind: 'w', fx: -0.5, fy: 0, cursor: 'ew-resize' },
];

export const VideoAnnotationOverlay: React.FC<VideoAnnotationOverlayProps> = ({
  videoRef,
  videoUrl,
  liveContainerRef,
  liveResolution,
  videoHeightVh,
  orientation,
  compareMode,
  pickModeEnabled,
  pickTool,
  coordBaseMode,
  showAnnotations,
  annotations,
  selectedAnnotationId,
  onSelectAnnotation,
  onEnsurePausedForPick,
  onAddAnnotation,
  onUpdateAnnotation,
  onDeleteAnnotation,
  onNativeResolutionChange,
}) => {
  const [renderedRect, setRenderedRect] = useState<RenderedVideoRect | null>(null);
  const [hoverPoint, setHoverPoint] = useState<CoordPoint | null>(null);
  const [hoverClientOffset, setHoverClientOffset] = useState<{ x: number; y: number } | null>(null);
  const [isShiftPressed, setIsShiftPressed] = useState(false);

  // Two-step / drag creation draft for arrow, rect, circle, box
  const [draftStart, setDraftStart] = useState<CoordPoint | null>(null);
  const [draftTimeSec, setDraftTimeSec] = useState<number>(0);
  const draftDownClientRef = useRef<{ x: number; y: number } | null>(null);
  const isPointerDownForDraftRef = useRef(false);

  // Marker drag fine-tuning state
  const [dragTarget, setDragTarget] = useState<DragTarget | null>(null);
  const [dragPreview, setDragPreview] = useState<DirectionAnnotation | null>(null);
  const [hoveredAnnId, setHoveredAnnId] = useState<string | null>(null);

  const measureVideo = useCallback(() => {
    if (liveContainerRef?.current && liveResolution && liveResolution.width > 0 && liveResolution.height > 0) {
      const box = liveContainerRef.current.getBoundingClientRect();
      if (box.width > 0 && box.height > 0) {
        const aspect = liveResolution.width / liveResolution.height;
        let w = box.width;
        let h = w / aspect;
        if (h > box.height) {
          h = box.height;
          w = h * aspect;
        }
        const next: RenderedVideoRect = {
          left: box.left + (box.width - w) / 2,
          top: box.top + (box.height - h) / 2,
          offsetX: (box.width - w) / 2,
          offsetY: (box.height - h) / 2,
          width: w,
          height: h,
          nativeWidth: liveResolution.width,
          nativeHeight: liveResolution.height,
        };
        setRenderedRect(next);
        onNativeResolutionChange?.({ width: liveResolution.width, height: liveResolution.height });
        return;
      }
    }
    const vid = videoRef.current;
    if (!vid) {
      setRenderedRect(null);
      return;
    }
    const next = getRenderedVideoRect(vid);
    setRenderedRect(next);
    if (next && onNativeResolutionChange) {
      onNativeResolutionChange({ width: next.nativeWidth, height: next.nativeHeight });
    }
  }, [videoRef, liveContainerRef, liveResolution, onNativeResolutionChange]);

  useEffect(() => {
    const vid = videoRef.current;
    const liveEl = liveContainerRef?.current;
    if (!vid && !liveEl) return;

    measureVideo();
    const rafId = requestAnimationFrame(() => measureVideo());
    const ro = new ResizeObserver(() => measureVideo());
    if (vid) {
      ro.observe(vid);
      if (vid.parentElement) ro.observe(vid.parentElement);
      vid.addEventListener('loadedmetadata', measureVideo);
      vid.addEventListener('resize', measureVideo);
    }
    if (liveEl) {
      ro.observe(liveEl);
      if (liveEl.parentElement) ro.observe(liveEl.parentElement);
    }
    window.addEventListener('resize', measureVideo);

    return () => {
      cancelAnimationFrame(rafId);
      ro.disconnect();
      if (vid) {
        vid.removeEventListener('loadedmetadata', measureVideo);
        vid.removeEventListener('resize', measureVideo);
      }
      window.removeEventListener('resize', measureVideo);
    };
  }, [videoRef, liveContainerRef, liveResolution, videoUrl, videoHeightVh, orientation, compareMode, measureVideo]);

  // Reset in-progress draft when disabling pick mode or switching tool
  useEffect(() => {
    setDraftStart(null);
    isPointerDownForDraftRef.current = false;
    if (!pickModeEnabled) {
      setHoverPoint(null);
      setHoverClientOffset(null);
    }
  }, [pickModeEnabled, pickTool]);

  // Allow Esc to cancel an in-progress draft, and track Shift state live
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Shift') setIsShiftPressed(true);
      if (e.key === 'Escape' && draftStart) {
        setDraftStart(null);
        isPointerDownForDraftRef.current = false;
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key === 'Shift') setIsShiftPressed(false);
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [draftStart]);

  if (!renderedRect || renderedRect.width < 10 || renderedRect.height < 10) {
    return null;
  }

  const baseRes = resolveCoordBaseResolution(
    renderedRect.nativeWidth,
    renderedRect.nativeHeight,
    coordBaseMode,
    orientation
  );

  // Convert 1 CSS pixel into SVG viewBox units for consistent visual stroke/handle sizing
  const px = baseRes.width / renderedRect.width;

  const toDisplayPoint = (pt: CoordPoint, annBase: { width: number; height: number }): CoordPoint => {
    if (annBase.width === baseRes.width && annBase.height === baseRes.height) return pt;
    return {
      x: roundCoord((pt.x / Math.max(1, annBase.width)) * baseRes.width),
      y: roundCoord((pt.y / Math.max(1, annBase.height)) * baseRes.height),
    };
  };

  const toDisplayScaleX = (val: number, annBase: { width: number; height: number }): number => {
    if (annBase.width === baseRes.width) return val;
    return (val / Math.max(1, annBase.width)) * baseRes.width;
  };

  const toDisplayScaleY = (val: number, annBase: { width: number; height: number }): number => {
    if (annBase.height === baseRes.height) return val;
    return (val / Math.max(1, annBase.height)) * baseRes.height;
  };

  const getFreshVideoRect = (): RenderedVideoRect | null => {
    const vid = videoRef.current;
    return vid ? getRenderedVideoRect(vid) : renderedRect;
  };

  const handleOverlayPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const freshRect = getFreshVideoRect();
    if (!freshRect) return;
    setIsShiftPressed(e.shiftKey);

    // Handle active marker / shape manipulation first
    if (dragTarget) {
      const clamped = clientToVideoCoords(
        e.clientX,
        e.clientY,
        freshRect,
        dragTarget.orig.base_resolution,
        true
      );
      if (!clamped) return;
      const orig = dragTarget.orig;
      const bW = orig.base_resolution.width;
      const bH = orig.base_resolution.height;

      if (dragTarget.kind === 'point') {
        setDragPreview({ ...orig, point: clamped });
      } else if (dragTarget.kind === 'arrow-from') {
        setDragPreview({ ...orig, from: clamped });
      } else if (dragTarget.kind === 'arrow-to') {
        setDragPreview({ ...orig, to: clamped });
      } else if (dragTarget.kind === 'box-se' && orig.box) {
        const x1 = orig.box.x;
        const y1 = orig.box.y;
        setDragPreview({
          ...orig,
          box: {
            x: roundCoord(Math.min(x1, clamped.x)),
            y: roundCoord(Math.min(y1, clamped.y)),
            width: roundCoord(Math.max(4, Math.abs(clamped.x - x1))),
            height: roundCoord(Math.max(4, Math.abs(clamped.y - y1))),
          },
        });
      } else if (dragTarget.kind === 'box-move' && orig.box) {
        const dx = clamped.x - dragTarget.startMouse.x;
        const dy = clamped.y - dragTarget.startMouse.y;
        setDragPreview({
          ...orig,
          box: {
            ...orig.box,
            x: roundCoord(Math.min(Math.max(0, orig.box.x + dx), Math.max(0, bW - orig.box.width))),
            y: roundCoord(Math.min(Math.max(0, orig.box.y + dy), Math.max(0, bH - orig.box.height))),
          },
        });
      } else if (dragTarget.kind === 'rect-move' && orig.center) {
        const dx = clamped.x - dragTarget.startMouse.x;
        const dy = clamped.y - dragTarget.startMouse.y;
        setDragPreview({
          ...orig,
          center: {
            x: roundCoord(Math.min(bW, Math.max(0, orig.center.x + dx))),
            y: roundCoord(Math.min(bH, Math.max(0, orig.center.y + dy))),
          },
        });
      } else if (
        dragTarget.kind === 'rect-resize' &&
        orig.center &&
        typeof orig.width === 'number' &&
        typeof orig.height === 'number'
      ) {
        const angle = orig.angle_deg ?? 0;
        const localMouse = rotateVec(
          clamped.x - orig.center.x,
          clamped.y - orig.center.y,
          -angle
        );
        const minSize = 8;
        const origLeft = -orig.width / 2;
        const origRight = orig.width / 2;
        const origTop = -orig.height / 2;
        const origBottom = orig.height / 2;

        let left = origLeft;
        let right = origRight;
        let top = origTop;
        let bottom = origBottom;

        const h = dragTarget.handle;
        if (h.includes('w')) left = Math.min(origRight - minSize, localMouse.x);
        if (h.includes('e')) right = Math.max(origLeft + minSize, localMouse.x);
        if (h.includes('n')) top = Math.min(origBottom - minSize, localMouse.y);
        if (h.includes('s')) bottom = Math.max(origTop + minSize, localMouse.y);

        // Shift key locks square aspect on corner handles while keeping opposite corner pinned
        const isCorner = h === 'nw' || h === 'ne' || h === 'se' || h === 'sw';
        if (e.shiftKey && isCorner) {
          const side = Math.max(minSize, Math.max(right - left, bottom - top));
          if (h === 'se') {
            right = origLeft + side;
            bottom = origTop + side;
          } else if (h === 'nw') {
            left = origRight - side;
            top = origBottom - side;
          } else if (h === 'ne') {
            right = origLeft + side;
            top = origBottom - side;
          } else if (h === 'sw') {
            left = origRight - side;
            bottom = origTop + side;
          }
        }

        const newW = roundCoord(Math.max(minSize, right - left));
        const newH = roundCoord(Math.max(minSize, bottom - top));
        const shiftWorld = rotateVec((left + right) / 2, (top + bottom) / 2, angle);

        setDragPreview({
          ...orig,
          center: {
            x: roundCoord(orig.center.x + shiftWorld.x),
            y: roundCoord(orig.center.y + shiftWorld.y),
          },
          width: newW,
          height: newH,
        });
      } else if (dragTarget.kind === 'rect-rotate' && orig.center) {
        const rawDeg =
          (Math.atan2(clamped.y - orig.center.y, clamped.x - orig.center.x) * 180) / Math.PI + 90;
        const snapped = e.shiftKey ? Math.round(rawDeg / 15) * 15 : rawDeg;
        setDragPreview({
          ...orig,
          angle_deg: normalizeAngleDeg(snapped),
        });
      } else if (dragTarget.kind === 'circle-move' && orig.center) {
        const dx = clamped.x - dragTarget.startMouse.x;
        const dy = clamped.y - dragTarget.startMouse.y;
        setDragPreview({
          ...orig,
          center: {
            x: roundCoord(Math.min(bW, Math.max(0, orig.center.x + dx))),
            y: roundCoord(Math.min(bH, Math.max(0, orig.center.y + dy))),
          },
        });
      } else if (dragTarget.kind === 'circle-radius' && orig.center) {
        const dist = Math.hypot(clamped.x - orig.center.x, clamped.y - orig.center.y);
        setDragPreview({
          ...orig,
          radius: roundCoord(Math.max(4, Math.min(Math.max(bW, bH), dist))),
        });
      }

      setHoverPoint(clamped);
      setHoverClientOffset({
        x: Math.min(freshRect.width, Math.max(0, e.clientX - freshRect.left)),
        y: Math.min(freshRect.height, Math.max(0, e.clientY - freshRect.top)),
      });
      return;
    }

    if (!pickModeEnabled) return;

    const pt = clientToVideoCoords(
      e.clientX,
      e.clientY,
      freshRect,
      baseRes,
      isPointerDownForDraftRef.current
    );
    setHoverPoint(pt);
    if (pt) {
      setHoverClientOffset({
        x: Math.min(freshRect.width, Math.max(0, e.clientX - freshRect.left)),
        y: Math.min(freshRect.height, Math.max(0, e.clientY - freshRect.top)),
      });
    } else {
      setHoverClientOffset(null);
    }
  };

  const commitDraftShape = (startPt: CoordPoint, endPt: CoordPoint, shiftKey: boolean) => {
    if (pickTool === 'arrow') {
      onAddAnnotation({
        type: 'arrow',
        time_sec: draftTimeSec,
        from: startPt,
        to: endPt,
        base_resolution: baseRes,
      });
    } else if (pickTool === 'rect') {
      const { center, width, height } = buildRectFromPoints(startPt, endPt, shiftKey);
      onAddAnnotation({
        type: 'rect',
        time_sec: draftTimeSec,
        center,
        width,
        height,
        angle_deg: 0,
        base_resolution: baseRes,
      });
    } else if (pickTool === 'circle') {
      const radius = roundCoord(Math.max(4, Math.hypot(endPt.x - startPt.x, endPt.y - startPt.y)));
      onAddAnnotation({
        type: 'circle',
        time_sec: draftTimeSec,
        center: startPt,
        radius,
        base_resolution: baseRes,
      });
    } else if (pickTool === 'box') {
      const bx = roundCoord(Math.min(startPt.x, endPt.x));
      const by = roundCoord(Math.min(startPt.y, endPt.y));
      const bw = roundCoord(Math.max(4, Math.abs(endPt.x - startPt.x)));
      const bh = roundCoord(Math.max(4, Math.abs(endPt.y - startPt.y)));
      onAddAnnotation({
        type: 'box',
        time_sec: draftTimeSec,
        box: { x: bx, y: by, width: bw, height: bh },
        base_resolution: baseRes,
      });
    }
  };

  const handleOverlayPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    if (!pickModeEnabled) return;
    e.stopPropagation();

    const freshRect = getFreshVideoRect();
    if (!freshRect) return;
    const pt = clientToVideoCoords(e.clientX, e.clientY, freshRect, baseRes, false);
    if (!pt) return;

    const timeSec = onEnsurePausedForPick();

    if (pickTool === 'point') {
      onAddAnnotation({
        type: 'point',
        time_sec: timeSec,
        point: pt,
        base_resolution: baseRes,
      });
      return;
    }

    // Arrow / Rect / Circle / Box: if we already have a pending first click, finish on second click
    if (draftStart) {
      commitDraftShape(draftStart, pt, e.shiftKey);
      setDraftStart(null);
      isPointerDownForDraftRef.current = false;
      return;
    }

    // Start new drag or 2-click draft
    e.currentTarget.setPointerCapture(e.pointerId);
    setDraftStart(pt);
    setDraftTimeSec(timeSec);
    draftDownClientRef.current = { x: e.clientX, y: e.clientY };
    isPointerDownForDraftRef.current = true;
  };

  const handleOverlayPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (dragTarget) {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
      if (dragPreview && hasAnnotationGeometryChanged(dragTarget.orig, dragPreview)) {
        onUpdateAnnotation(dragPreview);
      }
      setDragTarget(null);
      setDragPreview(null);
      return;
    }

    if (!isPointerDownForDraftRef.current || !draftStart) return;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    isPointerDownForDraftRef.current = false;

    const downPos = draftDownClientRef.current;
    const dist = downPos ? Math.hypot(e.clientX - downPos.x, e.clientY - downPos.y) : 0;

    // Drag >= 10px completes immediately; shorter click keeps draftStart for 2-click placement
    if (dist >= 10) {
      const freshRect = getFreshVideoRect();
      if (!freshRect) return;
      const endPt = clientToVideoCoords(e.clientX, e.clientY, freshRect, baseRes, true);
      if (!endPt) return;
      commitDraftShape(draftStart, endPt, e.shiftKey);
      setDraftStart(null);
    }
  };

  const startHandleDrag = (e: React.PointerEvent, target: DragTarget) => {
    e.stopPropagation();
    e.preventDefault();
    onSelectAnnotation(target.id);
    const overlayRoot = (e.currentTarget as Element).closest('[data-annotation-overlay="true"]');
    if (overlayRoot instanceof HTMLElement) {
      overlayRoot.setPointerCapture(e.pointerId);
    }
    setDragTarget(target);
    setDragPreview(target.orig);
  };

  const displayedAnnotations = annotations.map((ann) =>
    dragPreview && dragPreview.id === ann.id ? dragPreview : ann
  );

  const shouldRenderSvg = pickModeEnabled || (showAnnotations && displayedAnnotations.length > 0);
  if (!shouldRenderSvg) return null;

  // Compute real-time dimension HUD text when drawing or manipulating rect/circle
  const draftRectPreview =
    pickModeEnabled && draftStart && hoverPoint && pickTool === 'rect'
      ? buildRectFromPoints(draftStart, hoverPoint, isShiftPressed)
      : null;

  const draftCircleRadius =
    pickModeEnabled && draftStart && hoverPoint && pickTool === 'circle'
      ? roundCoord(Math.max(1, Math.hypot(hoverPoint.x - draftStart.x, hoverPoint.y - draftStart.y)))
      : null;

  const activeShapeHud = (() => {
    if (dragPreview && dragPreview.type === 'rect' && dragPreview.center) {
      const w = Math.round(dragPreview.width ?? 0);
      const h = Math.round(dragPreview.height ?? 0);
      const ang = normalizeAngleDeg(dragPreview.angle_deg ?? 0).toFixed(1);
      return {
        primary: `W: ${w} × H: ${h} / ${ang}°`,
        secondary: `中心 (${Math.round(dragPreview.center.x)}, ${Math.round(dragPreview.center.y)})${
          dragTarget?.kind === 'rect-rotate'
            ? isShiftPressed
              ? ' · 15°スナップ中'
              : ' · Shift: 15°刻み'
            : dragTarget?.kind === 'rect-resize'
              ? isShiftPressed
                ? ' · 正方形固定中'
                : ' · Shift: 正方形'
              : ''
        }`,
      };
    }
    if (dragPreview && dragPreview.type === 'circle' && dragPreview.center) {
      const r = Math.round(dragPreview.radius ?? 0);
      return {
        primary: `R: ${r}  (Ø ${r * 2})`,
        secondary: `中心 (${Math.round(dragPreview.center.x)}, ${Math.round(dragPreview.center.y)})`,
      };
    }
    if (draftRectPreview) {
      return {
        primary: `W: ${Math.round(draftRectPreview.width)} × H: ${Math.round(draftRectPreview.height)} / 0.0°`,
        secondary: `中心 (${Math.round(draftRectPreview.center.x)}, ${Math.round(draftRectPreview.center.y)})${
          isShiftPressed ? ' · 正方形固定中' : ' · Shift: 正方形'
        }`,
      };
    }
    if (draftCircleRadius !== null && draftStart) {
      const r = Math.round(draftCircleRadius);
      return {
        primary: `R: ${r}  (Ø ${r * 2})`,
        secondary: `中心 (${Math.round(draftStart.x)}, ${Math.round(draftStart.y)})`,
      };
    }
    return null;
  })();

  const toolBannerLabel =
    pickTool === 'point'
      ? '単点'
      : pickTool === 'arrow'
        ? '矢印 (2点)'
        : pickTool === 'rect'
          ? '長方形 (Rect)'
          : pickTool === 'circle'
            ? '円 (Circle)'
            : '範囲 (Box)';

  return (
    <div
      data-annotation-overlay="true"
      style={{
        left: `${renderedRect.offsetX}px`,
        top: `${renderedRect.offsetY}px`,
        width: `${renderedRect.width}px`,
        height: `${renderedRect.height}px`,
      }}
      onPointerMove={handleOverlayPointerMove}
      onPointerDown={handleOverlayPointerDown}
      onPointerUp={handleOverlayPointerUp}
      onPointerLeave={() => {
        if (!dragTarget && !isPointerDownForDraftRef.current) {
          setHoverPoint(null);
          setHoverClientOffset(null);
        }
      }}
      className={`absolute z-20 select-none ${
        dragTarget
          ? 'pointer-events-auto cursor-grabbing'
          : pickModeEnabled
            ? 'pointer-events-auto cursor-crosshair'
            : 'pointer-events-none'
      }`}
    >
      <svg
        viewBox={`0 0 ${baseRes.width} ${baseRes.height}`}
        preserveAspectRatio="none"
        className="w-full h-full overflow-visible"
      >
        <defs>
          <marker
            id="cutcue-arrowhead"
            markerWidth="10"
            markerHeight="7"
            refX="8.5"
            refY="3.5"
            orient="auto"
          >
            <polygon points="0 0, 10 3.5, 0 7" fill="#38BDF8" />
          </marker>
          <marker
            id="cutcue-arrowhead-draft"
            markerWidth="10"
            markerHeight="7"
            refX="8.5"
            refY="3.5"
            orient="auto"
          >
            <polygon points="0 0, 10 3.5, 0 7" fill="#FBBF24" />
          </marker>
        </defs>

        {/* Crosshair guide lines when Pick Mode is active */}
        {pickModeEnabled && hoverPoint && !dragTarget && (
          <g className="pointer-events-none">
            <line
              x1={hoverPoint.x}
              y1={0}
              x2={hoverPoint.x}
              y2={baseRes.height}
              stroke="rgba(56, 189, 248, 0.42)"
              strokeWidth={1 * px}
              strokeDasharray={`${4 * px} ${4 * px}`}
            />
            <line
              x1={0}
              y1={hoverPoint.y}
              x2={baseRes.width}
              y2={hoverPoint.y}
              stroke="rgba(56, 189, 248, 0.42)"
              strokeWidth={1 * px}
              strokeDasharray={`${4 * px} ${4 * px}`}
            />
          </g>
        )}

        {/* In-progress Arrow rubber-band draft */}
        {pickModeEnabled && draftStart && hoverPoint && pickTool === 'arrow' && (
          <g className="pointer-events-none">
            <line
              x1={draftStart.x}
              y1={draftStart.y}
              x2={hoverPoint.x}
              y2={hoverPoint.y}
              stroke="#FBBF24"
              strokeWidth={2.5 * px}
              strokeDasharray={`${6 * px} ${4 * px}`}
              markerEnd="url(#cutcue-arrowhead-draft)"
            />
            <circle
              cx={draftStart.x}
              cy={draftStart.y}
              r={5 * px}
              fill="#FBBF24"
              stroke="#0B0D11"
              strokeWidth={1.5 * px}
            />
          </g>
        )}

        {/* In-progress Rect rubber-band draft */}
        {draftRectPreview && (
          <g className="pointer-events-none">
            <rect
              x={draftRectPreview.center.x - draftRectPreview.width / 2}
              y={draftRectPreview.center.y - draftRectPreview.height / 2}
              width={draftRectPreview.width}
              height={draftRectPreview.height}
              fill="rgba(251, 191, 36, 0.14)"
              stroke="#FBBF24"
              strokeWidth={2 * px}
              strokeDasharray={`${6 * px} ${4 * px}`}
            />
            {/* Center reticle */}
            <line
              x1={draftRectPreview.center.x - 6 * px}
              y1={draftRectPreview.center.y}
              x2={draftRectPreview.center.x + 6 * px}
              y2={draftRectPreview.center.y}
              stroke="#FBBF24"
              strokeWidth={1.4 * px}
            />
            <line
              x1={draftRectPreview.center.x}
              y1={draftRectPreview.center.y - 6 * px}
              x2={draftRectPreview.center.x}
              y2={draftRectPreview.center.y + 6 * px}
              stroke="#FBBF24"
              strokeWidth={1.4 * px}
            />
          </g>
        )}

        {/* In-progress Circle rubber-band draft */}
        {draftCircleRadius !== null && draftStart && hoverPoint && (
          <g className="pointer-events-none">
            <circle
              cx={draftStart.x}
              cy={draftStart.y}
              r={draftCircleRadius}
              fill="rgba(251, 191, 36, 0.14)"
              stroke="#FBBF24"
              strokeWidth={2 * px}
              strokeDasharray={`${6 * px} ${4 * px}`}
            />
            <line
              x1={draftStart.x}
              y1={draftStart.y}
              x2={hoverPoint.x}
              y2={hoverPoint.y}
              stroke="#FBBF24"
              strokeWidth={1.4 * px}
              strokeDasharray={`${4 * px} ${3 * px}`}
            />
            <circle
              cx={draftStart.x}
              cy={draftStart.y}
              r={4 * px}
              fill="#FBBF24"
              stroke="#0B0D11"
              strokeWidth={1.2 * px}
            />
          </g>
        )}

        {/* In-progress Box rubber-band draft */}
        {pickModeEnabled && draftStart && hoverPoint && pickTool === 'box' && (
          <g className="pointer-events-none">
            <rect
              x={Math.min(draftStart.x, hoverPoint.x)}
              y={Math.min(draftStart.y, hoverPoint.y)}
              width={Math.abs(hoverPoint.x - draftStart.x)}
              height={Math.abs(hoverPoint.y - draftStart.y)}
              fill="rgba(251, 191, 36, 0.14)"
              stroke="#FBBF24"
              strokeWidth={2 * px}
              strokeDasharray={`${6 * px} ${4 * px}`}
            />
          </g>
        )}

        {/* Saved & Active Cue Annotations */}
        {showAnnotations &&
          displayedAnnotations.map((ann, idx) => {
            const isSelected = selectedAnnotationId === ann.id;
            const isHovered = hoveredAnnId === ann.id || dragTarget?.id === ann.id;
            const indexLabel = `#${idx + 1}`;
            const accentStroke = isSelected ? '#FBBF24' : '#38BDF8';
            const accentFill = isSelected
              ? 'rgba(251, 191, 36, 0.16)'
              : 'rgba(56, 189, 248, 0.12)';

            if (ann.type === 'point' && ann.point) {
              const p = toDisplayPoint(ann.point, ann.base_resolution);
              const delX = Math.min(baseRes.width - 14 * px, p.x + 16 * px);
              const delY = Math.max(14 * px, p.y - 16 * px);

              return (
                <g
                  key={ann.id}
                  onPointerEnter={() => setHoveredAnnId(ann.id)}
                  onPointerLeave={() => setHoveredAnnId((cur) => (cur === ann.id ? null : cur))}
                >
                  <circle
                    cx={p.x}
                    cy={p.y}
                    r={13 * px}
                    fill={accentFill}
                    stroke={accentStroke}
                    strokeWidth={(isSelected ? 2.4 : 2) * px}
                    className="pointer-events-auto cursor-grab"
                    onPointerDown={(e) =>
                      startHandleDrag(e, { kind: 'point', id: ann.id, orig: ann })
                    }
                  />
                  <circle
                    cx={p.x}
                    cy={p.y}
                    r={3.5 * px}
                    fill="#F8FAFC"
                    stroke="#0B0D11"
                    strokeWidth={1.2 * px}
                    className="pointer-events-none"
                  />
                  <g className="pointer-events-none">
                    <rect
                      x={p.x + 12 * px}
                      y={p.y + 6 * px}
                      width={92 * px}
                      height={19 * px}
                      rx={3 * px}
                      fill="rgba(11, 13, 17, 0.88)"
                      stroke={isSelected ? 'rgba(251, 191, 36, 0.7)' : 'rgba(56, 189, 248, 0.55)'}
                      strokeWidth={1 * px}
                    />
                    <text
                      x={p.x + 17 * px}
                      y={p.y + 19 * px}
                      fill="#E6EAF2"
                      fontSize={10.5 * px}
                      fontFamily="JetBrains Mono, monospace"
                    >
                      {indexLabel} ({Math.round(ann.point.x)},{Math.round(ann.point.y)})
                    </text>
                  </g>

                  <g
                    className={`pointer-events-auto cursor-pointer transition-opacity ${
                      isHovered || isSelected || pickModeEnabled ? 'opacity-100' : 'opacity-70'
                    }`}
                    onClick={(e) => {
                      e.stopPropagation();
                      onDeleteAnnotation(ann.id);
                    }}
                    onPointerDown={(e) => e.stopPropagation()}
                  >
                    <circle
                      cx={delX}
                      cy={delY}
                      r={8.5 * px}
                      fill="#13161C"
                      stroke="#F43F5E"
                      strokeWidth={1.4 * px}
                    />
                    <path
                      d={`M ${delX - 3 * px} ${delY - 3 * px} L ${delX + 3 * px} ${delY + 3 * px} M ${delX + 3 * px} ${delY - 3 * px} L ${delX - 3 * px} ${delY + 3 * px}`}
                      stroke="#FDA4AF"
                      strokeWidth={1.6 * px}
                      strokeLinecap="round"
                    />
                  </g>
                </g>
              );
            }

            if (ann.type === 'arrow' && ann.from && ann.to) {
              const p1 = toDisplayPoint(ann.from, ann.base_resolution);
              const p2 = toDisplayPoint(ann.to, ann.base_resolution);
              const midX = (p1.x + p2.x) / 2;
              const midY = (p1.y + p2.y) / 2;
              const delX = midX;
              const delY = Math.max(14 * px, midY - 14 * px);

              return (
                <g
                  key={ann.id}
                  onPointerEnter={() => setHoveredAnnId(ann.id)}
                  onPointerLeave={() => setHoveredAnnId((cur) => (cur === ann.id ? null : cur))}
                >
                  <line
                    x1={p1.x}
                    y1={p1.y}
                    x2={p2.x}
                    y2={p2.y}
                    stroke="rgba(6, 8, 12, 0.78)"
                    strokeWidth={5.5 * px}
                    strokeLinecap="round"
                    className="pointer-events-none"
                  />
                  <line
                    x1={p1.x}
                    y1={p1.y}
                    x2={p2.x}
                    y2={p2.y}
                    stroke={accentStroke}
                    strokeWidth={2.8 * px}
                    strokeLinecap="round"
                    markerEnd={isSelected ? 'url(#cutcue-arrowhead-draft)' : 'url(#cutcue-arrowhead)'}
                    className="pointer-events-none"
                  />
                  <circle
                    cx={p1.x}
                    cy={p1.y}
                    r={7 * px}
                    fill="#0EA5E9"
                    stroke="#F8FAFC"
                    strokeWidth={1.8 * px}
                    className="pointer-events-auto cursor-grab"
                    onPointerDown={(e) =>
                      startHandleDrag(e, { kind: 'arrow-from', id: ann.id, orig: ann })
                    }
                  />
                  <circle
                    cx={p2.x}
                    cy={p2.y}
                    r={7 * px}
                    fill="#F59E0B"
                    stroke="#F8FAFC"
                    strokeWidth={1.8 * px}
                    className="pointer-events-auto cursor-grab"
                    onPointerDown={(e) =>
                      startHandleDrag(e, { kind: 'arrow-to', id: ann.id, orig: ann })
                    }
                  />

                  <g className="pointer-events-none">
                    <rect
                      x={midX - 60 * px}
                      y={midY + 8 * px}
                      width={120 * px}
                      height={18 * px}
                      rx={3 * px}
                      fill="rgba(11, 13, 17, 0.88)"
                      stroke={isSelected ? 'rgba(251, 191, 36, 0.7)' : 'rgba(56, 189, 248, 0.55)'}
                      strokeWidth={1 * px}
                    />
                    <text
                      x={midX}
                      y={midY + 20 * px}
                      textAnchor="middle"
                      fill="#E6EAF2"
                      fontSize={10 * px}
                      fontFamily="JetBrains Mono, monospace"
                    >
                      {indexLabel} ({Math.round(ann.from.x)},{Math.round(ann.from.y)})→({Math.round(ann.to.x)},{Math.round(ann.to.y)})
                    </text>
                  </g>

                  <g
                    className={`pointer-events-auto cursor-pointer transition-opacity ${
                      isHovered || isSelected || pickModeEnabled ? 'opacity-100' : 'opacity-70'
                    }`}
                    onClick={(e) => {
                      e.stopPropagation();
                      onDeleteAnnotation(ann.id);
                    }}
                    onPointerDown={(e) => e.stopPropagation()}
                  >
                    <circle
                      cx={delX}
                      cy={delY}
                      r={8.5 * px}
                      fill="#13161C"
                      stroke="#F43F5E"
                      strokeWidth={1.4 * px}
                    />
                    <path
                      d={`M ${delX - 3 * px} ${delY - 3 * px} L ${delX + 3 * px} ${delY + 3 * px} M ${delX + 3 * px} ${delY - 3 * px} L ${delX - 3 * px} ${delY + 3 * px}`}
                      stroke="#FDA4AF"
                      strokeWidth={1.6 * px}
                      strokeLinecap="round"
                    />
                  </g>
                </g>
              );
            }

            if (
              ann.type === 'rect' &&
              ann.center &&
              typeof ann.width === 'number' &&
              typeof ann.height === 'number'
            ) {
              const c = toDisplayPoint(ann.center, ann.base_resolution);
              const rw = Math.max(4 * px, toDisplayScaleX(ann.width, ann.base_resolution));
              const rh = Math.max(4 * px, toDisplayScaleY(ann.height, ann.base_resolution));
              const angle = normalizeAngleDeg(ann.angle_deg ?? 0);
              const rotStem = 26 * px;
              const delLocalX = rw / 2 + 12 * px;
              const delLocalY = -rh / 2 - 12 * px;

              return (
                <g
                  key={ann.id}
                  transform={`translate(${c.x}, ${c.y}) rotate(${angle})`}
                  onPointerEnter={() => setHoveredAnnId(ann.id)}
                  onPointerLeave={() => setHoveredAnnId((cur) => (cur === ann.id ? null : cur))}
                >
                  {/* Contrast halo outline */}
                  <rect
                    x={-rw / 2}
                    y={-rh / 2}
                    width={rw}
                    height={rh}
                    fill="none"
                    stroke="rgba(6, 8, 12, 0.72)"
                    strokeWidth={4.5 * px}
                    className="pointer-events-none"
                  />

                  {/* Draggable Rect Body */}
                  <rect
                    x={-rw / 2}
                    y={-rh / 2}
                    width={rw}
                    height={rh}
                    fill={accentFill}
                    stroke={accentStroke}
                    strokeWidth={(isSelected ? 2.4 : 2) * px}
                    className="pointer-events-auto cursor-move"
                    onPointerDown={(e) => {
                      const freshRect = getFreshVideoRect();
                      if (!freshRect) return;
                      const mousePt = clientToVideoCoords(
                        e.clientX,
                        e.clientY,
                        freshRect,
                        ann.base_resolution,
                        true
                      );
                      if (!mousePt) return;
                      startHandleDrag(e, {
                        kind: 'rect-move',
                        id: ann.id,
                        orig: ann,
                        startMouse: mousePt,
                      });
                    }}
                  />

                  {/* Center crosshair mark */}
                  <g className="pointer-events-none">
                    <line
                      x1={-5 * px}
                      y1={0}
                      x2={5 * px}
                      y2={0}
                      stroke={accentStroke}
                      strokeWidth={1.3 * px}
                    />
                    <line
                      x1={0}
                      y1={-5 * px}
                      x2={0}
                      y2={5 * px}
                      stroke={accentStroke}
                      strokeWidth={1.3 * px}
                    />
                  </g>

                  {/* Rotation stem & handle */}
                  <line
                    x1={0}
                    y1={-rh / 2}
                    x2={0}
                    y2={-rh / 2 - rotStem}
                    stroke={accentStroke}
                    strokeWidth={1.6 * px}
                    className="pointer-events-none"
                  />
                  <g
                    className="pointer-events-auto cursor-grab"
                    onPointerDown={(e) =>
                      startHandleDrag(e, { kind: 'rect-rotate', id: ann.id, orig: ann })
                    }
                  >
                    <circle
                      cx={0}
                      cy={-rh / 2 - rotStem}
                      r={7 * px}
                      fill="#13161C"
                      stroke="#FBBF24"
                      strokeWidth={2 * px}
                    />
                    <circle cx={0} cy={-rh / 2 - rotStem} r={2.2 * px} fill="#FBBF24" />
                  </g>

                  {/* 8 Corner + Edge Resize Handles */}
                  {RECT_HANDLE_POSITIONS.map((hp) => {
                    const isCorner = hp.fx !== 0 && hp.fy !== 0;
                    const size = (isCorner ? 10 : 8.5) * px;
                    return (
                      <rect
                        key={hp.kind}
                        x={hp.fx * rw - size / 2}
                        y={hp.fy * rh - size / 2}
                        width={size}
                        height={size}
                        rx={isCorner ? 2 * px : 4 * px}
                        fill={isCorner ? '#F8FAFC' : '#38BDF8'}
                        stroke="#0B0D11"
                        strokeWidth={1.5 * px}
                        style={{ cursor: hp.cursor }}
                        className="pointer-events-auto"
                        onPointerDown={(e) =>
                          startHandleDrag(e, {
                            kind: 'rect-resize',
                            id: ann.id,
                            orig: ann,
                            handle: hp.kind,
                          })
                        }
                      />
                    );
                  })}

                  {/* Compact Dimension Label below shape */}
                  <g className="pointer-events-none">
                    <rect
                      x={-72 * px}
                      y={rh / 2 + 8 * px}
                      width={144 * px}
                      height={18 * px}
                      rx={3 * px}
                      fill="rgba(11, 13, 17, 0.9)"
                      stroke={isSelected ? 'rgba(251, 191, 36, 0.7)' : 'rgba(56, 189, 248, 0.55)'}
                      strokeWidth={1 * px}
                    />
                    <text
                      x={0}
                      y={rh / 2 + 20 * px}
                      textAnchor="middle"
                      fill="#E6EAF2"
                      fontSize={10 * px}
                      fontFamily="JetBrains Mono, monospace"
                    >
                      {indexLabel} {Math.round(ann.width)}×{Math.round(ann.height)} / {angle.toFixed(1)}°
                    </text>
                  </g>

                  {/* Delete X button */}
                  <g
                    className={`pointer-events-auto cursor-pointer transition-opacity ${
                      isHovered || isSelected || pickModeEnabled ? 'opacity-100' : 'opacity-75'
                    }`}
                    onClick={(e) => {
                      e.stopPropagation();
                      onDeleteAnnotation(ann.id);
                    }}
                    onPointerDown={(e) => e.stopPropagation()}
                  >
                    <circle
                      cx={delLocalX}
                      cy={delLocalY}
                      r={8.5 * px}
                      fill="#13161C"
                      stroke="#F43F5E"
                      strokeWidth={1.4 * px}
                    />
                    <path
                      d={`M ${delLocalX - 3 * px} ${delLocalY - 3 * px} L ${delLocalX + 3 * px} ${delLocalY + 3 * px} M ${delLocalX + 3 * px} ${delLocalY - 3 * px} L ${delLocalX - 3 * px} ${delLocalY + 3 * px}`}
                      stroke="#FDA4AF"
                      strokeWidth={1.6 * px}
                      strokeLinecap="round"
                    />
                  </g>
                </g>
              );
            }

            if (ann.type === 'circle' && ann.center && typeof ann.radius === 'number') {
              const c = toDisplayPoint(ann.center, ann.base_resolution);
              const r = Math.max(4 * px, toDisplayScaleX(ann.radius, ann.base_resolution));
              const delX = Math.min(baseRes.width - 10 * px, c.x + r * 0.72 + 8 * px);
              const delY = Math.max(10 * px, c.y - r * 0.72 - 8 * px);

              const cardinalHandles = [
                { key: 'n', x: c.x, y: c.y - r, cursor: 'ns-resize' },
                { key: 'e', x: c.x + r, y: c.y, cursor: 'ew-resize' },
                { key: 's', x: c.x, y: c.y + r, cursor: 'ns-resize' },
                { key: 'w', x: c.x - r, y: c.y, cursor: 'ew-resize' },
              ];

              return (
                <g
                  key={ann.id}
                  onPointerEnter={() => setHoveredAnnId(ann.id)}
                  onPointerLeave={() => setHoveredAnnId((cur) => (cur === ann.id ? null : cur))}
                >
                  {/* Contrast halo */}
                  <circle
                    cx={c.x}
                    cy={c.y}
                    r={r}
                    fill="none"
                    stroke="rgba(6, 8, 12, 0.72)"
                    strokeWidth={4.5 * px}
                    className="pointer-events-none"
                  />

                  {/* Draggable Circle Body */}
                  <circle
                    cx={c.x}
                    cy={c.y}
                    r={r}
                    fill={accentFill}
                    stroke={accentStroke}
                    strokeWidth={(isSelected ? 2.4 : 2) * px}
                    className="pointer-events-auto cursor-move"
                    onPointerDown={(e) => {
                      const freshRect = getFreshVideoRect();
                      if (!freshRect) return;
                      const mousePt = clientToVideoCoords(
                        e.clientX,
                        e.clientY,
                        freshRect,
                        ann.base_resolution,
                        true
                      );
                      if (!mousePt) return;
                      startHandleDrag(e, {
                        kind: 'circle-move',
                        id: ann.id,
                        orig: ann,
                        startMouse: mousePt,
                      });
                    }}
                  />

                  {/* Radius dashed guide line + center mark */}
                  <g className="pointer-events-none">
                    <line
                      x1={c.x}
                      y1={c.y}
                      x2={c.x + r}
                      y2={c.y}
                      stroke={accentStroke}
                      strokeWidth={1.2 * px}
                      strokeDasharray={`${4 * px} ${3 * px}`}
                      opacity={0.75}
                    />
                    <circle
                      cx={c.x}
                      cy={c.y}
                      r={3.2 * px}
                      fill="#F8FAFC"
                      stroke="#0B0D11"
                      strokeWidth={1.2 * px}
                    />
                  </g>

                  {/* 4 Perimeter Radius Handles */}
                  {cardinalHandles.map((ch) => (
                    <circle
                      key={ch.key}
                      cx={ch.x}
                      cy={ch.y}
                      r={5.5 * px}
                      fill="#F8FAFC"
                      stroke="#0B0D11"
                      strokeWidth={1.6 * px}
                      style={{ cursor: ch.cursor }}
                      className="pointer-events-auto"
                      onPointerDown={(e) =>
                        startHandleDrag(e, { kind: 'circle-radius', id: ann.id, orig: ann })
                      }
                    />
                  ))}

                  {/* Compact Label below circle */}
                  <g className="pointer-events-none">
                    <rect
                      x={c.x - 62 * px}
                      y={c.y + r + 8 * px}
                      width={124 * px}
                      height={18 * px}
                      rx={3 * px}
                      fill="rgba(11, 13, 17, 0.9)"
                      stroke={isSelected ? 'rgba(251, 191, 36, 0.7)' : 'rgba(56, 189, 248, 0.55)'}
                      strokeWidth={1 * px}
                    />
                    <text
                      x={c.x}
                      y={c.y + r + 20 * px}
                      textAnchor="middle"
                      fill="#E6EAF2"
                      fontSize={10 * px}
                      fontFamily="JetBrains Mono, monospace"
                    >
                      {indexLabel} R:{Math.round(ann.radius)} ({Math.round(ann.center.x)},{Math.round(ann.center.y)})
                    </text>
                  </g>

                  {/* Delete X button */}
                  <g
                    className={`pointer-events-auto cursor-pointer transition-opacity ${
                      isHovered || isSelected || pickModeEnabled ? 'opacity-100' : 'opacity-75'
                    }`}
                    onClick={(e) => {
                      e.stopPropagation();
                      onDeleteAnnotation(ann.id);
                    }}
                    onPointerDown={(e) => e.stopPropagation()}
                  >
                    <circle
                      cx={delX}
                      cy={delY}
                      r={8.5 * px}
                      fill="#13161C"
                      stroke="#F43F5E"
                      strokeWidth={1.4 * px}
                    />
                    <path
                      d={`M ${delX - 3 * px} ${delY - 3 * px} L ${delX + 3 * px} ${delY + 3 * px} M ${delX + 3 * px} ${delY - 3 * px} L ${delX - 3 * px} ${delY + 3 * px}`}
                      stroke="#FDA4AF"
                      strokeWidth={1.6 * px}
                      strokeLinecap="round"
                    />
                  </g>
                </g>
              );
            }

            if (ann.type === 'box' && ann.box) {
              const tl = toDisplayPoint({ x: ann.box.x, y: ann.box.y }, ann.base_resolution);
              const br = toDisplayPoint(
                { x: ann.box.x + ann.box.width, y: ann.box.y + ann.box.height },
                ann.base_resolution
              );
              const bw = Math.max(2 * px, br.x - tl.x);
              const bh = Math.max(2 * px, br.y - tl.y);
              const delX = Math.min(baseRes.width - 10 * px, tl.x + bw);
              const delY = Math.max(10 * px, tl.y);

              return (
                <g
                  key={ann.id}
                  onPointerEnter={() => setHoveredAnnId(ann.id)}
                  onPointerLeave={() => setHoveredAnnId((cur) => (cur === ann.id ? null : cur))}
                >
                  <rect
                    x={tl.x}
                    y={tl.y}
                    width={bw}
                    height={bh}
                    fill={accentFill}
                    stroke={accentStroke}
                    strokeWidth={2 * px}
                    strokeDasharray={`${6 * px} ${3 * px}`}
                    className="pointer-events-auto cursor-move"
                    onPointerDown={(e) => {
                      const freshRect = getFreshVideoRect();
                      if (!freshRect) return;
                      const mousePt = clientToVideoCoords(
                        e.clientX,
                        e.clientY,
                        freshRect,
                        ann.base_resolution,
                        true
                      );
                      if (!mousePt) return;
                      startHandleDrag(e, {
                        kind: 'box-move',
                        id: ann.id,
                        orig: ann,
                        startMouse: mousePt,
                      });
                    }}
                  />
                  <rect
                    x={tl.x + bw - 6 * px}
                    y={tl.y + bh - 6 * px}
                    width={12 * px}
                    height={12 * px}
                    rx={2 * px}
                    fill="#F59E0B"
                    stroke="#0B0D11"
                    strokeWidth={1.5 * px}
                    className="pointer-events-auto cursor-nwse-resize"
                    onPointerDown={(e) =>
                      startHandleDrag(e, { kind: 'box-se', id: ann.id, orig: ann })
                    }
                  />
                  <g className="pointer-events-none">
                    <rect
                      x={tl.x}
                      y={Math.max(0, tl.y - 21 * px)}
                      width={132 * px}
                      height={18 * px}
                      rx={3 * px}
                      fill="rgba(11, 13, 17, 0.88)"
                      stroke="rgba(56, 189, 248, 0.55)"
                      strokeWidth={1 * px}
                    />
                    <text
                      x={tl.x + 6 * px}
                      y={Math.max(13 * px, tl.y - 8 * px)}
                      fill="#E6EAF2"
                      fontSize={10 * px}
                      fontFamily="JetBrains Mono, monospace"
                    >
                      {indexLabel} {Math.round(ann.box.x)},{Math.round(ann.box.y)} {Math.round(ann.box.width)}×{Math.round(ann.box.height)}
                    </text>
                  </g>
                  <g
                    className={`pointer-events-auto cursor-pointer transition-opacity ${
                      isHovered || isSelected || pickModeEnabled ? 'opacity-100' : 'opacity-70'
                    }`}
                    onClick={(e) => {
                      e.stopPropagation();
                      onDeleteAnnotation(ann.id);
                    }}
                    onPointerDown={(e) => e.stopPropagation()}
                  >
                    <circle
                      cx={delX}
                      cy={delY}
                      r={8.5 * px}
                      fill="#13161C"
                      stroke="#F43F5E"
                      strokeWidth={1.4 * px}
                    />
                    <path
                      d={`M ${delX - 3 * px} ${delY - 3 * px} L ${delX + 3 * px} ${delY + 3 * px} M ${delX + 3 * px} ${delY - 3 * px} L ${delX - 3 * px} ${delY + 3 * px}`}
                      stroke="#FDA4AF"
                      strokeWidth={1.6 * px}
                      strokeLinecap="round"
                    />
                  </g>
                </g>
              );
            }

            return null;
          })}
      </svg>

      {/* Crisp Live Coordinate & Shape Dimension HUD */}
      {(pickModeEnabled || dragTarget) && hoverPoint && hoverClientOffset && (
        <div
          style={{
            left: `${
              hoverClientOffset.x > renderedRect.width - 205
                ? Math.max(6, hoverClientOffset.x - 196)
                : Math.min(Math.max(6, renderedRect.width - 180), hoverClientOffset.x + 14)
            }px`,
            top: `${
              hoverClientOffset.y < 52 ? hoverClientOffset.y + 16 : hoverClientOffset.y - 46
            }px`,
          }}
          className="pointer-events-none absolute z-30 px-2.5 py-1.5 rounded bg-[#0B0D11]/94 border border-sky-400/55 shadow-lg whitespace-nowrap"
        >
          {activeShapeHud ? (
            <>
              <div className="text-[11px] font-mono tabular-nums font-medium text-amber-300">
                {activeShapeHud.primary}
              </div>
              <div className="text-[10px] font-mono tabular-nums text-[#CBD5E1]">
                {activeShapeHud.secondary}
              </div>
            </>
          ) : (
            <>
              <div className="text-[11px] font-mono tabular-nums text-[#F8FAFC]">
                x: <span className="text-sky-300">{Math.round(hoverPoint.x)}</span>
                <span className="text-[#4B5563] mx-1.5">·</span>
                y: <span className="text-sky-300">{Math.round(hoverPoint.y)}</span>
              </div>
              {pickModeEnabled && !dragTarget && (
                <div className="text-[10px] text-[#94A3B8]">
                  {pickTool === 'point'
                    ? 'クリックで単点取得'
                    : draftStart
                      ? pickTool === 'arrow'
                        ? '終点をクリック（Escで解除）'
                        : pickTool === 'circle'
                          ? '外周をクリックで半径確定（Escで解除）'
                          : '対角をクリック（Shift: 正方形 / Escで解除）'
                      : pickTool === 'arrow'
                        ? '始点をクリックまたはドラッグ'
                        : pickTool === 'circle'
                          ? '中心からドラッグ（または2点クリック）'
                          : 'ドラッグで長方形（Shift: 正方形）'}
                </div>
              )}
            </>
          )}
        </div>
      )}

      {/* Compact active Pick Mode status banner in top-left of rendered video frame */}
      {pickModeEnabled && (
        <div className="pointer-events-none absolute top-2 left-2 z-20 px-2.5 py-1 rounded bg-[#0B0D11]/85 border border-sky-400/45 text-[11px] font-mono tabular-nums text-sky-200 flex items-center gap-2">
          <span>座標・図形: {toolBannerLabel}</span>
          <span className="text-[#4B5563]">·</span>
          <span className="text-[#94A3B8]">
            {baseRes.width}×{baseRes.height}
          </span>
        </div>
      )}
    </div>
  );
};
