import type { DirectionSheet, EpisodeSummary, RenderMeta } from '../types/direction';
import type { EpisodeManifest } from '@remotion-studio/types';

const LOCAL_DRAFT_PREFIX = 'cutcue_local_draft__';
const HIDDEN_SERVER_EPISODES_KEY = 'cutcue_hidden_server_episodes_v1';

export async function fetchServerEpisodes(): Promise<{
  repo_root: string;
  episodes: EpisodeSummary[];
}> {
  const res = await fetch('/api/episodes', { cache: 'no-store' });
  if (!res.ok) {
    throw new Error(`エピソード一覧の取得に失敗しました (${res.status})`);
  }
  return res.json();
}

export async function fetchServerSheet(channel: string, episodeId: string): Promise<DirectionSheet> {
  const res = await fetch(
    `/api/episodes/${encodeURIComponent(channel)}/${encodeURIComponent(episodeId)}/sheet`,
    { cache: 'no-store' }
  );
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body.error || `シートの読み込みに失敗しました (${res.status})`);
  }
  return res.json();
}

export async function saveServerSheet(
  channel: string,
  episodeId: string,
  sheet: DirectionSheet
): Promise<{ ok: boolean; updated_at: string }> {
  const res = await fetch(
    `/api/episodes/${encodeURIComponent(channel)}/${encodeURIComponent(episodeId)}/sheet`,
    {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(sheet),
    }
  );
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body.error || `シートの保存に失敗しました (${res.status})`);
  }
  return res.json();
}

export async function exportServerCsv(
  channel: string,
  episodeId: string,
  sheet: DirectionSheet,
  includeExtraColumns: boolean
): Promise<{ ok: boolean; filename: string; saved_path: string; csv_content: string }> {
  const res = await fetch(
    `/api/episodes/${encodeURIComponent(channel)}/${encodeURIComponent(episodeId)}/export-csv`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sheet, includeExtraColumns }),
    }
  );
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body.error || `CSV書き出しに失敗しました (${res.status})`);
  }
  return res.json();
}

export async function fetchServerSubtitles(
  channel: string,
  episodeId: string
): Promise<{ available: boolean; content: string }> {
  const res = await fetch(
    `/api/episodes/${encodeURIComponent(channel)}/${encodeURIComponent(episodeId)}/subtitles`,
    { cache: 'no-store' }
  );
  if (!res.ok) {
    return { available: false, content: '' };
  }
  return res.json();
}

export async function fetchServerRenderMeta(
  channel: string,
  episodeId: string
): Promise<{ available: boolean; render_meta: RenderMeta | null }> {
  const res = await fetch(
    `/api/episodes/${encodeURIComponent(channel)}/${encodeURIComponent(episodeId)}/render-meta`,
    { cache: 'no-store' }
  );
  if (!res.ok) {
    return { available: false, render_meta: null };
  }
  return res.json();
}

export interface ServerRemotionPropsResponse {
  available: boolean;
  source_file: string | null;
  composition: 'ExplainerVideo' | 'Ch5Shorts' | string | null;
  manifest: EpisodeManifest | null;
}

export async function fetchServerRemotionProps(
  channel: string,
  episodeId: string
): Promise<ServerRemotionPropsResponse> {
  const res = await fetch(
    `/api/episodes/${encodeURIComponent(channel)}/${encodeURIComponent(episodeId)}/remotion-props`,
    { cache: 'no-store' }
  );
  if (!res.ok) {
    return { available: false, source_file: null, composition: null, manifest: null };
  }
  return res.json();
}

export interface PatchScriptBeatResponse {
  ok: boolean;
  beat_id: string;
  backup_created: boolean;
  synced_outputs: string[];
  validation_warnings: string[];
  validation_errors: string[];
}

export async function patchServerScriptBeat(
  channel: string,
  episodeId: string,
  beatId: string,
  composed: Record<string, unknown>,
  options?: { layout?: string; runValidate?: boolean }
): Promise<PatchScriptBeatResponse> {
  const res = await fetch(
    `/api/episodes/${encodeURIComponent(channel)}/${encodeURIComponent(episodeId)}/script/beat/${encodeURIComponent(beatId)}`,
    {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        composed,
        ...(options?.layout ? { layout: options.layout } : {}),
        ...(options?.runValidate !== undefined ? { runValidate: options.runValidate } : {}),
      }),
    }
  );
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body.error || `script.json の保存に失敗しました (${res.status})`);
  }
  return res.json();
}

export interface RemotionSourceResolveResponse {
  found: boolean;
  blockType: string;
  absPath: string;
  relativePath: string;
  line: number;
  cacheScope: 'leaf' | 'common';
  cacheNote: string;
  vscodeUrl: string;
}

export async function resolveRemotionSource(
  blockType: string
): Promise<RemotionSourceResolveResponse> {
  const res = await fetch(
    `/api/remotion-source/resolve?blockType=${encodeURIComponent(blockType)}`,
    { cache: 'no-store' }
  );
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body.error || `ソース位置の解決に失敗しました (${res.status})`);
  }
  return res.json();
}

export interface LayoutAuditIssue {
  code?: string;
  rule?: string;
  severity: 'ERROR' | 'WARN';
  beat_id?: string;
  frame?: number;
  message: string;
  block_type?: string;
}

export interface LayoutAuditReport {
  error_count?: number;
  warn_count?: number;
  summary?: {
    beats_checked?: number;
    frames_checked?: number;
    error_count: number;
    warn_count: number;
    failed_beats?: string[];
  };
  elapsed_sec?: number;
  issues: LayoutAuditIssue[];
}

export async function runBeatLayoutAudit(
  channel: string,
  episodeId: string,
  beatId: string
): Promise<{ ok: boolean; beat_id: string; report: LayoutAuditReport }> {
  const res = await fetch(
    `/api/episodes/${encodeURIComponent(channel)}/${encodeURIComponent(episodeId)}/audit-layout`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ beatId }),
    }
  );
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body.error || `DOM 監査の実行に失敗しました (${res.status})`);
  }
  return res.json();
}

export function getServerVideoUrl(
  channel: string,
  episodeId: string,
  videoVersion?: string
): string {
  const base = `/api/episodes/${encodeURIComponent(channel)}/${encodeURIComponent(episodeId)}/video`;
  if (videoVersion && videoVersion.trim()) {
    return `${base}?v=${encodeURIComponent(videoVersion.trim())}`;
  }
  return base;
}

export function getServerThumbnailUrl(
  channel: string,
  episodeId: string,
  videoVersion?: string
): string {
  const base = `/api/episodes/${encodeURIComponent(channel)}/${encodeURIComponent(episodeId)}/thumbnail`;
  if (videoVersion && videoVersion.trim()) {
    return `${base}?v=${encodeURIComponent(videoVersion.trim())}`;
  }
  return base;
}

export function saveLocalSheetDraft(episodeKey: string, sheet: DirectionSheet): void {
  try {
    localStorage.setItem(LOCAL_DRAFT_PREFIX + episodeKey, JSON.stringify(sheet));
  } catch {
    // Ignore quota errors if large frame captures exceed localStorage
  }
}

export function loadLocalSheetDraft(episodeKey: string): DirectionSheet | null {
  try {
    const raw = localStorage.getItem(LOCAL_DRAFT_PREFIX + episodeKey);
    if (!raw) return null;
    return JSON.parse(raw) as DirectionSheet;
  } catch {
    return null;
  }
}

export function removeLocalSheetDraft(episodeKey: string): void {
  try {
    localStorage.removeItem(LOCAL_DRAFT_PREFIX + episodeKey);
  } catch {
    // Ignore storage removal errors
  }
}

export function loadHiddenServerEpisodeKeys(): string[] {
  try {
    const raw = localStorage.getItem(HIDDEN_SERVER_EPISODES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item): item is string => typeof item === 'string' && item.trim().length > 0);
  } catch {
    return [];
  }
}

export function saveHiddenServerEpisodeKeys(keys: string[]): void {
  try {
    const unique = Array.from(new Set(keys.filter((k) => typeof k === 'string' && k.trim().length > 0)));
    localStorage.setItem(HIDDEN_SERVER_EPISODES_KEY, JSON.stringify(unique));
  } catch {
    // Ignore storage write errors
  }
}

export function addHiddenServerEpisodeKey(episodeKey: string): string[] {
  const current = loadHiddenServerEpisodeKeys();
  const next = Array.from(new Set([...current, episodeKey]));
  saveHiddenServerEpisodeKeys(next);
  return next;
}

export function removeHiddenServerEpisodeKey(episodeKey: string): string[] {
  const current = loadHiddenServerEpisodeKeys();
  const next = current.filter((k) => k !== episodeKey);
  saveHiddenServerEpisodeKeys(next);
  return next;
}

export function clearHiddenServerEpisodeKeys(): void {
  try {
    localStorage.removeItem(HIDDEN_SERVER_EPISODES_KEY);
  } catch {
    // Ignore storage removal errors
  }
}
