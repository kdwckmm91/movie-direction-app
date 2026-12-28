import React from 'react';
import type { EpisodeManifest } from '@remotion-studio/types';

export const ExplainerVideo: React.FC<{ manifest: EpisodeManifest }> = ({ manifest }) => {
  return (
    <div
      style={{
        width: '100%',
        height: '100%',
        backgroundColor: '#0B0D11',
        color: '#E2E8F0',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        padding: 48,
        textAlign: 'center',
        fontFamily: 'system-ui, -apple-system, sans-serif',
      }}
    >
      <div style={{ fontSize: 36, fontWeight: 700, marginBottom: 16 }}>
        Remotion Studio 未接続（スタンドアロンモード）
      </div>
      <div style={{ fontSize: 22, color: '#94A3B8', maxWidth: 960, lineHeight: 1.6 }}>
        {manifest?.title ? `${manifest.title} — ` : ''}
        Live プレビューを使用するには、ローカル環境で DIRECTION_REPO_ROOT または隣接する
        ai-driven-moviemake/remotion-studio/src を配置してください。
      </div>
    </div>
  );
};
