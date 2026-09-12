import React from 'react';
import {
  AbsoluteFill,
  Img,
  OffthreadVideo,
  useCurrentFrame,
  useVideoConfig,
  interpolate,
  spring,
} from 'remotion';
import type { SceneData } from '../types';

interface StockSceneProps {
  scene: SceneData;
}

export const StockScene: React.FC<StockSceneProps> = ({ scene }) => {
  const frame = useCurrentFrame();
  const { fps, width, height } = useVideoConfig();
  const totalFrames = scene.duration * fps;

  const isVideo = scene.mediaUrl?.match(/\.(mp4|webm|mov)(\?|$)/i);

  // Ken Burns: slow zoom + pan
  const scale = interpolate(frame, [0, totalFrames], [1.0, 1.15], {
    extrapolateRight: 'clamp',
  });

  const translateX = interpolate(frame, [0, totalFrames], [0, -width * 0.03], {
    extrapolateRight: 'clamp',
  });

  const translateY = interpolate(frame, [0, totalFrames], [0, -height * 0.02], {
    extrapolateRight: 'clamp',
  });

  // Fade in
  const opacity = interpolate(frame, [0, fps * 0.3], [0, 1], {
    extrapolateRight: 'clamp',
  });

  if (!scene.mediaUrl) {
    return (
      <AbsoluteFill style={{ backgroundColor: '#1a1a2e', justifyContent: 'center', alignItems: 'center' }}>
        <div style={{ color: '#888', fontSize: 24 }}>No media</div>
      </AbsoluteFill>
    );
  }

  return (
    <AbsoluteFill style={{ opacity, overflow: 'hidden' }}>
      <div
        style={{
          transform: `scale(${scale}) translate(${translateX}px, ${translateY}px)`,
          width: '100%',
          height: '100%',
        }}
      >
        {isVideo ? (
          <OffthreadVideo
            src={scene.mediaUrl}
            style={{ width: '100%', height: '100%', objectFit: 'cover' }}
          />
        ) : (
          <Img
            src={scene.mediaUrl}
            style={{ width: '100%', height: '100%', objectFit: 'cover' }}
          />
        )}
      </div>
    </AbsoluteFill>
  );
};
