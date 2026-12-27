import type { DirectionSheet, EpisodeSummary, RenderMeta, RenderProfile } from '../types/direction';
import {
  decodeSubtitleBytes,
  formatTimecode,
  normalizeUploadedSheet,
} from './directionUtils';

// ============================================================================
// File System Access API minimal TypeScript declarations (not always in lib.dom)
// ============================================================================

export type DirectoryPermissionMode = 'read' | 'readwrite';

export interface FileSystemHandlePermissionDescriptor {
  mode?: DirectoryPermissionMode;
}

export interface DirectoryHandleWithPermission extends FileSystemDirectoryHandle {
  queryPermission?: (
    descriptor?: FileSystemHandlePermissionDescriptor
  ) => Promise<PermissionState>;
  requestPermission?: (
    descriptor?: FileSystemHandlePermissionDescriptor
  ) => Promise<PermissionState>;
}

interface WindowWithDirectoryPicker extends Window {
  showDirectoryPicker?: (options?: {
    id?: string;
    mode?: DirectoryPermissionMode;
    startIn?: FileSystemHandle | 'desktop' | 'documents' | 'downloads' | 'music' | 'pictures' | 'videos';
  }) => Promise<FileSystemDirectoryHandle>;
}

export interface StoredFolderRecord {
  key: string;
  episodeKey?: string;
  folderName: string;
  episodeId: string;
  handle: FileSystemDirectoryHandle;
  updatedAt: string;
}

export interface DiscoveredFile {
  file: File;
  relativePath: string;
}

export interface SelectedLocalFiles {
  videoFile: File | null;
  compareFile: File | null;
  sheetFile: File | null;
  srtFile: File | null;
  renderMetaFile: File | null;
  detectedNames: string[];
  inferredEpisodeName: string;
}

export interface ScannedFolderResult extends SelectedLocalFiles {
  folderName: string;
  discoveredFiles: DiscoveredFile[];
}

// ============================================================================
// Constants
// ============================================================================

const DB_NAME = 'cutcue_local_folders_v1';
const DB_VERSION = 1;
const STORE_NAME = 'handles';
export const LAST_FOLDER_KEY = '__last__';

export const SKIPPED_DIR_NAMES = new Set(['node_modules', '.git', '__MACOSX', '.DS_Store']);
export const MAX_TRAVERSE_DEPTH = 6;
export const MAX_TRAVERSE_FILES = 500;

// ============================================================================
// Browser capability & permission helpers
// ============================================================================

export function isDirectoryPickerSupported(): boolean {
  return typeof window !== 'undefined' && 'showDirectoryPicker' in window;
}

export async function pickLocalDirectory(): Promise<FileSystemDirectoryHandle | null> {
  if (!isDirectoryPickerSupported()) return null;
  const win = window as WindowWithDirectoryPicker;
  if (typeof win.showDirectoryPicker !== 'function') return null;

  try {
    return await win.showDirectoryPicker({ mode: 'read' });
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      return null;
    }
    throw err;
  }
}

export async function ensureDirectoryReadPermission(
  handle: FileSystemDirectoryHandle,
  options: { allowPrompt: boolean }
): Promise<boolean> {
  const permHandle = handle as DirectoryHandleWithPermission;

  try {
    if (typeof permHandle.queryPermission === 'function') {
      const current = await permHandle.queryPermission({ mode: 'read' });
      if (current === 'granted') return true;
      if (!options.allowPrompt) return false;
      if (typeof permHandle.requestPermission === 'function') {
        const next = await permHandle.requestPermission({ mode: 'read' });
        return next === 'granted';
      }
      return false;
    }

    if (options.allowPrompt && typeof permHandle.requestPermission === 'function') {
      const next = await permHandle.requestPermission({ mode: 'read' });
      return next === 'granted';
    }

    // Fallback: if queryPermission isn't exposed, allow attempt and let caller handle errors
    return true;
  } catch (err) {
    if (err instanceof DOMException && err.name === 'NotFoundError') {
      throw err;
    }
    return false;
  }
}

export function isHandleNotFoundError(err: unknown): boolean {
  if (err instanceof DOMException) {
    return err.name === 'NotFoundError' || err.name === 'TypeMismatchError';
  }
  return false;
}

// ============================================================================
// IndexedDB wrapper (`cutcue_local_folders_v1` / `handles`)
// ============================================================================

function openFolderDb(): Promise<IDBDatabase | null> {
  if (typeof window === 'undefined' || !('indexedDB' in window)) {
    return Promise.resolve(null);
  }
  return new Promise((resolve, reject) => {
    try {
      const req = window.indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: 'key' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error ?? new Error('IndexedDB open failed'));
    } catch (err) {
      reject(err);
    }
  });
}

export async function saveFolderHandle(record: StoredFolderRecord): Promise<void> {
  try {
    const db = await openFolderDb();
    if (!db) return;
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('IndexedDB write failed'));
      tx.onabort = () => reject(tx.error ?? new Error('IndexedDB write aborted'));
    });
    db.close();
  } catch {
    // Ignore IndexedDB errors (e.g. private browsing restrictions)
  }
}

export async function saveEpisodeAndLastFolderHandle(params: {
  episodeKey: string;
  folderName: string;
  episodeId: string;
  handle: FileSystemDirectoryHandle;
}): Promise<StoredFolderRecord> {
  const updatedAt = new Date().toISOString();
  const episodeRecord: StoredFolderRecord = {
    key: params.episodeKey,
    episodeKey: params.episodeKey,
    folderName: params.folderName,
    episodeId: params.episodeId,
    handle: params.handle,
    updatedAt,
  };
  const lastRecord: StoredFolderRecord = {
    key: LAST_FOLDER_KEY,
    episodeKey: params.episodeKey,
    folderName: params.folderName,
    episodeId: params.episodeId,
    handle: params.handle,
    updatedAt,
  };

  try {
    const db = await openFolderDb();
    if (db) {
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        const store = tx.objectStore(STORE_NAME);
        store.put(episodeRecord);
        store.put(lastRecord);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error ?? new Error('IndexedDB write failed'));
        tx.onabort = () => reject(tx.error ?? new Error('IndexedDB write aborted'));
      });
      db.close();
    }
  } catch {
    // Ignore IndexedDB storage failures
  }

  return episodeRecord;
}

export async function getFolderHandle(key: string): Promise<StoredFolderRecord | null> {
  try {
    const db = await openFolderDb();
    if (!db) return null;
    const record = await new Promise<StoredFolderRecord | null>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(key);
      req.onsuccess = () => resolve((req.result as StoredFolderRecord | undefined) ?? null);
      req.onerror = () => reject(req.error ?? new Error('IndexedDB read failed'));
    });
    db.close();
    return record;
  } catch {
    return null;
  }
}

export async function getLastFolderHandle(): Promise<StoredFolderRecord | null> {
  return getFolderHandle(LAST_FOLDER_KEY);
}

export async function deleteFolderHandle(key: string): Promise<void> {
  try {
    const db = await openFolderDb();
    if (!db) return;
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('IndexedDB delete failed'));
      tx.onabort = () => reject(tx.error ?? new Error('IndexedDB delete aborted'));
    });
    db.close();
  } catch {
    // Ignore IndexedDB delete failures
  }
}

// ============================================================================
// Shared directory traversal & file scoring
// ============================================================================

export async function traverseFileSystemHandle(
  handle: FileSystemHandle,
  parentPath: string,
  depth: number,
  out: DiscoveredFile[]
): Promise<void> {
  if (depth > MAX_TRAVERSE_DEPTH || out.length >= MAX_TRAVERSE_FILES) return;
  if (handle.name.startsWith('.') || SKIPPED_DIR_NAMES.has(handle.name)) return;

  const currentPath = parentPath ? `${parentPath}/${handle.name}` : handle.name;

  if (handle.kind === 'file') {
    try {
      const file = await (handle as FileSystemFileHandle).getFile();
      out.push({ file, relativePath: currentPath });
    } catch (err) {
      if (depth === 0 && isHandleNotFoundError(err)) throw err;
      // Ignore unreadable nested file
    }
    return;
  }

  if (handle.kind === 'directory') {
    const dirHandle = handle as DirectoryHandleWithPermission;
    if (typeof dirHandle.values !== 'function') return;

    try {
      for await (const child of dirHandle.values()) {
        if (out.length >= MAX_TRAVERSE_FILES) break;
        await traverseFileSystemHandle(child, currentPath, depth + 1, out);
      }
    } catch (err) {
      // Propagate root-level NotFoundError / NotAllowedError so callers can detect deleted/revoked folders
      if (depth === 0) throw err;
      // Ignore unreadable subdirectories
    }
  }
}

export function isVideoFilename(name: string): boolean {
  const lower = name.toLowerCase();
  return lower.endsWith('.mp4') || lower.endsWith('.webm') || lower.endsWith('.mov');
}

function pathInOutputDir(relPath: string): boolean {
  const parts = relPath.toLowerCase().split('/');
  return parts.some((seg) => seg === 'output');
}

function pathDepth(relPath: string): number {
  return relPath.split('/').filter(Boolean).length;
}

export function scoreVideoCandidate(item: DiscoveredFile): number {
  const lower = item.file.name.toLowerCase();
  let score = 0;
  if (lower === 'final.mp4') score += 1000;
  else if (lower.startsWith('final.')) score += 900;
  else if (lower.includes('final')) score += 700;
  else if (lower.includes('v2') || lower.includes('latest')) score += 300;
  if (pathInOutputDir(item.relativePath)) score += 200;
  score -= pathDepth(item.relativePath) * 10;
  return score;
}

export function scoreRenderMetaCandidate(item: DiscoveredFile): number {
  const lower = item.file.name.toLowerCase();
  if (lower === 'render_meta.json') {
    let score = 1000;
    if (pathInOutputDir(item.relativePath)) score += 200;
    score -= pathDepth(item.relativePath) * 10;
    return score;
  }
  if (lower.endsWith('.json') && lower.includes('render_meta')) {
    let score = 700;
    if (pathInOutputDir(item.relativePath)) score += 200;
    score -= pathDepth(item.relativePath) * 10;
    return score;
  }
  return -1000;
}

export function scoreSheetCandidate(item: DiscoveredFile): number {
  const lower = item.file.name.toLowerCase();
  // Never confuse render_meta.json with direction_sheet.json
  if (lower === 'render_meta.json' || lower.includes('render_meta')) {
    return -1000;
  }
  let score = 0;
  if (lower === 'direction_sheet.json') score += 1000;
  else if (lower.includes('direction_sheet')) score += 850;
  else if (lower.includes('direction') || lower.includes('sheet')) score += 500;
  else if (
    lower === 'package.json' ||
    lower === 'tsconfig.json' ||
    lower === 'manifest.json' ||
    lower === 'metadata.json'
  ) {
    score -= 500;
  }
  if (pathInOutputDir(item.relativePath)) score += 200;
  score -= pathDepth(item.relativePath) * 10;
  return score;
}

export function scoreSrtCandidate(item: DiscoveredFile): number {
  const lower = item.file.name.toLowerCase();
  let score = 0;
  if (lower === 'subtitles.srt') score += 1000;
  else if (lower.endsWith('.srt') && (lower.includes('subtitle') || lower.includes('sub'))) score += 800;
  else if (lower.endsWith('.srt')) score += 650;
  else if (lower.endsWith('.vtt')) score += 500;
  if (pathInOutputDir(item.relativePath)) score += 200;
  score -= pathDepth(item.relativePath) * 10;
  return score;
}

export function inferEpisodeNameFromPaths(items: DiscoveredFile[], fallbackVideo: File | null): string {
  const genericNames = new Set(['output', 'outputs', 'dist', 'build', 'episodes', 'channels']);

  for (const item of items) {
    const parts = item.relativePath.split('/').filter(Boolean);
    if (parts.length >= 2) {
      // Check parent directory segments from innermost (excluding filename) outward
      for (let i = parts.length - 2; i >= 0; i--) {
        const seg = parts[i].trim();
        if (seg && !genericNames.has(seg.toLowerCase())) {
          return seg;
        }
      }
    }
  }

  if (fallbackVideo) {
    const base = fallbackVideo.name.replace(/\.[^.]+$/, '');
    if (base && base.toLowerCase() !== 'final') {
      return base;
    }
  }
  return '';
}

export function selectBestLocalFiles(items: DiscoveredFile[]): SelectedLocalFiles {
  // Filter out 0-byte directory placeholder files that browsers sometimes include
  const realFiles = items.filter(
    ({ file }) => !(file.size === 0 && file.type === '' && !file.name.includes('.'))
  );

  const videos = realFiles
    .filter(({ file }) => isVideoFilename(file.name))
    .sort((a, b) => scoreVideoCandidate(b) - scoreVideoCandidate(a) || b.file.size - a.file.size);

  const jsonFiles = realFiles.filter(({ file }) => file.name.toLowerCase().endsWith('.json'));

  const sheets = jsonFiles
    .filter((item) => scoreSheetCandidate(item) > -200)
    .sort((a, b) => scoreSheetCandidate(b) - scoreSheetCandidate(a));

  const renderMetas = jsonFiles
    .filter((item) => scoreRenderMetaCandidate(item) > 0)
    .sort((a, b) => scoreRenderMetaCandidate(b) - scoreRenderMetaCandidate(a));

  const srts = realFiles
    .filter(({ file }) => {
      const lower = file.name.toLowerCase();
      return lower.endsWith('.srt') || lower.endsWith('.vtt');
    })
    .sort((a, b) => scoreSrtCandidate(b) - scoreSrtCandidate(a));

  const videoFile = videos[0]?.file ?? null;
  const compareFile = videos[1]?.file ?? null;
  const sheetFile = sheets[0]?.file ?? null;
  const srtFile = srts[0]?.file ?? null;
  const renderMetaFile = renderMetas[0]?.file ?? null;

  const detectedNames: string[] = [];
  if (videoFile) detectedNames.push(videoFile.name);
  if (sheetFile) detectedNames.push(sheetFile.name);
  if (srtFile) detectedNames.push(srtFile.name);
  if (renderMetaFile) detectedNames.push(renderMetaFile.name);
  if (compareFile) detectedNames.push(`比較: ${compareFile.name}`);

  return {
    videoFile,
    compareFile,
    sheetFile,
    srtFile,
    renderMetaFile,
    detectedNames,
    inferredEpisodeName: inferEpisodeNameFromPaths(realFiles, videoFile),
  };
}

export async function scanDirectoryHandle(
  dirHandle: FileSystemDirectoryHandle
): Promise<ScannedFolderResult> {
  const discoveredFiles: DiscoveredFile[] = [];
  await traverseFileSystemHandle(dirHandle, '', 0, discoveredFiles);
  const selected = selectBestLocalFiles(discoveredFiles);
  return {
    ...selected,
    folderName: dirHandle.name,
    discoveredFiles,
  };
}

// ============================================================================
// render_meta.json parser & EpisodeSummary builder
// ============================================================================

export function parseRenderMetaJson(rawText: string): RenderMeta | null {
  try {
    const parsed = JSON.parse(rawText) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object') return null;

    const rawProfile = typeof parsed.render_profile === 'string' ? parsed.render_profile.toLowerCase() : '';
    const render_profile: RenderProfile =
      rawProfile === 'draft' || rawProfile === 'final' ? rawProfile : 'unknown';

    const width = typeof parsed.width === 'number' && Number.isFinite(parsed.width) ? parsed.width : 0;
    const height = typeof parsed.height === 'number' && Number.isFinite(parsed.height) ? parsed.height : 0;
    const fps = typeof parsed.fps === 'number' && Number.isFinite(parsed.fps) ? parsed.fps : 0;

    if (render_profile === 'unknown' && width <= 0 && height <= 0 && fps <= 0) {
      return null;
    }

    const meta: RenderMeta = {
      render_profile,
      width,
      height,
      fps,
    };

    if (typeof parsed.scale === 'number' && Number.isFinite(parsed.scale)) {
      meta.scale = parsed.scale;
    }
    if (typeof parsed.composition === 'string') {
      meta.composition = parsed.composition;
    }
    if (typeof parsed.rendered_at === 'string') {
      meta.rendered_at = parsed.rendered_at;
    }
    if (typeof parsed.video_version === 'string') {
      meta.video_version = parsed.video_version;
    }
    if (parsed.summary && typeof parsed.summary === 'object') {
      const s = parsed.summary as Record<string, unknown>;
      if (
        typeof s.total_segments === 'number' &&
        typeof s.cache_hits === 'number' &&
        typeof s.rendered_segments === 'number' &&
        typeof s.elapsed_sec === 'number'
      ) {
        meta.summary = {
          total_segments: s.total_segments,
          cache_hits: s.cache_hits,
          rendered_segments: s.rendered_segments,
          elapsed_sec: s.elapsed_sec,
        };
      }
    }

    return meta;
  } catch {
    return null;
  }
}

export async function readRenderMetaFile(file: File | null): Promise<RenderMeta | null> {
  if (!file) return null;
  try {
    const text = await file.text();
    return parseRenderMetaJson(text);
  } catch {
    return null;
  }
}

export async function peekEpisodeIdFromSheetFile(file: File): Promise<string | null> {
  try {
    const text = await file.text();
    const parsed = JSON.parse(text) as Record<string, unknown>;
    if (typeof parsed.episode_id === 'string' && parsed.episode_id.trim()) {
      return parsed.episode_id.trim();
    }
  } catch {
    // Ignore parse error during name peek
  }
  return null;
}

/**
 * Extract a representative JPEG thumbnail (max width 320px, preserving aspect ratio)
 * from a local blob: video URL using an offscreen <video> + <canvas>.
 * Never throws or blocks episode loading; resolves to undefined on any failure or timeout.
 */
export async function generateLocalVideoThumbnail(
  videoUrl: string,
  options?: { maxWidth?: number; quality?: number; timeoutMs?: number }
): Promise<string | undefined> {
  if (typeof document === 'undefined' || !videoUrl) return undefined;

  const maxWidth = options?.maxWidth ?? 320;
  const quality = options?.quality ?? 0.75;
  const timeoutMs = options?.timeoutMs ?? 4500;

  return new Promise<string | undefined>((resolve) => {
    const video = document.createElement('video');
    video.muted = true;
    video.playsInline = true;
    video.preload = 'auto';

    let settled = false;
    let timerId: number | null = null;

    const cleanup = () => {
      if (timerId !== null) {
        window.clearTimeout(timerId);
        timerId = null;
      }
      video.onloadedmetadata = null;
      video.onseeked = null;
      video.onloadeddata = null;
      video.onerror = null;
      try {
        video.pause();
        video.removeAttribute('src');
        video.load();
      } catch {
        // Ignore cleanup errors
      }
    };

    const finish = (result: string | undefined) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(result);
    };

    const captureFrame = () => {
      try {
        const vw = video.videoWidth;
        const vh = video.videoHeight;
        if (!vw || !vh) {
          finish(undefined);
          return;
        }
        const targetWidth = Math.min(maxWidth, vw);
        const targetHeight = Math.max(1, Math.round((vh / vw) * targetWidth));
        const canvas = document.createElement('canvas');
        canvas.width = targetWidth;
        canvas.height = targetHeight;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          finish(undefined);
          return;
        }
        ctx.drawImage(video, 0, 0, targetWidth, targetHeight);
        const dataUrl = canvas.toDataURL('image/jpeg', quality);
        finish(dataUrl && dataUrl.startsWith('data:image/') ? dataUrl : undefined);
      } catch {
        finish(undefined);
      }
    };

    timerId = window.setTimeout(() => {
      // If we already have video dimensions decoded before timeout, try capturing the current frame
      if (video.readyState >= 2 && video.videoWidth > 0 && video.videoHeight > 0) {
        captureFrame();
      } else {
        finish(undefined);
      }
    }, timeoutMs);

    video.onerror = () => finish(undefined);

    video.onloadedmetadata = () => {
      const dur = video.duration;
      let targetTime = 0;
      if (Number.isFinite(dur) && dur > 0) {
        if (dur < 5) {
          targetTime = Math.max(0, Math.min(dur - 0.05, dur * 0.2));
        } else {
          targetTime = Math.min(3, Math.max(1, dur * 0.15));
        }
      }

      if (targetTime <= 0.02) {
        if (video.readyState >= 2) {
          captureFrame();
        } else {
          video.onloadeddata = () => captureFrame();
        }
        return;
      }

      video.onseeked = () => captureFrame();
      try {
        video.currentTime = targetTime;
      } catch {
        video.onloadeddata = () => captureFrame();
      }
    };

    try {
      video.src = videoUrl;
      video.load();
    } catch {
      finish(undefined);
    }
  });
}

export async function buildLocalEpisodeFromFiles(params: {
  videoFile: File | null;
  compareFile?: File | null;
  sheetFile: File | null;
  srtFile: File | null;
  renderMetaFile?: File | null;
  episodeName?: string;
  fallbackName?: string;
}): Promise<{
  summary: EpisodeSummary;
  compareVideoUrl: string | null;
  renderMeta: RenderMeta | null;
}> {
  const { videoFile, compareFile, sheetFile, srtFile, renderMetaFile } = params;
  if (!videoFile && !sheetFile) {
    throw new Error('少なくとも動画ファイル（.mp4）または direction_sheet.json を選択してください。');
  }

  const rawName = (params.episodeName || params.fallbackName || '').trim();
  const safeName =
    rawName.replace(/[^a-zA-Z0-9_-]/g, '_') ||
    `local_${new Date().toISOString().slice(0, 10).replace(/-/g, '')}`;

  const renderMeta = await readRenderMetaFile(renderMetaFile ?? null);

  let sheet: DirectionSheet;
  if (sheetFile) {
    const text = await sheetFile.text();
    sheet = normalizeUploadedSheet(JSON.parse(text), safeName);
  } else {
    // Generate starter 10-second Cue rows if user loads only a video file
    sheet = {
      episode_id: safeName,
      channel: 'local_browser',
      fps: renderMeta?.fps || 60,
      duration_sec: 60,
      updated_at: new Date().toISOString(),
      rows: Array.from({ length: 6 }, (_, i) => {
        const start = i * 10;
        const end = (i + 1) * 10;
        return {
          id: `sec_01_b${i + 1}__0`,
          beat_id: `sec_01_b${i + 1}`,
          cue_index: 0,
          time_label: `${formatTimecode(start)} - ${formatTimecode(end)}`,
          start_sec: start,
          end_sec: end,
          narration: `セクション ${i + 1}（JSON未指定のため自動分割）`,
          current_direction: '',
          direction_comment: '',
          tags: [],
          status: 'unreviewed',
        };
      }),
    };
  }

  const srtContent = srtFile ? decodeSubtitleBytes(await srtFile.arrayBuffer()) : '';
  const localVideoUrl = videoFile ? URL.createObjectURL(videoFile) : undefined;
  const compareVideoUrl = compareFile ? URL.createObjectURL(compareFile) : null;
  const thumbnailUrl = localVideoUrl
    ? await generateLocalVideoThumbnail(localVideoUrl).catch(() => undefined)
    : undefined;

  const summary: EpisodeSummary = {
    channel: sheet.channel || 'local_browser',
    episode_id: sheet.episode_id || safeName,
    source: 'local',
    has_video: Boolean(localVideoUrl),
    has_sheet: true,
    has_srt: Boolean(srtContent),
    video_size_bytes: videoFile?.size ?? 0,
    duration_sec: sheet.duration_sec,
    updated_at: sheet.updated_at,
    row_count: sheet.rows.length,
    needs_fix_count: sheet.rows.filter((r) => r.status === 'needs_fix').length,
    ok_count: sheet.rows.filter((r) => r.status === 'ok').length,
    commented_count: sheet.rows.filter((r) => r.direction_comment.trim()).length,
    local_video_url: localVideoUrl,
    local_sheet: sheet,
    local_srt_content: srtContent,
    render_meta: renderMeta,
    thumbnail_url: thumbnailUrl,
  };

  return { summary, compareVideoUrl, renderMeta };
}
