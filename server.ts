import dotenv from 'dotenv';
import express from 'express';
import type { Request, Response } from 'express';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { createServer as createViteServer } from 'vite';

const execFileAsync = promisify(execFile);

dotenv.config();

const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.DIRECTION_LOCAL_ONLY === 'true' ? '127.0.0.1' : '0.0.0.0';
const REPO_ROOT = process.env.DIRECTION_REPO_ROOT
  ? path.resolve(process.env.DIRECTION_REPO_ROOT)
  : process.cwd();
const CHANNELS_ROOT = path.resolve(REPO_ROOT, 'channels');

const SAFE_SEGMENT_RE = /^[a-zA-Z0-9_-]{1,128}$/;
const ALLOWED_STATUSES = new Set(['unreviewed', 'ok', 'needs_fix', 'resolved']);

const ALLOWED_ANNOTATION_TYPES = new Set(['point', 'arrow', 'box', 'rect', 'circle']);

interface CoordPointRecord {
  x: number;
  y: number;
}

interface CoordBoxRecord {
  x: number;
  y: number;
  width: number;
  height: number;
}

interface DirectionAnnotationRecord {
  id: string;
  type: 'point' | 'arrow' | 'box' | 'rect' | 'circle';
  time_sec: number;
  point?: CoordPointRecord;
  from?: CoordPointRecord;
  to?: CoordPointRecord;
  box?: CoordBoxRecord;
  center?: CoordPointRecord;
  width?: number;
  height?: number;
  angle_deg?: number;
  radius?: number;
  base_resolution: {
    width: number;
    height: number;
  };
  inserted_text?: string;
}

interface FrameCaptureRecord {
  id: string;
  timestamp_sec: number;
  data_url: string;
  label: string;
}

interface DirectionRowRecord {
  id: string;
  beat_id: string;
  cue_index: number;
  time_label: string;
  start_sec: number;
  end_sec: number;
  narration: string;
  current_direction: string;
  direction_comment: string;
  tags: string[];
  status: 'unreviewed' | 'ok' | 'needs_fix' | 'resolved';
  captures?: FrameCaptureRecord[];
  annotations?: DirectionAnnotationRecord[];
}

interface DirectionSheetRecord {
  episode_id: string;
  channel: string;
  fps: number;
  duration_sec: number;
  updated_at: string;
  rows: DirectionRowRecord[];
}

interface RenderMetaRecord {
  render_profile: 'draft' | 'final' | 'unknown';
  width: number;
  height: number;
  fps: number;
  scale?: number;
  composition?: string;
  rendered_at?: string;
  video_version?: string;
  summary?: {
    total_segments: number;
    cache_hits: number;
    rendered_segments: number;
    elapsed_sec: number;
  };
}

async function readRenderMeta(outputDir: string): Promise<RenderMetaRecord | null> {
  const metaPath = resolveSafeFile(outputDir, 'render_meta.json');
  if (!metaPath) return null;
  try {
    const raw = await fsp.readFile(metaPath, 'utf8');
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object') return null;
    const rawProfile = String(parsed.render_profile ?? '').trim().toLowerCase();
    const render_profile: 'draft' | 'final' | 'unknown' =
      rawProfile === 'draft' ? 'draft' : rawProfile === 'final' ? 'final' : 'unknown';
    const width = Number(parsed.width) || 0;
    const height = Number(parsed.height) || 0;
    const fps = Number(parsed.fps) || 0;
    const out: RenderMetaRecord = {
      render_profile,
      width,
      height,
      fps,
    };
    if (typeof parsed.scale === 'number') out.scale = parsed.scale;
    if (typeof parsed.composition === 'string') out.composition = parsed.composition;
    if (typeof parsed.rendered_at === 'string') out.rendered_at = parsed.rendered_at;
    if (typeof parsed.video_version === 'string') out.video_version = parsed.video_version;
    if (parsed.summary && typeof parsed.summary === 'object') {
      const s = parsed.summary as Record<string, unknown>;
      out.summary = {
        total_segments: Number(s.total_segments) || 0,
        cache_hits: Number(s.cache_hits) || 0,
        rendered_segments: Number(s.rendered_segments) || 0,
        elapsed_sec: Number(s.elapsed_sec) || 0,
      };
    }
    return out;
  } catch {
    return null;
  }
}

function resolveEpisodeOutputDir(channel: string, episodeId: string): string | null {
  if (!SAFE_SEGMENT_RE.test(channel) || !SAFE_SEGMENT_RE.test(episodeId)) {
    return null;
  }
  const outputDir = path.resolve(CHANNELS_ROOT, channel, 'episodes', episodeId, 'output');
  if (!outputDir.startsWith(CHANNELS_ROOT + path.sep)) {
    return null;
  }
  return outputDir;
}

function resolveSafeFile(outputDir: string, filename: string): string | null {
  const target = path.resolve(outputDir, filename);
  if (!target.startsWith(outputDir + path.sep)) {
    return null;
  }
  return target;
}

const THUMBNAIL_CANDIDATE_FILES = [
  'thumbnail.png',
  'thumbnail.jpg',
  'thumbnail.jpeg',
  'thumbnail.webp',
  'thumb.png',
  'thumb.jpg',
  'thumb.jpeg',
  'thumb.webp',
] as const;

const THUMBNAIL_MIME_BY_EXT: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
};

const THUMBNAIL_CACHE_FILENAME = '.cutcue_thumb.jpg';
const inFlightThumbnails = new Map<string, Promise<string | null>>();

async function findExistingThumbnail(
  outputDir: string
): Promise<{ filePath: string; contentType: string; mtimeMs: number } | null> {
  // Check output/ first, then parent episode directory (strictly inside CHANNELS_ROOT)
  const episodeDir = path.dirname(outputDir);
  const searchDirs = [outputDir];
  if (episodeDir.startsWith(CHANNELS_ROOT + path.sep)) {
    searchDirs.push(episodeDir);
  }

  for (const dir of searchDirs) {
    for (const filename of THUMBNAIL_CANDIDATE_FILES) {
      const candidate = resolveSafeFile(dir, filename);
      if (!candidate) continue;
      try {
        const st = await fsp.stat(candidate);
        if (st.isFile() && st.size > 0) {
          const ext = path.extname(filename).toLowerCase();
          return {
            filePath: candidate,
            contentType: THUMBNAIL_MIME_BY_EXT[ext] ?? 'image/jpeg',
            mtimeMs: st.mtimeMs,
          };
        }
      } catch {
        // Candidate does not exist
      }
    }
  }

  return null;
}

async function probeVideoDurationSec(videoPath: string): Promise<number | null> {
  try {
    const { stdout } = await execFileAsync(
      'ffprobe',
      [
        '-v',
        'error',
        '-show_entries',
        'format=duration',
        '-of',
        'default=noprint_wrappers=1:nokey=1',
        videoPath,
      ],
      { timeout: 8000, maxBuffer: 256 * 1024 }
    );
    const parsed = Number.parseFloat(stdout.trim());
    return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
  } catch {
    return null;
  }
}

async function runFfmpegFrameExtract(
  videoPath: string,
  seekSec: number,
  outPath: string
): Promise<boolean> {
  try {
    await execFileAsync(
      'ffmpeg',
      [
        '-y',
        '-ss',
        String(seekSec),
        '-i',
        videoPath,
        '-frames:v',
        '1',
        '-vf',
        'scale=320:-2',
        '-q:v',
        '4',
        '-f',
        'image2',
        outPath,
      ],
      { timeout: 15000, maxBuffer: 1024 * 1024 }
    );
    const st = await fsp.stat(outPath);
    return st.isFile() && st.size > 0;
  } catch {
    return false;
  }
}

async function generateCachedThumbnail(
  outputDir: string,
  videoPath: string
): Promise<string | null> {
  const existingTask = inFlightThumbnails.get(outputDir);
  if (existingTask) return existingTask;

  const task = (async (): Promise<string | null> => {
    const cachePath = resolveSafeFile(outputDir, THUMBNAIL_CACHE_FILENAME);
    const tmpPath = resolveSafeFile(
      outputDir,
      `.cutcue_thumb.${process.pid}.${Date.now()}.tmp.jpg`
    );
    if (!cachePath || !tmpPath) return null;

    try {
      const durationSec = await probeVideoDurationSec(videoPath);
      const primarySeek =
        durationSec && durationSec > 0
          ? Math.max(0, Math.min(3, Number((durationSec * 0.15).toFixed(2))))
          : 3;

      let ok = await runFfmpegFrameExtract(videoPath, primarySeek, tmpPath);
      if (!ok && primarySeek > 0) {
        ok = await runFfmpegFrameExtract(videoPath, 0, tmpPath);
      }
      if (!ok) {
        await fsp.unlink(tmpPath).catch(() => {});
        return null;
      }

      await fsp.rename(tmpPath, cachePath);
      return cachePath;
    } catch {
      await fsp.unlink(tmpPath).catch(() => {});
      return null;
    } finally {
      inFlightThumbnails.delete(outputDir);
    }
  })();

  inFlightThumbnails.set(outputDir, task);
  return task;
}

async function resolveOrGenerateThumbnail(
  outputDir: string
): Promise<{ filePath: string; contentType: string; mtimeMs: number } | null> {
  // 1) Existing explicit thumbnail image in output/ or episode dir
  const existing = await findExistingThumbnail(outputDir);
  if (existing) return existing;

  // 2) Need final.mp4 to extract or validate cache
  const videoPath = resolveSafeFile(outputDir, 'final.mp4');
  if (!videoPath) return null;

  let videoStat: fs.Stats;
  try {
    videoStat = await fsp.stat(videoPath);
    if (!videoStat.isFile()) return null;
  } catch {
    return null;
  }

  // 3) Check cached .cutcue_thumb.jpg freshness against final.mp4 mtimeMs
  const cachePath = resolveSafeFile(outputDir, THUMBNAIL_CACHE_FILENAME);
  if (cachePath) {
    try {
      const cacheStat = await fsp.stat(cachePath);
      if (cacheStat.isFile() && cacheStat.size > 0 && cacheStat.mtimeMs >= videoStat.mtimeMs) {
        return {
          filePath: cachePath,
          contentType: 'image/jpeg',
          mtimeMs: cacheStat.mtimeMs,
        };
      }
    } catch {
      // Cache does not exist yet
    }
  }

  // 4) Extract representative frame via ffmpeg and cache
  const generatedPath = await generateCachedThumbnail(outputDir, videoPath);
  if (!generatedPath) return null;

  try {
    const st = await fsp.stat(generatedPath);
    return {
      filePath: generatedPath,
      contentType: 'image/jpeg',
      mtimeMs: st.mtimeMs,
    };
  } catch {
    return null;
  }
}

async function findSubtitleFile(outputDir: string): Promise<string | null> {
  const canonical = resolveSafeFile(outputDir, 'subtitles.srt');
  if (canonical) {
    try {
      const st = await fsp.stat(canonical);
      if (st.isFile()) return canonical;
    } catch {
      // fall through to scan for other .srt/.vtt files
    }
  }
  try {
    const entries = await fsp.readdir(outputDir, { withFileTypes: true });
    const candidates = entries
      .filter((e) => e.isFile() && /\.(srt|vtt)$/i.test(e.name))
      .map((e) => e.name)
      .sort((a, b) => {
        const aIsSrt = a.toLowerCase().endsWith('.srt') ? 0 : 1;
        const bIsSrt = b.toLowerCase().endsWith('.srt') ? 0 : 1;
        return aIsSrt - bIsSrt || a.localeCompare(b);
      });
    for (const name of candidates) {
      const safe = resolveSafeFile(outputDir, name);
      if (safe) return safe;
    }
  } catch {
    // directory unreadable
  }
  return null;
}

function decodeSubtitleBuffer(buf: Buffer): string {
  if (buf.length >= 2) {
    if (buf[0] === 0xff && buf[1] === 0xfe) {
      return new TextDecoder('utf-16le').decode(buf);
    }
    if (buf[0] === 0xfe && buf[1] === 0xff) {
      return new TextDecoder('utf-16be').decode(buf);
    }
  }
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buf);
  } catch {
    try {
      return new TextDecoder('shift_jis').decode(buf);
    } catch {
      return buf.toString('utf8');
    }
  }
}

async function atomicWriteFile(filePath: string, content: string): Promise<void> {
  const dir = path.dirname(filePath);
  await fsp.mkdir(dir, { recursive: true });
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  await fsp.writeFile(tmpPath, content, 'utf8');
  await fsp.rename(tmpPath, filePath);
}

function escapeCsvCell(value: string): string {
  const normalized = value.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  if (/[",\n]/.test(normalized)) {
    return `"${normalized.replace(/"/g, '""')}"`;
  }
  return normalized;
}

const STATUS_LABELS_JA: Record<string, string> = {
  unreviewed: '未確認',
  ok: 'OK',
  needs_fix: '要修正',
  resolved: '修正済',
};

function serializeDirectionCsv(sheet: DirectionSheetRecord, includeExtraColumns: boolean): string {
  const headers = includeExtraColumns
    ? ['時間', 'Beat ID', 'ナレーション内容', '現状の演出・動きの狙い', 'ディレクション', 'ステータス', 'タグ']
    : ['時間', 'Beat ID', 'ナレーション内容', '現状の演出・動きの狙い', 'ディレクション'];

  const lines = [headers.map(escapeCsvCell).join(',')];

  for (const row of sheet.rows) {
    const baseCols = [
      row.time_label ?? '',
      row.beat_id ?? '',
      row.narration ?? '',
      row.current_direction ?? '',
      row.direction_comment ?? '',
    ];
    if (includeExtraColumns) {
      baseCols.push(STATUS_LABELS_JA[row.status] ?? row.status);
      baseCols.push(Array.isArray(row.tags) ? row.tags.join(' / ') : '');
    }
    lines.push(baseCols.map((cell) => escapeCsvCell(String(cell))).join(','));
  }

  return '\uFEFF' + lines.join('\r\n') + '\r\n';
}

function readValidBaseResolution(val: unknown): { width: number; height: number } | null {
  if (!val || typeof val !== 'object') return null;
  const obj = val as Record<string, unknown>;
  if (
    typeof obj.width === 'number' &&
    Number.isFinite(obj.width) &&
    obj.width > 0 &&
    typeof obj.height === 'number' &&
    Number.isFinite(obj.height) &&
    obj.height > 0
  ) {
    return {
      width: Math.min(7680, Math.round(obj.width)),
      height: Math.min(7680, Math.round(obj.height)),
    };
  }
  return null;
}

function sanitizeSheetPayload(
  raw: unknown,
  channel: string,
  episodeId: string,
  existingSheet?: DirectionSheetRecord | null
): DirectionSheetRecord | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  if (!Array.isArray(obj.rows)) return null;

  // Collect saved base_resolution references by annotation ID and a sheet-level fallback
  const existingResByAnnId = new Map<string, { width: number; height: number }>();
  let fallbackBaseRes: { width: number; height: number } | null = null;

  if (existingSheet && Array.isArray(existingSheet.rows)) {
    for (const row of existingSheet.rows) {
      if (!Array.isArray(row.annotations)) continue;
      for (const ann of row.annotations) {
        const res = readValidBaseResolution(ann?.base_resolution);
        if (res) {
          if (typeof ann.id === 'string') existingResByAnnId.set(ann.id, res);
          if (!fallbackBaseRes) fallbackBaseRes = res;
        }
      }
    }
  }

  // Also check incoming payload annotations for any valid base_resolution if existing sheet had none
  if (!fallbackBaseRes) {
    for (const item of obj.rows) {
      if (!item || typeof item !== 'object') continue;
      const anns = (item as Record<string, unknown>).annotations;
      if (!Array.isArray(anns)) continue;
      for (const ann of anns) {
        if (!ann || typeof ann !== 'object') continue;
        const res = readValidBaseResolution((ann as Record<string, unknown>).base_resolution);
        if (res) {
          fallbackBaseRes = res;
          break;
        }
      }
      if (fallbackBaseRes) break;
    }
  }

  const sanitizedRows: DirectionRowRecord[] = [];
  for (let i = 0; i < obj.rows.length; i++) {
    const item = obj.rows[i];
    if (!item || typeof item !== 'object') return null;
    const r = item as Record<string, unknown>;
    const beatId = typeof r.beat_id === 'string' && r.beat_id.trim() ? r.beat_id.trim() : `beat_${i}`;
    const cueIndex = typeof r.cue_index === 'number' && Number.isFinite(r.cue_index) ? r.cue_index : 0;
    const statusRaw = typeof r.status === 'string' ? r.status : 'unreviewed';
    const status = (ALLOWED_STATUSES.has(statusRaw) ? statusRaw : 'unreviewed') as DirectionRowRecord['status'];
    const tags = Array.isArray(r.tags)
      ? r.tags.filter((t): t is string => typeof t === 'string').slice(0, 12)
      : [];

    const captures: FrameCaptureRecord[] = Array.isArray(r.captures)
      ? r.captures
          .filter((c): c is Record<string, unknown> => Boolean(c && typeof c === 'object'))
          .filter(
            (c) =>
              typeof c.id === 'string' &&
              typeof c.data_url === 'string' &&
              c.data_url.startsWith('data:image/png;base64,')
          )
          .slice(0, 6)
          .map((c) => ({
            id: String(c.id),
            timestamp_sec: typeof c.timestamp_sec === 'number' ? c.timestamp_sec : 0,
            data_url: String(c.data_url),
            label: typeof c.label === 'string' ? c.label : '',
          }))
      : [];

    const annotations: DirectionAnnotationRecord[] = Array.isArray(r.annotations)
      ? r.annotations
          .filter((a): a is Record<string, unknown> => Boolean(a && typeof a === 'object'))
          .filter(
            (a) => typeof a.id === 'string' && typeof a.type === 'string' && ALLOWED_ANNOTATION_TYPES.has(a.type)
          )
          .slice(0, 32)
          .map((a): DirectionAnnotationRecord | null => {
            const type = a.type as DirectionAnnotationRecord['type'];
            const annId = String(a.id).slice(0, 64);
            const resolvedBase =
              readValidBaseResolution(a.base_resolution) ??
              existingResByAnnId.get(annId) ??
              fallbackBaseRes ??
              { width: 1920, height: 1080 };
            const baseW = resolvedBase.width;
            const baseH = resolvedBase.height;

            const readPoint = (val: unknown): CoordPointRecord | null => {
              if (!val || typeof val !== 'object') return null;
              const p = val as Record<string, unknown>;
              if (
                typeof p.x === 'number' &&
                Number.isFinite(p.x) &&
                typeof p.y === 'number' &&
                Number.isFinite(p.y)
              ) {
                return { x: Math.round(p.x * 10) / 10, y: Math.round(p.y * 10) / 10 };
              }
              return null;
            };

            const baseRecord: DirectionAnnotationRecord = {
              id: String(a.id).slice(0, 64),
              type,
              time_sec:
                typeof a.time_sec === 'number' && Number.isFinite(a.time_sec)
                  ? Math.round(a.time_sec * 100) / 100
                  : 0,
              base_resolution: { width: Math.round(baseW), height: Math.round(baseH) },
              ...(typeof a.inserted_text === 'string'
                ? { inserted_text: a.inserted_text.slice(0, 160) }
                : {}),
            };

            if (type === 'point') {
              const pt = readPoint(a.point);
              if (!pt) return null;
              return { ...baseRecord, point: pt };
            }
            if (type === 'arrow') {
              const from = readPoint(a.from);
              const to = readPoint(a.to);
              if (!from || !to) return null;
              return { ...baseRecord, from, to };
            }
            if (type === 'rect') {
              const center = readPoint(a.center);
              const rawW = a.width;
              const rawH = a.height;
              const rawAngle = typeof a.angle_deg === 'number' && Number.isFinite(a.angle_deg) ? a.angle_deg : 0;
              if (
                !center ||
                typeof rawW !== 'number' ||
                !Number.isFinite(rawW) ||
                typeof rawH !== 'number' ||
                !Number.isFinite(rawH)
              ) {
                return null;
              }
              const maxSpanW = Math.round(baseW) * 2;
              const maxSpanH = Math.round(baseH) * 2;
              let normAngle = ((rawAngle + 180) % 360 + 360) % 360 - 180;
              if (normAngle === -180 && rawAngle > 0) normAngle = 180;
              const roundedAngle = Math.round(normAngle * 10) / 10;
              return {
                ...baseRecord,
                center,
                width: Math.round(Math.min(maxSpanW, Math.max(1, rawW)) * 10) / 10,
                height: Math.round(Math.min(maxSpanH, Math.max(1, rawH)) * 10) / 10,
                angle_deg: roundedAngle === 0 ? 0 : roundedAngle,
              };
            }
            if (type === 'circle') {
              const center = readPoint(a.center);
              const rawR = a.radius;
              if (!center || typeof rawR !== 'number' || !Number.isFinite(rawR)) {
                return null;
              }
              const maxR = Math.max(Math.round(baseW), Math.round(baseH));
              return {
                ...baseRecord,
                center,
                radius: Math.round(Math.min(maxR, Math.max(1, rawR)) * 10) / 10,
              };
            }
            if (a.box && typeof a.box === 'object') {
              const b = a.box as Record<string, unknown>;
              if (
                typeof b.x === 'number' &&
                Number.isFinite(b.x) &&
                typeof b.y === 'number' &&
                Number.isFinite(b.y) &&
                typeof b.width === 'number' &&
                Number.isFinite(b.width) &&
                typeof b.height === 'number' &&
                Number.isFinite(b.height)
              ) {
                return {
                  ...baseRecord,
                  box: {
                    x: Math.round(b.x * 10) / 10,
                    y: Math.round(b.y * 10) / 10,
                    width: Math.round(Math.max(0, b.width) * 10) / 10,
                    height: Math.round(Math.max(0, b.height) * 10) / 10,
                  },
                };
              }
            }
            return null;
          })
          .filter((a): a is DirectionAnnotationRecord => a !== null)
      : [];

    sanitizedRows.push({
      id: typeof r.id === 'string' && r.id.trim() ? r.id.trim() : `${beatId}__${cueIndex}`,
      beat_id: beatId,
      cue_index: cueIndex,
      time_label: typeof r.time_label === 'string' ? r.time_label : '',
      start_sec: typeof r.start_sec === 'number' && Number.isFinite(r.start_sec) ? r.start_sec : 0,
      end_sec: typeof r.end_sec === 'number' && Number.isFinite(r.end_sec) ? r.end_sec : 0,
      narration: typeof r.narration === 'string' ? r.narration : '',
      current_direction: typeof r.current_direction === 'string' ? r.current_direction : '',
      direction_comment: typeof r.direction_comment === 'string' ? r.direction_comment : '',
      tags,
      status,
      ...(captures.length > 0 ? { captures } : {}),
      ...(annotations.length > 0 ? { annotations } : {}),
    });
  }

  return {
    episode_id: episodeId,
    channel,
    fps: typeof obj.fps === 'number' && Number.isFinite(obj.fps) ? obj.fps : 60,
    duration_sec:
      typeof obj.duration_sec === 'number' && Number.isFinite(obj.duration_sec) ? obj.duration_sec : 0,
    updated_at: new Date().toISOString(),
    rows: sanitizedRows,
  };
}

async function scanEpisodes() {
  const results: Array<{
    channel: string;
    episode_id: string;
    source: 'server';
    has_video: boolean;
    has_sheet: boolean;
    has_srt: boolean;
    video_size_bytes: number;
    duration_sec: number;
    updated_at: string;
    row_count: number;
    needs_fix_count: number;
    ok_count: number;
    commented_count: number;
    render_meta: RenderMetaRecord | null;
    thumbnail_url?: string;
  }> = [];

  try {
    const channelEntries = await fsp.readdir(CHANNELS_ROOT, { withFileTypes: true });
    for (const chEntry of channelEntries) {
      if (!chEntry.isDirectory() || !SAFE_SEGMENT_RE.test(chEntry.name)) continue;
      const episodesDir = path.resolve(CHANNELS_ROOT, chEntry.name, 'episodes');
      if (!episodesDir.startsWith(CHANNELS_ROOT + path.sep)) continue;

      let episodeEntries: fs.Dirent[];
      try {
        episodeEntries = await fsp.readdir(episodesDir, { withFileTypes: true });
      } catch {
        continue;
      }

      for (const epEntry of episodeEntries) {
        if (!epEntry.isDirectory() || !SAFE_SEGMENT_RE.test(epEntry.name)) continue;
        const outputDir = resolveEpisodeOutputDir(chEntry.name, epEntry.name);
        if (!outputDir) continue;

        const videoPath = resolveSafeFile(outputDir, 'final.mp4');
        const sheetPath = resolveSafeFile(outputDir, 'direction_sheet.json');
        if (!videoPath || !sheetPath) continue;

        let hasVideo = false;
        let videoSize = 0;
        let videoMtimeMs = 0;
        try {
          const stat = await fsp.stat(videoPath);
          if (stat.isFile()) {
            hasVideo = true;
            videoSize = stat.size;
            videoMtimeMs = stat.mtimeMs;
          }
        } catch {
          // video missing
        }

        let hasSheet = false;
        let durationSec = 0;
        let updatedAt = '';
        let rowCount = 0;
        let needsFixCount = 0;
        let okCount = 0;
        let commentedCount = 0;
        try {
          const raw = await fsp.readFile(sheetPath, 'utf8');
          const parsed = JSON.parse(raw) as Partial<DirectionSheetRecord>;
          hasSheet = true;
          durationSec = typeof parsed.duration_sec === 'number' ? parsed.duration_sec : 0;
          updatedAt = typeof parsed.updated_at === 'string' ? parsed.updated_at : '';
          if (Array.isArray(parsed.rows)) {
            rowCount = parsed.rows.length;
            for (const row of parsed.rows) {
              if (row.status === 'needs_fix') needsFixCount++;
              if (row.status === 'ok') okCount++;
              if (typeof row.direction_comment === 'string' && row.direction_comment.trim()) {
                commentedCount++;
              }
            }
          }
        } catch {
          // sheet missing or invalid
        }

        const hasSrt = Boolean(await findSubtitleFile(outputDir));
        const renderMeta = await readRenderMeta(outputDir);
        const existingThumb = hasVideo ? null : await findExistingThumbnail(outputDir);
        const thumbVer =
          renderMeta?.video_version ||
          (videoMtimeMs > 0 ? String(Math.floor(videoMtimeMs)) : existingThumb ? String(Math.floor(existingThumb.mtimeMs)) : '');
        const thumbnailUrl =
          hasVideo || existingThumb
            ? `/api/episodes/${encodeURIComponent(chEntry.name)}/${encodeURIComponent(epEntry.name)}/thumbnail${thumbVer ? `?v=${encodeURIComponent(thumbVer)}` : ''}`
            : undefined;

        if (hasVideo || hasSheet) {
          results.push({
            channel: chEntry.name,
            episode_id: epEntry.name,
            source: 'server',
            has_video: hasVideo,
            has_sheet: hasSheet,
            has_srt: hasSrt,
            video_size_bytes: videoSize,
            duration_sec: durationSec,
            updated_at: updatedAt,
            row_count: rowCount,
            needs_fix_count: needsFixCount,
            ok_count: okCount,
            commented_count: commentedCount,
            render_meta: renderMeta,
            thumbnail_url: thumbnailUrl,
          });
        }
      }
    }
  } catch {
    // channels root may not exist yet
  }

  results.sort((a, b) => b.episode_id.localeCompare(a.episode_id));
  return results;
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '25mb' }));

  // F-01: Scan episodes under channels/*/episodes/*
  app.get('/api/episodes', async (_req: Request, res: Response) => {
    try {
      const episodes = await scanEpisodes();
      res.json({
        repo_root: REPO_ROOT,
        episodes,
      });
    } catch (err) {
      console.error('Failed to scan episodes:', err);
      res.status(500).json({ error: 'エピソード一覧のスキャンに失敗しました。' });
    }
  });

  // Read direction_sheet.json
  app.get('/api/episodes/:channel/:episodeId/sheet', async (req: Request, res: Response) => {
    const { channel, episodeId } = req.params;
    const outputDir = resolveEpisodeOutputDir(channel, episodeId);
    if (!outputDir) {
      res.status(400).json({ error: '不正なチャンネルまたはエピソードIDです。' });
      return;
    }

    const sheetPath = resolveSafeFile(outputDir, 'direction_sheet.json');
    if (!sheetPath) {
      res.status(400).json({ error: '不正なファイルパスです。' });
      return;
    }

    try {
      const content = await fsp.readFile(sheetPath, 'utf8');
      const parsed = JSON.parse(content);
      res.json(parsed);
    } catch (err: unknown) {
      const code = (err as NodeJS.ErrnoException)?.code;
      if (code === 'ENOENT') {
        res.status(404).json({ error: 'direction_sheet.json が見つかりません。' });
        return;
      }
      res.status(500).json({ error: 'シートの読み込みに失敗しました。' });
    }
  });

  // F-07: Atomic save direction_sheet.json
  app.put('/api/episodes/:channel/:episodeId/sheet', async (req: Request, res: Response) => {
    const { channel, episodeId } = req.params;
    const outputDir = resolveEpisodeOutputDir(channel, episodeId);
    if (!outputDir) {
      res.status(400).json({ error: '不正なチャンネルまたはエピソードIDです。' });
      return;
    }

    const sheetPath = resolveSafeFile(outputDir, 'direction_sheet.json');
    if (!sheetPath) {
      res.status(400).json({ error: '不正なファイルパスです。' });
      return;
    }

    try {
      const dirStat = await fsp.stat(outputDir);
      if (!dirStat.isDirectory()) {
        res.status(404).json({ error: 'エピソードの output ディレクトリが見つかりません。' });
        return;
      }

      let existingSheet: DirectionSheetRecord | null = null;
      try {
        const existingRaw = await fsp.readFile(sheetPath, 'utf8');
        const parsed = JSON.parse(existingRaw);
        if (parsed && typeof parsed === 'object' && Array.isArray(parsed.rows)) {
          existingSheet = parsed as DirectionSheetRecord;
        }
      } catch {
        // Sheet may not exist yet on first save
      }

      const sanitized = sanitizeSheetPayload(req.body, channel, episodeId, existingSheet);
      if (!sanitized) {
        res.status(400).json({ error: 'シートデータの形式が正しくありません。' });
        return;
      }

      await atomicWriteFile(sheetPath, JSON.stringify(sanitized, null, 2) + '\n');
      res.json({ ok: true, updated_at: sanitized.updated_at });
    } catch (err: unknown) {
      if ((err as NodeJS.ErrnoException)?.code === 'ENOENT') {
        res.status(404).json({ error: 'エピソードの output ディレクトリが見つかりません。' });
        return;
      }
      console.error('Failed to save direction_sheet.json:', err);
      res.status(500).json({ error: 'direction_sheet.json の保存に失敗しました。' });
    }
  });

  // F-07: Export UTF-8 BOM direction_sheet.csv
  app.post('/api/episodes/:channel/:episodeId/export-csv', async (req: Request, res: Response) => {
    const { channel, episodeId } = req.params;
    const outputDir = resolveEpisodeOutputDir(channel, episodeId);
    if (!outputDir) {
      res.status(400).json({ error: '不正なチャンネルまたはエピソードIDです。' });
      return;
    }

    const sheetPath = resolveSafeFile(outputDir, 'direction_sheet.json');
    const csvPath = resolveSafeFile(outputDir, 'direction_sheet.csv');
    if (!sheetPath || !csvPath) {
      res.status(400).json({ error: '不正なファイルパスです。' });
      return;
    }

    try {
      const dirStat = await fsp.stat(outputDir);
      if (!dirStat.isDirectory()) {
        res.status(404).json({ error: 'エピソードの output ディレクトリが見つかりません。' });
        return;
      }
      const includeExtraColumns = Boolean(req.body?.includeExtraColumns);
      let sheet: DirectionSheetRecord | null = null;

      if (req.body?.sheet) {
        sheet = sanitizeSheetPayload(req.body.sheet, channel, episodeId);
      }
      if (!sheet) {
        const raw = await fsp.readFile(sheetPath, 'utf8');
        sheet = sanitizeSheetPayload(JSON.parse(raw), channel, episodeId);
      }
      if (!sheet) {
        res.status(400).json({ error: '書き出し対象のシートデータが無効です。' });
        return;
      }

      const csvContent = serializeDirectionCsv(sheet, includeExtraColumns);
      await atomicWriteFile(csvPath, csvContent);

      res.json({
        ok: true,
        filename: 'direction_sheet.csv',
        saved_path: `channels/${channel}/episodes/${episodeId}/output/direction_sheet.csv`,
        csv_content: csvContent,
      });
    } catch (err) {
      console.error('Failed to export CSV:', err);
      res.status(500).json({ error: 'CSVの書き出しに失敗しました。' });
    }
  });

  // F-10: Read subtitles.srt
  app.get('/api/episodes/:channel/:episodeId/subtitles', async (req: Request, res: Response) => {
    const { channel, episodeId } = req.params;
    const outputDir = resolveEpisodeOutputDir(channel, episodeId);
    if (!outputDir) {
      res.status(400).json({ error: '不正なチャンネルまたはエピソードIDです。' });
      return;
    }

    const srtPath = await findSubtitleFile(outputDir);
    if (!srtPath) {
      res.json({ available: false, content: '' });
      return;
    }

    try {
      const rawBuf = await fsp.readFile(srtPath);
      const content = decodeSubtitleBuffer(rawBuf);
      res.json({ available: true, content });
    } catch {
      res.json({ available: false, content: '' });
    }
  });

  // Read render_meta.json (Draft/Final profile, resolution, fps, video_version)
  app.get('/api/episodes/:channel/:episodeId/render-meta', async (req: Request, res: Response) => {
    const { channel, episodeId } = req.params;
    const outputDir = resolveEpisodeOutputDir(channel, episodeId);
    if (!outputDir) {
      res.status(400).json({ error: '不正なチャンネルまたはエピソードIDです。' });
      return;
    }
    const renderMeta = await readRenderMeta(outputDir);
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      available: Boolean(renderMeta),
      render_meta: renderMeta,
    });
  });

  // Thumbnail delivery: existing thumbnail image OR ffmpeg-extracted cached JPEG (.cutcue_thumb.jpg)
  app.get('/api/episodes/:channel/:episodeId/thumbnail', async (req: Request, res: Response) => {
    const { channel, episodeId } = req.params;
    const outputDir = resolveEpisodeOutputDir(channel, episodeId);
    if (!outputDir) {
      res.status(400).json({ error: '不正なチャンネルまたはエピソードIDです。' });
      return;
    }

    const resolved = await resolveOrGenerateThumbnail(outputDir);
    if (!resolved) {
      res.status(404).end();
      return;
    }

    try {
      const data = await fsp.readFile(resolved.filePath);
      res.setHeader('Content-Type', resolved.contentType);
      res.setHeader('Content-Length', String(data.length));
      res.setHeader('Cache-Control', 'no-cache');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Last-Modified', new Date(resolved.mtimeMs).toUTCString());
      res.status(200).send(data);
    } catch {
      res.status(404).end();
    }
  });

  // F-02: HTTP 206 Partial Content Range streaming for final.mp4
  app.get('/api/episodes/:channel/:episodeId/video', async (req: Request, res: Response) => {
    const { channel, episodeId } = req.params;
    const outputDir = resolveEpisodeOutputDir(channel, episodeId);
    if (!outputDir) {
      res.status(400).json({ error: '不正なチャンネルまたはエピソードIDです。' });
      return;
    }

    const videoPath = resolveSafeFile(outputDir, 'final.mp4');
    if (!videoPath) {
      res.status(400).json({ error: '不正なファイルパスです。' });
      return;
    }

    let stat: fs.Stats;
    try {
      stat = await fsp.stat(videoPath);
      if (!stat.isFile()) {
        res.status(404).end();
        return;
      }
    } catch {
      res.status(404).json({ error: 'final.mp4 が見つかりません。' });
      return;
    }

    const fileSize = stat.size;
    const rangeHeader = req.headers.range;

    if (rangeHeader) {
      const match = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader.trim());
      if (!match) {
        res.status(416).setHeader('Content-Range', `bytes */${fileSize}`).end();
        return;
      }

      const startStr = match[1];
      const endStr = match[2];
      let start: number;
      let end: number;

      if (startStr === '' && endStr !== '') {
        const suffixLen = Number.parseInt(endStr, 10);
        start = Math.max(fileSize - suffixLen, 0);
        end = fileSize - 1;
      } else {
        start = Number.parseInt(startStr, 10);
        end = endStr ? Math.min(Number.parseInt(endStr, 10), fileSize - 1) : fileSize - 1;
      }

      if (Number.isNaN(start) || Number.isNaN(end) || start > end || start >= fileSize) {
        res.status(416).setHeader('Content-Range', `bytes */${fileSize}`).end();
        return;
      }

      const chunkSize = end - start + 1;
      res.writeHead(206, {
        'Content-Range': `bytes ${start}-${end}/${fileSize}`,
        'Accept-Ranges': 'bytes',
        'Content-Length': chunkSize,
        'Content-Type': 'video/mp4',
        'Cache-Control': 'no-cache',
      });

      const stream = fs.createReadStream(videoPath, { start, end });
      stream.on('error', () => {
        if (!res.headersSent) res.status(500).end();
        else res.destroy();
      });
      stream.pipe(res);
    } else {
      res.writeHead(200, {
        'Accept-Ranges': 'bytes',
        'Content-Length': fileSize,
        'Content-Type': 'video/mp4',
        'Cache-Control': 'no-cache',
      });
      const stream = fs.createReadStream(videoPath);
      stream.on('error', () => {
        if (!res.headersSent) res.status(500).end();
        else res.destroy();
      });
      stream.pipe(res);
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, HOST, () => {
    console.log(`CutCue Studio listening on http://${HOST}:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
