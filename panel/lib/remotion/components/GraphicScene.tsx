import React from 'react';
import {
  AbsoluteFill,
  useCurrentFrame,
  useVideoConfig,
  interpolate,
  spring,
} from 'remotion';
import type { SceneData } from '../types';

interface GraphicSceneProps {
  scene: SceneData;
  brandColor?: string;
}

export const GraphicScene: React.FC<GraphicSceneProps> = ({ scene, brandColor = '#4F46E5' }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const data = scene.graphicData;
  const style = data?.style || 'dark';

  const bg = style === 'light' ? '#FFFFFF' : style === 'brand' ? brandColor : '#0F0F1A';
  const fg = style === 'light' ? '#111111' : '#FFFFFF';
  const accent = style === 'brand' ? '#FFFFFF' : brandColor;

  // Staggered entrance animations
  const headlineY = spring({ frame, fps, config: { damping: 15, stiffness: 100 } });
  const sublineOpacity = interpolate(frame, [fps * 0.3, fps * 0.6], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });

  return (
    <AbsoluteFill
      style={{
        backgroundColor: bg,
        justifyContent: 'center',
        alignItems: 'center',
        padding: 60,
      }}
    >
      {data?.headline && (
        <div
          style={{
            color: fg,
            fontSize: 56,
            fontWeight: 800,
            textAlign: 'center',
            lineHeight: 1.2,
            transform: `translateY(${interpolate(headlineY, [0, 1], [40, 0])}px)`,
            opacity: headlineY,
            marginBottom: 24,
          }}
        >
          {data.headline}
        </div>
      )}

      {data?.subline && (
        <div
          style={{
            color: accent,
            fontSize: 28,
            fontWeight: 500,
            textAlign: 'center',
            opacity: sublineOpacity,
            marginBottom: 32,
          }}
        >
          {data.subline}
        </div>
      )}

      {data?.stats && data.stats.length > 0 && (
        <div style={{ display: 'flex', gap: 48, marginTop: 24 }}>
          {data.stats.map((stat, i) => {
            const delay = fps * 0.2 * (i + 1);
            const statScale = spring({ frame: frame - delay, fps, config: { damping: 12 } });
            return (
              <div
                key={i}
                style={{
                  textAlign: 'center',
                  transform: `scale(${interpolate(statScale, [0, 1], [0.5, 1])})`,
                  opacity: statScale,
                }}
              >
                <div style={{ color: accent, fontSize: 64, fontWeight: 900 }}>{stat.value}</div>
                <div style={{ color: fg, fontSize: 20, opacity: 0.8, marginTop: 8 }}>{stat.label}</div>
              </div>
            );
          })}
        </div>
      )}

      {data?.bullets && data.bullets.length > 0 && (
        <div style={{ marginTop: 24, width: '100%', maxWidth: 600 }}>
          {data.bullets.map((bullet, i) => {
            const delay = fps * 0.15 * (i + 1);
            const bulletX = spring({ frame: frame - delay, fps, config: { damping: 15 } });
            return (
              <div
                key={i}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 16,
                  marginBottom: 16,
                  transform: `translateX(${interpolate(bulletX, [0, 1], [-30, 0])}px)`,
                  opacity: bulletX,
                }}
              >
                <div
                  style={{
                    width: 8,
                    height: 8,
                    borderRadius: '50%',
                    backgroundColor: accent,
                    flexShrink: 0,
                  }}
                />
                <div style={{ color: fg, fontSize: 24, fontWeight: 500 }}>{bullet}</div>
              </div>
            );
          })}
        </div>
      )}
    </AbsoluteFill>
  );
};
