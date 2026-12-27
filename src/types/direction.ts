export type CueStatus = 'unreviewed' | 'ok' | 'needs_fix' | 'resolved';

export const CORRECTION_TAGS = [
  '画像変更',
  'タイミング',
  '字幕',
  '演出・動き',
  'ナレーション',
  'レイアウト',
] as const;

export const SYMPTOM_TAG_GROUPS = [
  {
    id: 'layout',
    label: 'レイアウト',
    tags: ['字幕被り', 'アバター被り', '要素被り・余白', '文字小・過密'] as const,
  },
  {
    id: 'sync_motion',
    label: '同期・演出',
    tags: ['間合い調整', '発話同期ズレ', '段階表示・フォーカス', '演出単調・地味'] as const,
  },
  {
    id: 'audio_text',
    label: '音声・文字',
    tags: ['読み間違い・発音', 'SE・BGM音量', '誤字・表記'] as const,
  },
] as const;

export const SYMPTOM_TAGS = SYMPTOM_TAG_GROUPS.flatMap((g) => [...g.tags]);

export type CorrectionTag = (typeof CORRECTION_TAGS)[number] | (typeof SYMPTOM_TAGS)[number] | string;

export type RenderProfile = 'draft' | 'final' | 'unknown';

export interface RenderMeta {
  render_profile: RenderProfile;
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

export interface FrameCapture {
  id: string;
  timestamp_sec: number;
  data_url: string;
  label: string;
}

export type AnnotationType = 'point' | 'arrow' | 'rect' | 'circle' | 'box';

export type CoordBaseMode = '1080p' | 'native';

export type VideoOrientation = 'landscape' | 'portrait';

export type OrientationOverride = 'auto' | VideoOrientation;

export interface CoordPoint {
  x: number;
  y: number;
}

export interface CoordBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface DirectionAnnotation {
  id: string;
  type: AnnotationType;
  time_sec: number;
  point?: CoordPoint;
  from?: CoordPoint;
  to?: CoordPoint;
  box?: CoordBox;
  // Rect & Circle geometry (center-based for rotation stability)
  center?: CoordPoint;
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

export interface DirectionRow {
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
  status: CueStatus;
  captures?: FrameCapture[];
  annotations?: DirectionAnnotation[];
}

export interface DirectionSheet {
  episode_id: string;
  channel: string;
  fps: number;
  duration_sec: number;
  updated_at: string;
  rows: DirectionRow[];
}

export interface EpisodeSummary {
  channel: string;
  episode_id: string;
  source: 'server' | 'local';
  has_video: boolean;
  has_sheet: boolean;
  has_srt: boolean;
  has_remotion_props?: boolean;
  video_size_bytes: number;
  duration_sec: number;
  updated_at: string;
  row_count: number;
  needs_fix_count: number;
  ok_count: number;
  commented_count: number;
  render_meta?: RenderMeta | null;
  thumbnail_url?: string;
  // Local browser mode fields
  local_video_url?: string;
  local_sheet?: DirectionSheet;
  local_srt_content?: string;
}

export interface SrtEntry {
  index: number;
  start_sec: number;
  end_sec: number;
  text: string;
}

export type FilterMode = 'all' | 'needs_fix' | 'commented' | 'unreviewed';

export type CompareLayoutMode = 'off' | 'ab' | 'split' | 'side_by_side';

export type StageMode = 'mp4' | 'live';

export type SaveState = 'saved' | 'dirty' | 'saving' | 'error';

export const STATUS_META: Record<
  CueStatus,
  { label: string; shortLabel: string; textClass: string; borderClass: string; bgClass: string; markerColor: string }
> = {
  unreviewed: {
    label: '未確認',
    shortLabel: '未確認',
    textClass: 'text-[#8B94A6]',
    borderClass: 'border-[#2E3545]',
    bgClass: 'bg-[#1A1F2B]',
    markerColor: '#64748B',
  },
  ok: {
    label: 'OK',
    shortLabel: 'OK',
    textClass: 'text-[#34D399]',
    borderClass: 'border-[#10B981]/35',
    bgClass: 'bg-[#10B981]/10',
    markerColor: '#22C55E',
  },
  needs_fix: {
    label: '要修正',
    shortLabel: '要修正',
    textClass: 'text-[#FBBF24]',
    borderClass: 'border-[#F59E0B]/45',
    bgClass: 'bg-[#F59E0B]/12',
    markerColor: '#F59E0B',
  },
  resolved: {
    label: '修正済',
    shortLabel: '修正済',
    textClass: 'text-[#38BDF8]',
    borderClass: 'border-[#38BDF8]/35',
    bgClass: 'bg-[#38BDF8]/10',
    markerColor: '#38BDF8',
  },
};

export const PLAYBACK_RATES = [0.5, 1.0, 1.25, 1.5, 2.0] as const;
