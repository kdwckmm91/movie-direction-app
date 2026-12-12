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

export function buildAiPromptMarkdown(sheet: DirectionSheet): {
  markdown: string;
  count: number;
} {
  const actionable = sheet.rows.filter(
    (row) =>
      row.status === 'needs_fix' ||
      row.direction_comment.trim().length > 0 ||
      (row.annotations && row.annotations.length > 0)
  );

  const headerLines = [
    `# 動画修正ディレクション指示書`,
    `- **チャンネル**: \`${sheet.channel}\``,
    `- **エピソードID**: \`${sheet.episode_id}\``,
    `- **対象Cue件数**: ${actionable.length}件 / 全${sheet.rows.length}件`,
    ``,
    `以下の該当 Beat / Cue について、修正指示および座標パラメータに沿って \`script.json\` または Remotion 演出を更新してください。`,
    ``,
  ];

  if (actionable.length === 0) {
    return {
      markdown: [...headerLines, `> 現在「要修正」またはコメント・座標記入済みの Cue はありません。`].join('\n'),
      count: 0,
    };
  }

  const itemBlocks = actionable.map((row, idx) => {
    const statusLabel = STATUS_META[row.status]?.label ?? row.status;
    const tagsLine = row.tags.length > 0 ? row.tags.join(', ') : '指定なし';
    const captureLine =
      row.captures && row.captures.length > 0
        ? `- **添付フレーム静止画**: ${row.captures
            .map((c) => `${formatTimecode(c.timestamp_sec, true)} (${c.label || 'PNG'})`)
            .join(' / ')}`
        : null;

    const annotationLines: string[] = [];
    if (row.annotations && row.annotations.length > 0) {
      const firstRes = row.annotations[0].base_resolution;
      annotationLines.push(
        `- **座標アノテーション**（基準解像度: \`${firstRes.width}x${firstRes.height}\`）:`
      );
      for (const ann of row.annotations) {
        const resTag = `${ann.base_resolution.width}x${ann.base_resolution.height}`;
        const ts = `${ann.time_sec.toFixed(2)}s`;
        if (ann.type === 'point' && ann.point) {
          annotationLines.push(
            `  - \`${ann.id}\` [point @ ${ts}, ${resTag}]: \`{ "x": ${ann.point.x}, "y": ${ann.point.y} }\``
          );
        } else if (ann.type === 'arrow' && ann.from && ann.to) {
          annotationLines.push(
            `  - \`${ann.id}\` [arrow @ ${ts}, ${resTag}]: \`{ "from": { "x": ${ann.from.x}, "y": ${ann.from.y} }, "to": { "x": ${ann.to.x}, "y": ${ann.to.y} } }\``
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
          annotationLines.push(
            `  - \`${ann.id}\` [rect @ ${ts}, ${resTag}]: \`{ "center": { "x": ${ann.center.x}, "y": ${ann.center.y} }, "width": ${ann.width}, "height": ${ann.height}, "angle_deg": ${angle.toFixed(1)} }\` (CSS/Remotion: \`left: ${left}px; top: ${top}px; width: ${ann.width}px; height: ${ann.height}px; transform: rotate(${angle.toFixed(1)}deg);\`)`
          );
        } else if (ann.type === 'circle' && ann.center && typeof ann.radius === 'number') {
          annotationLines.push(
            `  - \`${ann.id}\` [circle @ ${ts}, ${resTag}]: \`{ "center": { "x": ${ann.center.x}, "y": ${ann.center.y} }, "radius": ${ann.radius} }\` (SVG/Remotion: \`<circle cx="${ann.center.x}" cy="${ann.center.y}" r="${ann.radius}" />\`)`
          );
        } else if (ann.type === 'box' && ann.box) {
          annotationLines.push(
            `  - \`${ann.id}\` [box @ ${ts}, ${resTag}]: \`{ "x": ${ann.box.x}, "y": ${ann.box.y}, "width": ${ann.box.width}, "height": ${ann.box.height} }\``
          );
        }
      }
    }

    return [
      `## ${idx + 1}. \`${row.beat_id}\` (Cue #${row.cue_index}) — ${row.time_label}`,
      `- **ステータス**: ${statusLabel} / **カテゴリ**: ${tagsLine}`,
      `- **時間帯**: ${row.start_sec.toFixed(2)}s 〜 ${row.end_sec.toFixed(2)}s`,
      `- **ナレーション**: ${row.narration}`,
      `- **現状の演出**: ${row.current_direction || '（記載なし）'}`,
      `- **修正指示**: ${row.direction_comment.trim() || '（要修正フラグのみ・コメント未記入）'}`,
      ...annotationLines,
      ...(captureLine ? [captureLine] : []),
    ].join('\n');
  });

  return {
    markdown: [...headerLines, ...itemBlocks].join('\n\n'),
    count: actionable.length,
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
