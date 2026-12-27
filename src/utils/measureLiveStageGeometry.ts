import type { EpisodeManifest, ManifestBeat, StageItem } from '@remotion-studio/types';

export interface CompRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface ClientBox {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface MeasuredStageItem {
  blockId: string;
  index: number;
  slotId?: string;
  blockType: string;
  rect: CompRect;
  zIndex: number;
  anchor: 'top_left' | 'center';
  hasMoveTo: boolean;
  allowAvatarOverlap: boolean;
  item: StageItem | null;
}

export interface StageGeometrySnapshot {
  beatId: string;
  mode: 'free_stage' | 'grid' | 'other';
  compWidth: number;
  compHeight: number;
  /** <Player> 実描画エリアの container 内オフセット矩形（オーバーレイ配置用） */
  overlayBox: ClientBox;
  /** <Player> 実描画エリアのビューポート基準クライアント矩形 */
  surfaceClientRect: ClientBox;
  /** free_stage 親コンテナのコンポジション基準矩形（1920x1080 等） */
  stageRect: CompRect | null;
  /** free_stage 親コンテナの実画面クライアント矩形（相対差分 % 変換の母数） */
  stageClientRect: ClientBox | null;
  /** セーフゾーン実測矩形（スナップ＆干渉警告用） */
  safeZones: {
    subtitle: CompRect | null;
    avatar: CompRect | null;
  };
  /** 描画中ブロックの実測矩形一覧 */
  items: MeasuredStageItem[];
}

export function findActiveBeatAtFrame(
  manifest: EpisodeManifest | null,
  frame: number
): ManifestBeat | null {
  if (!manifest || !Array.isArray(manifest.beats) || manifest.beats.length === 0) {
    return null;
  }
  const f = Math.max(0, Math.round(frame));
  const exact = manifest.beats.find((b) => f >= b.startFrame && f <= b.endFrame);
  if (exact) return exact;
  // フォールバック: 直前のビートまたは先頭ビート
  let best: ManifestBeat | null = null;
  for (const b of manifest.beats) {
    if (b.startFrame <= f) best = b;
  }
  return best ?? manifest.beats[0] ?? null;
}

function toCompRect(
  elRect: DOMRect,
  surface: DOMRect,
  compWidth: number,
  compHeight: number
): CompRect {
  const sx = compWidth / surface.width;
  const sy = compHeight / surface.height;
  return {
    x: (elRect.left - surface.left) * sx,
    y: (elRect.top - surface.top) * sy,
    width: elRect.width * sx,
    height: elRect.height * sy,
  };
}

export function rectsIntersect(a: CompRect, b: CompRect, marginPx = 0): boolean {
  return !(
    a.x + a.width <= b.x + marginPx ||
    b.x + b.width <= a.x + marginPx ||
    a.y + a.height <= b.y + marginPx ||
    b.y + b.height <= a.y + marginPx
  );
}

/**
 * LiveRemotionStage の containerRef 配下を直接 DOM 計測し、
 * <Player> 実描画領域を基準にコンポジション座標（1920x1080 / 1080x1920）へ正規化する。
 */
export function measureLiveStageGeometry(
  containerEl: HTMLElement | null,
  manifest: EpisodeManifest | null,
  currentFrame: number,
  compWidth: number,
  compHeight: number
): StageGeometrySnapshot | null {
  if (!containerEl || !manifest) return null;

  const containerRect = containerEl.getBoundingClientRect();
  if (containerRect.width < 10 || containerRect.height < 10) return null;

  const queryRoot =
    (containerEl.querySelector('.remotion-player-sandbox') as HTMLElement | null) ?? containerEl;

  // <Player> の実描画領域をアスペクト比フィットで確実に算出（VideoAnnotationOverlay と完全同一基準）
  const aspect = compWidth / Math.max(1, compHeight);
  let surfW = containerRect.width;
  let surfH = surfW / aspect;
  if (surfH > containerRect.height) {
    surfH = containerRect.height;
    surfW = surfH * aspect;
  }
  const offsetX = (containerRect.width - surfW) / 2;
  const offsetY = (containerRect.height - surfH) / 2;

  const surface = {
    left: containerRect.left + offsetX,
    top: containerRect.top + offsetY,
    width: surfW,
    height: surfH,
  } as DOMRect;

  const overlayBox: ClientBox = {
    left: offsetX,
    top: offsetY,
    width: surfW,
    height: surfH,
  };
  const surfaceClientRect: ClientBox = {
    left: surface.left,
    top: surface.top,
    width: surfW,
    height: surfH,
  };

  const activeBeat = findActiveBeatAtFrame(manifest, currentFrame);
  const beatId = activeBeat?.beatId ?? '';
  const composed = activeBeat?.payload?.composed;
  const stageItems = Array.isArray(composed?.stage_items) ? composed.stage_items : [];

  const subtitleEl = queryRoot.querySelector('[data-qa-role="subtitle"]') as HTMLElement | null;
  const avatarEl = queryRoot.querySelector('[data-qa-role="avatar"]') as HTMLElement | null;

  const safeZones = {
    subtitle:
      subtitleEl && subtitleEl.getBoundingClientRect().height > 2
        ? toCompRect(subtitleEl.getBoundingClientRect(), surface, compWidth, compHeight)
        : null,
    avatar:
      avatarEl && avatarEl.getBoundingClientRect().width > 2
        ? toCompRect(avatarEl.getBoundingClientRect(), surface, compWidth, compHeight)
        : null,
  };

  const freeStageEl = queryRoot.querySelector(
    '[data-stage-canvas="free_stage"]'
  ) as HTMLElement | null;

  if (freeStageEl) {
    const stageDomRect = freeStageEl.getBoundingClientRect();
    const stageRect = toCompRect(stageDomRect, surface, compWidth, compHeight);
    const stageClientRect: ClientBox = {
      left: stageDomRect.left,
      top: stageDomRect.top,
      width: stageDomRect.width,
      height: stageDomRect.height,
    };

    const items: MeasuredStageItem[] = [];
    const blockEls = freeStageEl.querySelectorAll<HTMLElement>('[data-block-id]');
    blockEls.forEach((el) => {
      const blockId = el.getAttribute('data-block-id') ?? '';
      const rawIdx = el.getAttribute('data-block-index');
      const index = rawIdx !== null ? Number.parseInt(rawIdx, 10) : -1;
      const item = index >= 0 && index < stageItems.length ? stageItems[index] : null;
      const domRect = el.getBoundingClientRect();
      if (domRect.width < 1 || domRect.height < 1) return;

      const computedZ = Number.parseInt(window.getComputedStyle(el).zIndex || '0', 10);
      const zIndex = Number.isFinite(item?.z)
        ? (item!.z as number)
        : Number.isFinite(computedZ)
          ? computedZ
          : index + 1;
      const anchor: 'top_left' | 'center' = item?.anchor === 'center' ? 'center' : 'top_left';
      const hasMoveTo = Boolean(
        item?.move_to &&
          (!Array.isArray(item.move_to) || item.move_to.length > 0)
      );

      items.push({
        blockId,
        index,
        blockType: el.getAttribute('data-qa-block-type') ?? item?.type ?? 'unknown',
        rect: toCompRect(domRect, surface, compWidth, compHeight),
        zIndex,
        anchor,
        hasMoveTo,
        allowAvatarOverlap: Boolean(item?.allow_avatar_overlap),
        item,
      });
    });

    items.sort((a, b) => a.zIndex - b.zIndex || a.index - b.index);

    return {
      beatId,
      mode: 'free_stage',
      compWidth,
      compHeight,
      overlayBox,
      surfaceClientRect,
      stageRect,
      stageClientRect,
      safeZones,
      items,
    };
  }

  const slotEls = queryRoot.querySelectorAll<HTMLElement>('[data-slot-id]');
  if (slotEls.length > 0) {
    const items: MeasuredStageItem[] = [];
    slotEls.forEach((slotEl, idx) => {
      const slotId = slotEl.getAttribute('data-slot-id') ?? `slot_${idx}`;
      const domRect = slotEl.getBoundingClientRect();
      if (domRect.width < 1 || domRect.height < 1) return;
      items.push({
        blockId: slotId,
        index: idx,
        slotId,
        blockType: 'grid_slot',
        rect: toCompRect(domRect, surface, compWidth, compHeight),
        zIndex: idx + 1,
        anchor: 'top_left',
        hasMoveTo: false,
        allowAvatarOverlap: false,
        item: null,
      });
    });
    return {
      beatId,
      mode: 'grid',
      compWidth,
      compHeight,
      overlayBox,
      surfaceClientRect,
      stageRect: null,
      stageClientRect: null,
      safeZones,
      items,
    };
  }

  return {
    beatId,
    mode: 'other',
    compWidth,
    compHeight,
    overlayBox,
    surfaceClientRect,
    stageRect: null,
    stageClientRect: null,
    safeZones,
    items: [],
  };
}
