import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import {defineConfig, loadEnv} from 'vite';

export default defineConfig(({mode}) => {
  const env = loadEnv(mode, process.cwd(), '');
  const repoRoot = path.resolve(
    env.DIRECTION_REPO_ROOT || path.resolve(__dirname, '../ai-driven-moviemake')
  );
  const remotionSrc = path.resolve(repoRoot, 'remotion-studio/src');
  const hasRemotionStudio = fs.existsSync(remotionSrc);
  const remotionFallbackSrc = path.resolve(__dirname, 'src/shims/remotion-studio');

  return {
    define: {
      __REMOTION_STUDIO_AVAILABLE__: JSON.stringify(hasRemotionStudio),
    },
    plugins: [
      react(),
      tailwindcss(),
      // Copies src/assets into dist/ so root-relative URLs like
      // "/src/assets/images/..." (e.g. generate_image output) still resolve
      // in production builds. Do not remove.
      {
        name: 'copy-unbundled-src-assets',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const distDir = path.resolve(__dirname, 'dist');
          const srcAssets = path.resolve(__dirname, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, {recursive: true, force: true});
          }
        },
      },
    ],
    resolve: {
      dedupe: ['react', 'react-dom', 'remotion', 'three'],
      alias: {
        '@': hasRemotionStudio ? remotionSrc : path.resolve(__dirname, 'src'),
        '@remotion-studio': hasRemotionStudio ? remotionSrc : remotionFallbackSrc,
        '@app': path.resolve(__dirname, 'src'),
        react: path.resolve(__dirname, 'node_modules/react'),
        'react-dom': path.resolve(__dirname, 'node_modules/react-dom'),
        remotion: path.resolve(__dirname, 'node_modules/remotion'),
        three: path.resolve(__dirname, 'node_modules/three'),
      },
    },
    server: {
      fs: {
        allow: hasRemotionStudio
          ? [path.resolve(__dirname), path.resolve(repoRoot, 'remotion-studio')]
          : [path.resolve(__dirname)],
      },
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
