declare module '@remotion-studio/types' {
  export interface StageMotionTarget {
    at_cue: number;
    x?: number;
    y?: number;
    w?: number;
    h?: number;
    scale?: number;
    opacity?: number;
  }

  export interface StageItem {
    id?: string;
    type: string;
    x: number;
    y: number;
    w: number;
    h?: number;
    z?: number;
    anchor?: 'top_left' | 'center';
    frameless?: boolean;
    allow_avatar_overlap?: boolean;
    enter_cue?: number;
    exit_cue?: number;
    move_to?: StageMotionTarget | StageMotionTarget[];
    props?: Record<string, unknown>;
    [key: string]: unknown;
  }

  export interface ComposedBeatPayload {
    canvas?: string;
    grid?: string;
    surface?: 'cards' | 'frameless';
    stage_items?: StageItem[];
    slots?: Record<string, Array<Record<string, unknown>>>;
    character_mode?: 'normal' | 'mini' | 'hidden';
    hide_title?: boolean;
    [key: string]: unknown;
  }

  export interface ManifestBeat {
    beatId: string;
    sectionIndex: number;
    sectionId: string;
    sectionTitle: string;
    title: string;
    layout: string;
    startFrame: number;
    endFrame: number;
    payload?: {
      composed?: ComposedBeatPayload;
      [key: string]: unknown;
    };
    [key: string]: unknown;
  }

  export interface EpisodeManifest {
    episodeId: string;
    channel: string;
    mode?: string;
    layoutMode?: string;
    fps: number;
    introFrames: number;
    introPhase1Frames?: number;
    totalFrames: number;
    totalSections: number;
    title: string;
    qaDebug?: boolean;
    beats: ManifestBeat[];
    lines: Array<{
      globalIndex: number;
      sectionIndex: number;
      beatId: string;
      cueIndex?: number;
      focusIndex: number;
      text: string;
      startFrame: number;
      durationInFrames: number;
      [key: string]: unknown;
    }>;
    [key: string]: unknown;
  }
}

declare module '@remotion-studio/ExplainerVideo' {
  import type React from 'react';
  import type { EpisodeManifest } from '@remotion-studio/types';
  export const ExplainerVideo: React.FC<{ manifest: EpisodeManifest }>;
}

declare module '@remotion-studio/Ch5ShortsVideo' {
  import type React from 'react';
  import type { EpisodeManifest } from '@remotion-studio/types';
  export const Ch5ShortsVideo: React.FC<{ manifest: EpisodeManifest }>;
}

declare const __REMOTION_STUDIO_AVAILABLE__: boolean;
