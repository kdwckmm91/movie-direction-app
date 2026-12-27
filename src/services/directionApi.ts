import type { DirectionSheet, EpisodeSummary, RenderMeta } from '../types/direction';
import type { EpisodeManifest } from '@remotion-studio/types';

const LOCAL_DRAFT_PREFIX = 'cutcue_local_draft__';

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
