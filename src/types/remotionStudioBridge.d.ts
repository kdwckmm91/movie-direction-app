declare module '@remotion-studio/types' {
  export interface EpisodeManifest {
    episodeId: string;
    channel: string;
    mode?: string;
    fps: number;
    introFrames: number;
    introPhase1Frames?: number;
    totalFrames: number;
    totalSections: number;
    title: string;
    beats: Array<{
      beatId: string;
      sectionIndex: number;
      sectionId: string;
      sectionTitle: string;
      title: string;
      layout: string;
      startFrame: number;
      endFrame: number;
      [key: string]: unknown;
    }>;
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
