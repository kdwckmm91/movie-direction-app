import type {
  AnnotationType,
  CoordBaseMode,
  CoordPoint,
  CueStatus,
  DirectionAnnotation,
  DirectionRow,
  DirectionSheet,
  SrtEntry,
  VideoOrientation,
} from '../types/direction';
import { STATUS_META } from '../types/direction';

export function formatTimecode(seconds: number, withTenths = false): string {
  if (!Number.isFinite(seconds) || seconds < 0) {
    return withTenths ? '00:00.0' : '00:00';
  }
  if (!withTenths) {
    const totalSec = Math.floor(seconds + 1e-6);
    const hours = Math.floor(totalSec / 3600);
    const mins = Math.floor((totalSec % 3600) / 60);
    const secs = totalSec % 60;
    const mm = String(mins).padStart(2, '0');
    const ss = String(secs).padStart(2, '0');
    return hours > 0 ? `${String(hours).padStart(2, '0')}:${mm}:${ss}` : `${mm}:${ss}`;
  }
  const totalTenths = Math.round(seconds * 10);
  const tenths = totalTenths % 10;
  const totalSec = Math.floor(totalTenths / 10);
  const hours = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  const mm = String(mins).padStart(2, '0');
  const ss = String(secs).padStart(2, '0');
  return hours > 0
    ? `${String(hours).padStart(2, '0')}:${mm}:${ss}.${tenths}`
    : `${mm}:${ss}.${tenths}`;
}

export function formatSrtTimecode(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) {
    return '00:00.000';
  }
  const totalMs = Math.round(seconds * 1000);
  const ms = totalMs % 1000;
  const totalSec = Math.floor(totalMs / 1000);
  const hours = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  const mm = String(mins).padStart(2, '0');
  const ss = String(secs).padStart(2, '0');
  const mmm = String(ms).padStart(3, '0');
  return hours > 0
    ? `${String(hours).padStart(2, '0')}:${mm}:${ss}.${mmm}`
    : `${mm}:${ss}.${mmm}`;
}

export function decodeSubtitleBytes(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  if (bytes.length >= 2) {
    if (bytes[0] === 0xff && bytes[1] === 0xfe) {
      return new TextDecoder('utf-16le').decode(bytes);
    }
    if (bytes[0] === 0xfe && bytes[1] === 0xff) {
      return new TextDecoder('utf-16be').decode(bytes);
    }
  }
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    try {
      return new TextDecoder('shift_jis').decode(bytes);
    } catch {
      return new TextDecoder('utf-8').decode(bytes);
    }
  }
}

export function formatFileSize(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 B';
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function parseSrtTimestamp(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  // Match 3-part HH:MM:SS[,. : ]frac (optional frac) at start, ignoring trailing WebVTT cue settings
  const hmsMatch = /^(\d{1,3}):(\d{1,2}):(\d{1,2})(?:[.,:](\d+))?(?:\s|$)/.exec(trimmed);
  if (hmsMatch) {
    const hours = Number(hmsMatch[1]);
    const minutes = Number(hmsMatch[2]);
    const seconds = Number(hmsMatch[3]);
    const frac = hmsMatch[4] ? Number(`0.${hmsMatch[4]}`) : 0;
    if (minutes >= 60 || seconds >= 60) {
      // Allow >59 only if total seconds is valid; still compute directly
    }
    return Math.round((hours * 3600 + minutes * 60 + seconds + frac) * 1000) / 1000;
  }

  // Match 2-part MM:SS[,.]frac (optional frac), e.g., WebVTT or shorthand SRT
  const msMatch = /^(\d{1,3}):(\d{1,2})(?:[.,](\d+))?(?:\s|$)/.exec(trimmed);
  if (msMatch) {
    const minutes = Number(msMatch[1]);
    const seconds = Number(msMatch[2]);
    const frac = msMatch[3] ? Number(`0.${msMatch[3]}`) : 0;
    return Math.round((minutes * 60 + seconds + frac) * 1000) / 1000;
  }

  return null;
}

function parseSrtTimeRangeLine(line: string): { startSec: number; endSec: number } | null {
  const arrowIdx = line.indexOf('-->');
  if (arrowIdx < 0) return null;
  const startRaw = line.slice(0, arrowIdx).trim();
  const endRaw = line.slice(arrowIdx + 3).trim();
  const startSec = parseSrtTimestamp(startRaw);
  const endSec = parseSrtTimestamp(endRaw);
  if (startSec === null || endSec === null) return null;
  if (endSec < startSec) return null;
  return { startSec, endSec };
}

function cleanSubtitleText(rawText: string): string {
  return rawText
    .replace(/\{\\[^}]*\}/g, '') // Strip ASS/SSA positioning tags like {\an8}
    .replace(/<\/?(?:i|b|u|font)(?:\s[^>]*)?>/gi, '') // Strip basic SRT inline HTML tags
    .trim();
}

export function parseSrt(content: string): SrtEntry[] {
  if (!content || !content.trim()) return [];
  const normalized = content
    .replace(/^\uFEFF/, '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n');

  const lines = normalized.split('\n');
  const entries: SrtEntry[] = [];

  let currentIndex: number | null = null;
  let currentStart: number | null = null;
  let currentEnd: number | null = null;
  let currentTextLines: string[] = [];

  const flushCurrent = () => {
    if (currentStart === null || currentEnd === null) return;
    // Trim leading/trailing empty lines
    while (currentTextLines.length > 0 && currentTextLines[0].trim() === '') {
      currentTextLines.shift();
    }
    while (
      currentTextLines.length > 0 &&
      currentTextLines[currentTextLines.length - 1].trim() === ''
    ) {
      currentTextLines.pop();
    }
    const text = cleanSubtitleText(currentTextLines.join('\n'));
    if (text) {
      entries.push({
        index: currentIndex ?? entries.length + 1,
        start_sec: currentStart,
        end_sec: currentEnd,
        text,
      });
    }
    currentIndex = null;
    currentStart = null;
    currentEnd = null;
    currentTextLines = [];
  };

  let pendingIndex: number | null = null;
  let skippingVttBlock = false;

  for (let i = 0; i < lines.length; i++) {
    const rawLine = lines[i];
    const trimmed = rawLine.trim();

    // Skip WebVTT header / NOTE / STYLE blocks before/between cues
    if (currentStart === null) {
      if (i === 0 && /^WEBVTT(?:\s|$)/i.test(trimmed)) {
        skippingVttBlock = true;
        continue;
      }
      if (skippingVttBlock) {
        if (trimmed === '') {
          skippingVttBlock = false;
        }
        continue;
      }
      if (/^(?:NOTE|STYLE|REGION)(?:\s|$)/.test(trimmed)) {
        skippingVttBlock = true;
        continue;
      }
    }

    const range = parseSrtTimeRangeLine(trimmed);
    if (range) {
      // If we were inside an entry without a blank separator, check if the last collected line was the next cue's index
      let nextIdx = pendingIndex;
      if (currentStart !== null) {
        while (
          currentTextLines.length > 0 &&
          currentTextLines[currentTextLines.length - 1].trim() === ''
        ) {
          currentTextLines.pop();
        }
        if (
          nextIdx === null &&
          currentTextLines.length > 0 &&
          /^\d+$/.test(currentTextLines[currentTextLines.length - 1].trim())
        ) {
          nextIdx = Number(currentTextLines.pop()!.trim());
        }
        flushCurrent();
      }
      currentIndex = nextIdx ?? entries.length + 1;
      currentStart = range.startSec;
      currentEnd = range.endSec;
      currentTextLines = [];
      pendingIndex = null;
      continue;
    }

    if (trimmed === '') {
      if (currentStart !== null) {
        flushCurrent();
      }
      pendingIndex = null;
      continue;
    }

    if (currentStart === null) {
      if (/^\d+$/.test(trimmed)) {
        pendingIndex = Number(trimmed);
      } else {
        pendingIndex = null;
      }
    } else {
      currentTextLines.push(trimmed);
    }
  }

  flushCurrent();

  return entries.sort((a, b) => a.start_sec - b.start_sec || a.index - b.index);
}

export function findActiveCueIndex(rows: DirectionRow[], timeSec: number): number {
  if (rows.length === 0) return -1;
  // Exact match within [start_sec, end_sec)
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    if (timeSec >= row.start_sec && timeSec < row.end_sec) {
      return i;
    }
  }
  // If at/past the very end of the last row, clamp to last row
  if (timeSec >= rows[rows.length - 1].start_sec) {
    return rows.length - 1;
  }
  // If slightly in a gap between rows, pick the closest preceding row
  let candidate = 0;
  for (let i = 0; i < rows.length; i++) {
    if (rows[i].start_sec <= timeSec) {
      candidate = i;
    } else {
      break;
    }
  }
  return candidate;
}

export function findSrtsAtTime(entries: SrtEntry[], timeSec: number): SrtEntry[] {
  const epsilon = 1e-4;
  return entries.filter((entry) => {
    if (entry.end_sec <= entry.start_sec) {
      return Math.abs(timeSec - entry.start_sec) <= epsilon;
    }
    return timeSec + epsilon >= entry.start_sec && timeSec < entry.end_sec - epsilon;
  });
}

export function findSrtAtTime(entries: SrtEntry[], timeSec: number): SrtEntry | null {
  const active = findSrtsAtTime(entries, timeSec);
  return active.length > 0 ? active[active.length - 1] : null;
}

export function findOverlappingSrts(entries: SrtEntry[], startSec: number, endSec: number): SrtEntry[] {
  return entries.filter((e) => e.end_sec > startSec + 0.01 && e.start_sec < endSec - 0.01);
}

export interface RenderedVideoRect {
  left: number;
  top: number;
  width: number;
  height: number;
  offsetX: number;
  offsetY: number;
  nativeWidth: number;
  nativeHeight: number;
}

export function roundCoord(val: number): number {
  const r = Math.round(val * 10) / 10;
  return r === 0 ? 0 : r;
}

export function normalizeAngleDeg(deg: number): number {
  if (!Number.isFinite(deg)) return 0;
  let norm = (((deg + 180) % 360) + 360) % 360 - 180;
  if (norm === -180 && deg > 0) norm = 180;
  return roundCoord(norm);
}

export function getRenderedVideoRect(videoEl: HTMLVideoElement): RenderedVideoRect | null {
  const rect = videoEl.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return null;

  const nativeWidth = videoEl.videoWidth > 0 ? videoEl.videoWidth : 1920;
  const nativeHeight = videoEl.videoHeight > 0 ? videoEl.videoHeight : 1080;
  const elemAspect = rect.width / rect.height;
  const videoAspect = nativeWidth / nativeHeight;

  let width = rect.width;
  let height = rect.height;
  let offsetX = 0;
  let offsetY = 0;

  if (elemAspect > videoAspect) {
    height = rect.height;
    width = rect.height * videoAspect;
    offsetX = (rect.width - width) / 2;
  } else {
    width = rect.width;
    height = rect.width / videoAspect;
    offsetY = (rect.height - height) / 2;
  }

  return {
    left: rect.left + offsetX,
    top: rect.top + offsetY,
    width,
    height,
    offsetX,
    offsetY,
    nativeWidth,
    nativeHeight,
  };
}

export function detectVideoOrientation(width: number, height: number): VideoOrientation {
  if (width > 0 && height > 0 && width / height < 0.85) {
    return 'portrait';
  }
  return 'landscape';
}

export function getStandard1080pResolution(orientation: VideoOrientation): {
  width: number;
  height: number;
} {
  return orientation === 'portrait'
    ? { width: 1080, height: 1920 }
    : { width: 1920, height: 1080 };
}

export function resolveCoordBaseResolution(
  nativeWidth: number,
  nativeHeight: number,
  mode: CoordBaseMode,
  fallbackOrientation: VideoOrientation = 'landscape'
): { width: number; height: number } {
  const hasNative = nativeWidth > 0 && nativeHeight > 0;
  const orientation = hasNative
    ? detectVideoOrientation(nativeWidth, nativeHeight)
    : fallbackOrientation;

  if (mode === '1080p') {
    if (!hasNative) {
      return getStandard1080pResolution(orientation);
    }
    const aspect = nativeWidth / nativeHeight;
    if (orientation === 'portrait') {
      if (Math.abs(aspect - 9 / 16) < 0.08) {
        return { width: 1080, height: 1920 };
      }
    } else if (Math.abs(aspect - 16 / 9) < 0.08) {
      return { width: 1920, height: 1080 };
    }
  }

  if (hasNative) {
    return {
      width: Math.round(nativeWidth),
      height: Math.round(nativeHeight),
    };
  }
  return getStandard1080pResolution(orientation);
}

export function clientToVideoCoords(
  clientX: number,
  clientY: number,
  videoRect: RenderedVideoRect,
  baseResolution: { width: number; height: number },
  clamp: boolean
): CoordPoint | null {
  const relX = (clientX - videoRect.left) / videoRect.width;
  const relY = (clientY - videoRect.top) / videoRect.height;

  if (!clamp && (relX < 0 || relX > 1 || relY < 0 || relY > 1)) {
    return null;
  }

  const clampedX = Math.min(1, Math.max(0, relX));
  const clampedY = Math.min(1, Math.max(0, relY));

  return {
    x: roundCoord(clampedX * baseResolution.width),
    y: roundCoord(clampedY * baseResolution.height),
  };
}

export function formatAnnotationToken(ann: DirectionAnnotation): string {
  if (ann.type === 'point' && ann.point) {
    return `(x=${Math.round(ann.point.x)}, y=${Math.round(ann.point.y)})`;
  }
  if (ann.type === 'arrow' && ann.from && ann.to) {
    return `[矢印: (${Math.round(ann.from.x)}, ${Math.round(ann.from.y)}) -> (${Math.round(
      ann.to.x
    )}, ${Math.round(ann.to.y)})]`;
  }
  if (ann.type === 'rect' && ann.center && typeof ann.width === 'number' && typeof ann.height === 'number') {
    const angle = normalizeAngleDeg(ann.angle_deg ?? 0);
    return `[長方形: 中心(${Math.round(ann.center.x)}, ${Math.round(ann.center.y)}), 幅${Math.round(
      ann.width
    )}×高${Math.round(ann.height)}, 角度${angle.toFixed(1)}°]`;
  }
  if (ann.type === 'circle' && ann.center && typeof ann.radius === 'number') {
    return `[円: 中心(${Math.round(ann.center.x)}, ${Math.round(ann.center.y)}), 半径${Math.round(
      ann.radius
    )}]`;
  }
  if (ann.type === 'box' && ann.box) {
    return `[範囲: x=${Math.round(ann.box.x)}, y=${Math.round(ann.box.y)}, w=${Math.round(
      ann.box.width
    )}, h=${Math.round(ann.box.height)}]`;
  }
  return '';
}

export function insertTokenAtCursor(
  text: string,
  token: string,
  selectionStart: number | null,
  selectionEnd: number | null
): { nextText: string; nextCursorPos: number } {
  if (!token) return { nextText: text, nextCursorPos: text.length };

  if (
    selectionStart !== null &&
    selectionEnd !== null &&
    selectionStart >= 0 &&
    selectionEnd <= text.length
  ) {
    const before = text.slice(0, selectionStart);
    const after = text.slice(selectionEnd);
    const needLeadingSpace = before.length > 0 && !/[\s\n（(「\[]$/.test(before);
    const needTrailingSpace = after.length > 0 && !/^[\s\n、。）)」\]]/.test(after);
    const inserted = `${needLeadingSpace ? ' ' : ''}${token}${needTrailingSpace ? ' ' : ''}`;
    const nextText = before + inserted + after;
    const nextCursorPos = before.length + inserted.length;
    return { nextText, nextCursorPos };
  }

  const trimmedEnd = text.replace(/[ \t]+$/, '');
  const separator = trimmedEnd.length === 0 ? '' : trimmedEnd.endsWith('\n') ? '' : ' ';
  const nextText = `${trimmedEnd}${separator}${token}`;
  return { nextText, nextCursorPos: nextText.length };
}

export function replaceTokenInComment(
  text: string,
  oldToken: string | undefined,
  newToken: string
): string {
  if (!oldToken || !newToken || oldToken === newToken) return text;
  const idx = text.indexOf(oldToken);
  if (idx === -1) return text;
  return text.slice(0, idx) + newToken + text.slice(idx + oldToken.length);
}

export function removeTokenFromComment(text: string, token: string | undefined): string {
  if (!token) return text;
  const idx = text.indexOf(token);
  if (idx === -1) return text;
  const before = text.slice(0, idx);
  const after = text.slice(idx + token.length);
  if (before.endsWith(' ') && after.startsWith(' ')) {
    return (before.slice(0, -1) + after).trim();
  }
  return (before + after).replace(/[ \t]{2,}/g, ' ').trim();
}

export function isActionableDirectionRow(row: DirectionRow): boolean {
  return (
    row.direction_comment.trim().length > 0 ||
    Boolean(row.annotations && row.annotations.length > 0) ||
    Boolean(row.captures && row.captures.length > 0)
  );
}

function toPct1(val: number, denom: number): string {
  if (!Number.isFinite(val) || !Number.isFinite(denom) || denom <= 0) return '0%';
  const pct = Math.round((val / denom) * 1000) / 10;
  return `${pct}%`;
}

export function buildAiPromptMarkdown(sheet: DirectionSheet): {
  markdown: string;
  count: number;
  beatCount: number;
  skippedEmptyNeedsFixCount: number;
} {
  const actionable = sheet.rows.filter(isActionableDirectionRow);
  const skippedEmptyNeedsFixCount = sheet.rows.filter(
    (r) => r.status === 'needs_fix' && !isActionableDirectionRow(r)
  ).length;

  const safeIdRe = /^[a-zA-Z0-9_-]{1,128}$/;
  const isLocalFallback =
    !sheet.channel ||
    sheet.channel === 'local_import' ||
    !safeIdRe.test(sheet.channel) ||
    !safeIdRe.test(sheet.episode_id);
  const isCh4 = !isLocalFallback && sheet.channel === 'ch4_trivia_shorts';

  const epDir = isLocalFallback
    ? 'channels/<channel>/episodes/<episode_id>'
    : `channels/${sheet.channel}/episodes/${sheet.episode_id}`;
  const biblePath = isLocalFallback
    ? 'channels/<channel>/channel_bible.md'
    : `channels/${sheet.channel}/channel_bible.md`;

  // Group actionable rows by beat_id preserving first-seen order
  const beatGroups = new Map<string, DirectionRow[]>();
  for (const row of actionable) {
    const key = row.beat_id || 'unknown_beat';
    const list = beatGroups.get(key);
    if (list) list.push(row);
    else beatGroups.set(key, [row]);
  }
  const beatIds = Array.from(beatGroups.keys());

  // Map all rows per beat_id for full-beat timeline context
  const allRowsByBeat = new Map<string, DirectionRow[]>();
  for (const row of sheet.rows) {
    const key = row.beat_id || 'unknown_beat';
    const list = allRowsByBeat.get(key);
    if (list) list.push(row);
    else allRowsByBeat.set(key, [row]);
  }
  const actionableIds = new Set(actionable.map((r) => r.id));

  const formatTimelineLine = (r: DirectionRow, labelPrefix?: string): string => {
    const tag = actionableIds.has(r.id) ? ' **[★指示あり]**' : '';
    const prefix = labelPrefix ? `${labelPrefix} ` : '';
    const text = (r.narration || '（なし）').replace(/\s+/g, ' ').trim();
    return `> - ${prefix}\`Cue #${r.cue_index}\` (${r.time_label})${tag}: ${text}`;
  };

  const buildBeatContextBlock = (beatId: string, targetRows: DirectionRow[]): string | null => {
    const allBeatRows = allRowsByBeat.get(beatId) ?? [];
    if (isCh4 || allBeatRows.length <= 1) {
      // Ch 4 Shorts (1 scene = 1 row) or single-cue beat: attach +/-1 neighboring scene from sheet.rows
      const targetRow = targetRows[0];
      const globalIdx = sheet.rows.findIndex((r) => r.id === targetRow.id);
      if (globalIdx < 0 || sheet.rows.length <= 1) return null;
      const ctxLines: string[] = [`> **前後シーン文脈（音声・流れの基準）**`];
      if (globalIdx > 0) {
        const prev = sheet.rows[globalIdx - 1];
        ctxLines.push(
          `> - 直前 \`${prev.beat_id}\` (${prev.time_label}): ${(prev.narration || '（なし）').replace(/\s+/g, ' ').trim()}`
        );
      }
      ctxLines.push(
        `> - **現在 \`${targetRow.beat_id}\` (${targetRow.time_label}) [★指示あり]**: ${(targetRow.narration || '（なし）').replace(/\s+/g, ' ').trim()}`
      );
      if (globalIdx < sheet.rows.length - 1) {
        const next = sheet.rows[globalIdx + 1];
        ctxLines.push(
          `> - 直後 \`${next.beat_id}\` (${next.time_label}): ${(next.narration || '（なし）').replace(/\s+/g, ' ').trim()}`
        );
      }
      return ctxLines.join('\n');
    }

    // Standard multi-cue beat: show all cues if <= 8, otherwise window +/-2 around targets + first/last
    const total = allBeatRows.length;
    const includeIdx = new Set<number>();
    if (total <= 8) {
      for (let i = 0; i < total; i++) includeIdx.add(i);
    } else {
      includeIdx.add(0);
      includeIdx.add(total - 1);
      allBeatRows.forEach((r, idx) => {
        if (actionableIds.has(r.id)) {
          for (let d = -2; d <= 2; d++) {
            const ni = idx + d;
            if (ni >= 0 && ni < total) includeIdx.add(ni);
          }
        }
      });
    }

    const sortedIdx = Array.from(includeIdx).sort((a, b) => a - b);
    const lines: string[] = [`> **Beat 全 Cue タイムライン（音声同期の基準 / 全${total} Cue）**`];
    let prevShown = -1;
    for (const idx of sortedIdx) {
      if (prevShown >= 0 && idx > prevShown + 1) {
        const fromCue = allBeatRows[prevShown + 1].cue_index;
        const toCue = allBeatRows[idx - 1].cue_index;
        lines.push(`> - …（Cue #${fromCue}〜#${toCue} 省略）`);
      }
      lines.push(formatTimelineLine(allBeatRows[idx]));
      prevShown = idx;
    }
    return lines.join('\n');
  };

  const headerLines = [
    `# 動画修正ディレクション`,
    ``,
    isLocalFallback
      ? `- **対象エピソード**: \`${sheet.episode_id}\`（ローカル読込）`
      : `- **対象エピソード**: \`${epDir}\``,
    isCh4
      ? `- **編集対象**: \`${epDir}/scenario.json\`（必要に応じて Remotion 演出）`
      : `- **編集対象**: \`${epDir}/script.json\`（必要に応じて Remotion 演出・\`ComposedScene\` / \`*Blocks.tsx\`）`,
    `- **参照ルール**: \`${biblePath}\``,
    `- **対象**: ${actionable.length} Cue（${beatIds.length} Beat）`,
  ];

  if (actionable.length === 0) {
    return {
      markdown: [
        ...headerLines,
        ``,
        `> 現在コメント・座標・静止画が記入された Cue はありません。`,
      ].join('\n'),
      count: 0,
      beatCount: 0,
      skippedEmptyNeedsFixCount,
    };
  }

  const beatSections: string[] = [];
  for (const [beatId, beatRows] of beatGroups.entries()) {
    const cueBlocks = beatRows.map((row) => {
      const lines: string[] = [
        `#### Cue #${row.cue_index} (${row.time_label} / ${row.start_sec.toFixed(2)}s - ${row.end_sec.toFixed(2)}s)`,
        `- **ナレーション**: ${row.narration || '（なし）'}`,
      ];

      const curDir = row.current_direction.trim();
      if (curDir) {
        lines.push(`- **現状の演出**: ${curDir}`);
      }

      const comment = row.direction_comment.trim();
      if (comment) {
        lines.push(`- **指示**: ${comment}`);
      }

      if (row.annotations && row.annotations.length > 0) {
        const firstRes = row.annotations[0].base_resolution;
        lines.push(
          `- **座標**（基準解像度: \`${firstRes.width}x${firstRes.height}\`）:`
        );
        lines.push(
          `  > ※画面全体（${firstRes.width}x${firstRes.height}）に対する比率（screen%）。\`free_stage\` の \`stage_items\`（\`x/y/w/h\`）はステージ内側コンテナ基準のため目安値として調整`
        );
        for (const ann of row.annotations) {
          const bw = ann.base_resolution.width || 1920;
          const bh = ann.base_resolution.height || 1080;
          const ts = `${ann.time_sec.toFixed(2)}s`;

          if (ann.type === 'point' && ann.point) {
            lines.push(
              `  - \`${ann.id}\` [point @ ${ts}]: px(${ann.point.x}, ${ann.point.y}) / screen%(x=${toPct1(ann.point.x, bw)}, y=${toPct1(ann.point.y, bh)})`
            );
          } else if (ann.type === 'arrow' && ann.from && ann.to) {
            lines.push(
              `  - \`${ann.id}\` [arrow @ ${ts}]: px(${ann.from.x}, ${ann.from.y}) -> (${ann.to.x}, ${ann.to.y}) / screen%(${toPct1(ann.from.x, bw)}, ${toPct1(ann.from.y, bh)}) -> (${toPct1(ann.to.x, bw)}, ${toPct1(ann.to.y, bh)})`
            );
          } else if (
            ann.type === 'rect' &&
            ann.center &&
            typeof ann.width === 'number' &&
            typeof ann.height === 'number'
          ) {
            const angle = normalizeAngleDeg(ann.angle_deg ?? 0);
            const left = roundCoord(ann.center.x - ann.width / 2);
            const top = roundCoord(ann.center.y - ann.height / 2);
            const hasRot = Math.abs(angle) >= 0.05;
            const rotSuffix = hasRot
              ? ` / center=(${toPct1(ann.center.x, bw)}, ${toPct1(ann.center.y, bh)}) rot=${angle.toFixed(1)}°`
              : '';
            lines.push(
              `  - \`${ann.id}\` [rect @ ${ts}]: px(left=${left}, top=${top}, w=${ann.width}, h=${ann.height}) / screen%(left=${toPct1(left, bw)}, top=${toPct1(top, bh)}, w=${toPct1(ann.width, bw)}, h=${toPct1(ann.height, bh)})${rotSuffix}`
            );
          } else if (ann.type === 'circle' && ann.center && typeof ann.radius === 'number') {
            lines.push(
              `  - \`${ann.id}\` [circle @ ${ts}]: px(cx=${ann.center.x}, cy=${ann.center.y}, r=${ann.radius}) / screen%(cx=${toPct1(ann.center.x, bw)}, cy=${toPct1(ann.center.y, bh)}, r_w=${toPct1(ann.radius, bw)})`
            );
          } else if (ann.type === 'box' && ann.box) {
            lines.push(
              `  - \`${ann.id}\` [box @ ${ts}]: px(x=${ann.box.x}, y=${ann.box.y}, w=${ann.box.width}, h=${ann.box.height}) / screen%(x=${toPct1(ann.box.x, bw)}, y=${toPct1(ann.box.y, bh)}, w=${toPct1(ann.box.width, bw)}, h=${toPct1(ann.box.height, bh)})`
            );
          }
        }
      }

      if (row.captures && row.captures.length > 0) {
        lines.push(
          `- **添付静止画**: ${row.captures
            .map((c) => `${formatTimecode(c.timestamp_sec, true)} (${c.label || 'PNG'})`)
            .join(' / ')}`
        );
      }

      return lines.join('\n');
    });

    const ctxBlock = buildBeatContextBlock(beatId, beatRows);
    const parts = [`### Beat \`${beatId}\``];
    if (ctxBlock) parts.push('', ctxBlock);
    parts.push('', cueBlocks.join('\n\n'));
    beatSections.push(parts.join('\n'));
  }

  const beatsArg = beatIds.join(',');
  const footerLines = isCh4
    ? [
        `## 制約・完了チェック`,
        `- 指示された Beat 以外は変更しない（無関係なファイル・他シーンの尺・未コミット変更を触らない）`,
        `- **音声×映像の同期原則**: 画面演出の追加・改修に伴い当該シーンのナレーション（\`text\` / \`voiceText\`）と意味・タイミングが噛み合わなくなる場合は、当該シーンのナレーションも同時最適化してよい（変更時は必ず Before/After 差分を報告する）`,
        `- 修正後、必要に応じて以下で検証・確認する:`,
        `  1. シナリオ検証: \`python3 pipeline/validate_ch4_scenario.py ${epDir}/scenario.json\``,
      ]
    : [
        `## 制約・完了チェック`,
        `- 指示された Beat 以外は変更しない（無関係なファイル・他Beatの尺・未コミット変更を触らない）`,
        `- **音声×映像の同期原則**: 画面演出の追加・改修に伴い同 Beat 内のナレーションと意味・タイミングが噛み合わなくなる場合は、**同 Beat の \`script.json\`（\`cues[].text\`）も同時最適化してよい**（変更時は必ず Before/After 差分を報告し、\`prepare_remotion.py\` で音声再合成する）。未言及要素は言及 Cue まで非表示（\`opacity: 0\`）を原則とする`,
        `- **実装前 Sync Table**: 演出を追加・改修する前に、対象 Beat の全 Cue について \`Cue # | ナレーション要点 | 画面状態（初出/変化/常駐/非表示） | 台本調整要否\` を確認してから編集に着手する`,
        `- 修正後、必要に応じて以下で検証・確認する:`,
        `  1. 静的検証: \`python3 pipeline/validate_script.py ${epDir}/script.json\``,
        `  2. Props 同期（\`script.json\` 変更時）: \`python3 pipeline/prepare_remotion.py ${epDir}/script.json\``,
        `  3. レイアウト監査: \`python3 pipeline/audit_layout_dom.py ${epDir} --beats ${beatsArg}\``,
        `  4. 差分確認レンダリング（Draft）: \`python3 pipeline/render_cached.py ${epDir}\`（TSX 修正時のみ \`--force-beats ${beatsArg}\`）`,
      ];

  return {
    markdown: [headerLines.join('\n'), beatSections.join('\n\n'), footerLines.join('\n')].join(
      '\n\n'
    ),
    count: actionable.length,
    beatCount: beatIds.length,
    skippedEmptyNeedsFixCount,
  };
}

function escapeCsvCell(value: string): string {
  const normalized = value.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  if (/[",\n]/.test(normalized)) {
    return `"${normalized.replace(/"/g, '""')}"`;
  }
  return normalized;
}

export function buildDirectionCsv(sheet: DirectionSheet, includeExtraColumns: boolean): string {
  const headers = includeExtraColumns
    ? ['時間', 'Beat ID', 'ナレーション内容', '現状の演出・動きの狙い', 'ディレクション', 'ステータス', 'タグ']
    : ['時間', 'Beat ID', 'ナレーション内容', '現状の演出・動きの狙い', 'ディレクション'];

  const lines = [headers.map(escapeCsvCell).join(',')];

  for (const row of sheet.rows) {
    const cols = [
      row.time_label,
      row.beat_id,
      row.narration,
      row.current_direction,
      row.direction_comment,
    ];
    if (includeExtraColumns) {
      cols.push(STATUS_META[row.status]?.label ?? row.status);
      cols.push(row.tags.join(' / '));
    }
    lines.push(cols.map((c) => escapeCsvCell(String(c ?? ''))).join(','));
  }

  return '\uFEFF' + lines.join('\r\n') + '\r\n';
}

export function normalizeUploadedSheet(raw: unknown, fallbackEpisodeId: string): DirectionSheet {
  if (!raw || typeof raw !== 'object') {
    throw new Error('JSONのルートがオブジェクト形式ではありません。');
  }
  const obj = raw as Record<string, unknown>;
  if (!Array.isArray(obj.rows)) {
    throw new Error('direction_sheet.json に rows 配列が見つかりません。');
  }

  const rawRows: unknown[] = obj.rows;
  // Infer fallback base_resolution once from any valid annotation in the uploaded sheet
  let inferredBaseRes: { width: number; height: number } = { width: 1920, height: 1080 };
  outer: for (const candidateRow of rawRows) {
    if (!candidateRow || typeof candidateRow !== 'object') continue;
    const anns = (candidateRow as Record<string, unknown>).annotations;
    if (!Array.isArray(anns)) continue;
    for (const a of anns) {
      if (!a || typeof a !== 'object') continue;
      const br = (a as Record<string, unknown>).base_resolution;
      if (br && typeof br === 'object') {
        const brObj = br as Record<string, unknown>;
        if (
          typeof brObj.width === 'number' &&
          Number.isFinite(brObj.width) &&
          brObj.width > 0 &&
          typeof brObj.height === 'number' &&
          Number.isFinite(brObj.height) &&
          brObj.height > 0
        ) {
          inferredBaseRes = { width: Math.round(brObj.width), height: Math.round(brObj.height) };
          break outer;
        }
      }
    }
  }

  const validStatuses = new Set<CueStatus>(['unreviewed', 'ok', 'needs_fix', 'resolved']);
  const rows: DirectionRow[] = rawRows.map((item, idx) => {
    const r = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>;
    const beatId = typeof r.beat_id === 'string' && r.beat_id.trim() ? r.beat_id.trim() : `beat_${idx + 1}`;
    const cueIndex = typeof r.cue_index === 'number' && Number.isFinite(r.cue_index) ? r.cue_index : 0;
    const startSec = typeof r.start_sec === 'number' && Number.isFinite(r.start_sec) ? r.start_sec : idx * 5;
    const endSec =
      typeof r.end_sec === 'number' && Number.isFinite(r.end_sec) ? r.end_sec : startSec + 5;
    const timeLabel =
      typeof r.time_label === 'string' && r.time_label.trim()
        ? r.time_label
        : `${formatTimecode(startSec)} - ${formatTimecode(endSec)}`;
    const statusRaw = typeof r.status === 'string' ? (r.status as CueStatus) : 'unreviewed';
    const status: CueStatus = validStatuses.has(statusRaw) ? statusRaw : 'unreviewed';

    const captures = Array.isArray(r.captures)
      ? r.captures
          .filter((c): c is Record<string, unknown> => Boolean(c && typeof c === 'object'))
          .filter(
            (c) =>
              typeof c.id === 'string' &&
              typeof c.data_url === 'string' &&
              (c.data_url.startsWith('data:image/png;base64,') ||
                c.data_url.startsWith('data:image/jpeg;base64,'))
          )
          .slice(0, 6)
          .map((c) => ({
            id: String(c.id),
            timestamp_sec: typeof c.timestamp_sec === 'number' ? c.timestamp_sec : 0,
            data_url: String(c.data_url),
            label: typeof c.label === 'string' ? c.label : '',
          }))
      : undefined;

    const validAnnTypes = new Set<AnnotationType>(['point', 'arrow', 'box', 'rect', 'circle']);
    const annotations: DirectionAnnotation[] | undefined = Array.isArray(r.annotations)
      ? r.annotations
          .filter((a): a is Record<string, unknown> => Boolean(a && typeof a === 'object'))
          .filter(
            (a) =>
              typeof a.id === 'string' &&
              typeof a.type === 'string' &&
              validAnnTypes.has(a.type as AnnotationType)
          )
          .slice(0, 32)
          .map((a): DirectionAnnotation | null => {
            const type = a.type as AnnotationType;
            const resObj =
              a.base_resolution && typeof a.base_resolution === 'object'
                ? (a.base_resolution as Record<string, unknown>)
                : {};
            const base_resolution = {
              width:
                typeof resObj.width === 'number' && Number.isFinite(resObj.width) && resObj.width > 0
                  ? Math.round(resObj.width)
                  : inferredBaseRes.width,
              height:
                typeof resObj.height === 'number' && Number.isFinite(resObj.height) && resObj.height > 0
                  ? Math.round(resObj.height)
                  : inferredBaseRes.height,
            };
            const time_sec =
              typeof a.time_sec === 'number' && Number.isFinite(a.time_sec) ? a.time_sec : startSec;

            const readPt = (v: unknown): CoordPoint | null => {
              if (!v || typeof v !== 'object') return null;
              const p = v as Record<string, unknown>;
              if (typeof p.x === 'number' && Number.isFinite(p.x) && typeof p.y === 'number' && Number.isFinite(p.y)) {
                return { x: roundCoord(p.x), y: roundCoord(p.y) };
              }
              return null;
            };

            const base: DirectionAnnotation = {
              id: String(a.id),
              type,
              time_sec,
              base_resolution,
              ...(typeof a.inserted_text === 'string' ? { inserted_text: a.inserted_text } : {}),
            };
            if (type === 'point') {
              const pt = readPt(a.point);
              return pt ? { ...base, point: pt } : null;
            }
            if (type === 'arrow') {
              const from = readPt(a.from);
              const to = readPt(a.to);
              return from && to ? { ...base, from, to } : null;
            }
            if (type === 'rect') {
              const center = readPt(a.center);
              if (
                !center ||
                typeof a.width !== 'number' ||
                !Number.isFinite(a.width) ||
                typeof a.height !== 'number' ||
                !Number.isFinite(a.height)
              ) {
                return null;
              }
              return {
                ...base,
                center,
                width: roundCoord(Math.max(1, a.width)),
                height: roundCoord(Math.max(1, a.height)),
                angle_deg: normalizeAngleDeg(typeof a.angle_deg === 'number' ? a.angle_deg : 0),
              };
            }
            if (type === 'circle') {
              const center = readPt(a.center);
              if (!center || typeof a.radius !== 'number' || !Number.isFinite(a.radius)) {
                return null;
              }
              return {
                ...base,
                center,
                radius: roundCoord(Math.max(1, a.radius)),
              };
            }
            if (a.box && typeof a.box === 'object') {
              const b = a.box as Record<string, unknown>;
              if (
                typeof b.x === 'number' &&
                typeof b.y === 'number' &&
                typeof b.width === 'number' &&
                typeof b.height === 'number'
              ) {
                return {
                  ...base,
                  box: {
                    x: roundCoord(b.x),
                    y: roundCoord(b.y),
                    width: roundCoord(Math.max(0, b.width)),
                    height: roundCoord(Math.max(0, b.height)),
                  },
                };
              }
            }
            return null;
          })
          .filter((a): a is DirectionAnnotation => a !== null)
      : undefined;

    return {
      id: typeof r.id === 'string' && r.id.trim() ? r.id.trim() : `${beatId}__${cueIndex}`,
      beat_id: beatId,
      cue_index: cueIndex,
      time_label: timeLabel,
      start_sec: startSec,
      end_sec: endSec,
      narration: typeof r.narration === 'string' ? r.narration : '',
      current_direction: typeof r.current_direction === 'string' ? r.current_direction : '',
      direction_comment: typeof r.direction_comment === 'string' ? r.direction_comment : '',
      tags: Array.isArray(r.tags) ? r.tags.filter((t): t is string => typeof t === 'string') : [],
      status,
      ...(captures && captures.length > 0 ? { captures } : {}),
      ...(annotations && annotations.length > 0 ? { annotations } : {}),
    };
  });

  const maxEnd = rows.reduce((max, r) => Math.max(max, r.end_sec), 0);

  return {
    episode_id:
      typeof obj.episode_id === 'string' && obj.episode_id.trim()
        ? obj.episode_id.trim()
        : fallbackEpisodeId,
    channel: typeof obj.channel === 'string' && obj.channel.trim() ? obj.channel.trim() : 'local_import',
    fps: typeof obj.fps === 'number' && Number.isFinite(obj.fps) ? obj.fps : 60,
    duration_sec:
      typeof obj.duration_sec === 'number' && Number.isFinite(obj.duration_sec) && obj.duration_sec > 0
        ? obj.duration_sec
        : maxEnd,
    updated_at: typeof obj.updated_at === 'string' ? obj.updated_at : new Date().toISOString(),
    rows,
  };
}

export function downloadTextFile(filename: string, content: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function downloadDataUrl(filename: string, dataUrl: string): void {
  const a = document.createElement('a');
  a.href = dataUrl;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
}
