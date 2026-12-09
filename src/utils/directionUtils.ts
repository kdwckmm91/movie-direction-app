import type { CueStatus, DirectionRow, DirectionSheet, SrtEntry } from '../types/direction';
import { STATUS_META } from '../types/direction';

export function formatTimecode(seconds: number, withTenths = false): string {
  if (!Number.isFinite(seconds) || seconds < 0) {
    return withTenths ? '00:00.0' : '00:00';
  }
  const totalSec = Math.floor(seconds);
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  const mm = String(mins).padStart(2, '0');
  const ss = String(secs).padStart(2, '0');
  if (!withTenths) {
    return `${mm}:${ss}`;
  }
  const tenths = Math.floor((seconds - totalSec) * 10);
  return `${mm}:${ss}.${tenths}`;
}

export function formatFileSize(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 B';
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function parseSrtTimestamp(ts: string): number {
  const match = /(\d{1,2}):(\d{2}):(\d{2})[,.](\d{1,3})/.exec(ts.trim());
  if (!match) return 0;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  const seconds = Number(match[3]);
  const millis = Number(match[4].padEnd(3, '0'));
  return hours * 3600 + minutes * 60 + seconds + millis / 1000;
}

export function parseSrt(content: string): SrtEntry[] {
  if (!content || !content.trim()) return [];
  const normalized = content.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const blocks = normalized.split(/\n{2,}/);
  const entries: SrtEntry[] = [];

  for (const block of blocks) {
    const lines = block
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);
    if (lines.length < 2) continue;

    let timeLineIdx = 0;
    let index = entries.length + 1;
    if (/^\d+$/.test(lines[0])) {
      index = Number(lines[0]);
      timeLineIdx = 1;
    }

    const timeLine = lines[timeLineIdx];
    if (!timeLine || !timeLine.includes('-->')) continue;
    const [startRaw, endRaw] = timeLine.split('-->');
    if (!startRaw || !endRaw) continue;

    const text = lines.slice(timeLineIdx + 1).join('\n').trim();
    entries.push({
      index,
      start_sec: parseSrtTimestamp(startRaw),
      end_sec: parseSrtTimestamp(endRaw),
      text,
    });
  }

  return entries.sort((a, b) => a.start_sec - b.start_sec);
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

export function findSrtAtTime(entries: SrtEntry[], timeSec: number): SrtEntry | null {
  for (const entry of entries) {
    if (timeSec >= entry.start_sec && timeSec <= entry.end_sec) {
      return entry;
    }
  }
  return null;
}

export function findOverlappingSrts(entries: SrtEntry[], startSec: number, endSec: number): SrtEntry[] {
  return entries.filter((e) => e.end_sec > startSec + 0.05 && e.start_sec < endSec - 0.05);
}

export function buildAiPromptMarkdown(sheet: DirectionSheet): {
  markdown: string;
  count: number;
} {
  const actionable = sheet.rows.filter(
    (row) => row.status === 'needs_fix' || row.direction_comment.trim().length > 0
  );

  const headerLines = [
    `# 動画修正ディレクション指示書`,
    `- **チャンネル**: \`${sheet.channel}\``,
    `- **エピソードID**: \`${sheet.episode_id}\``,
    `- **対象Cue件数**: ${actionable.length}件 / 全${sheet.rows.length}件`,
    ``,
    `以下の該当 Beat / Cue について、修正指示に沿って \`script.json\` または Remotion 演出を更新してください。`,
    ``,
  ];

  if (actionable.length === 0) {
    return {
      markdown: [...headerLines, `> 現在「要修正」またはコメント記入済みの Cue はありません。`].join('\n'),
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

    return [
      `## ${idx + 1}. \`${row.beat_id}\` (Cue #${row.cue_index}) — ${row.time_label}`,
      `- **ステータス**: ${statusLabel} / **カテゴリ**: ${tagsLine}`,
      `- **時間帯**: ${row.start_sec.toFixed(2)}s 〜 ${row.end_sec.toFixed(2)}s`,
      `- **ナレーション**: ${row.narration}`,
      `- **現状の演出**: ${row.current_direction || '（記載なし）'}`,
      `- **修正指示**: ${row.direction_comment.trim() || '（要修正フラグのみ・コメント未記入）'}`,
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

  const validStatuses = new Set<CueStatus>(['unreviewed', 'ok', 'needs_fix', 'resolved']);
  const rows: DirectionRow[] = obj.rows.map((item, idx) => {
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
