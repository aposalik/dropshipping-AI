import React, { useMemo } from 'react';
import {
  AbsoluteFill,
  Audio,
  Sequence,
  useVideoConfig,
  interpolate,
} from 'remotion';
import type { VideoProjectData } from './types';
import type { WordTiming } from '@/lib/providers/tts-provider';
import { StockScene } from './components/StockScene';
import { AvatarScene } from './components/AvatarScene';
import { GraphicScene } from './components/GraphicScene';
import { Captions } from './components/Captions';
import { SceneTransition } from './components/Transitions';

const DUCK_LOW = 0.08;
const DUCK_HIGH = 0.30;
const DUCK_RAMP_MS = 300;

function buildDuckCurve(wordTimings: WordTiming[], fps: number): (frame: number) => number {
  if (!wordTimings.length) return () => DUCK_HIGH;

  const segments: Array<{ startMs: number; endMs: number }> = [];
  let cur = { startMs: wordTimings[0].startMs, endMs: wordTimings[0].endMs };
  for (let i = 1; i < wordTimings.length; i++) {
    const gap = wordTimings[i].startMs - cur.endMs;
    if (gap < 400) {
      cur.endMs = wordTimings[i].endMs;
    } else {
      segments.push(cur);
      cur = { startMs: wordTimings[i].startMs, endMs: wordTimings[i].endMs };
    }
  }
  segments.push(cur);

  return (frame: number) => {
    const ms = (frame / fps) * 1000;
    for (const seg of segments) {
      if (ms >= seg.startMs - DUCK_RAMP_MS && ms <= seg.endMs + DUCK_RAMP_MS) {
        if (ms < seg.startMs) {
          return interpolate(ms, [seg.startMs - DUCK_RAMP_MS, seg.startMs], [DUCK_HIGH, DUCK_LOW], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });
        }
        if (ms > seg.endMs) {
          return interpolate(ms, [seg.endMs, seg.endMs + DUCK_RAMP_MS], [DUCK_LOW, DUCK_HIGH], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });
        }
        return DUCK_LOW;
      }
    }
    return DUCK_HIGH;
  };
}

export const VideoProject: React.FC<VideoProjectData> = (props) => {
  const { fps } = useVideoConfig();
  const {
    scenes,
    audioUrl,
    wordTimings,
    musicUrl,
    musicVolume = 0.15,
    brandColor,
  } = props;

  const duckVolume = useMemo(
    () => (wordTimings?.length ? buildDuckCurve(wordTimings, fps) : undefined),
    [wordTimings, fps]
  );

  let frameOffset = 0;

  return (
    <AbsoluteFill style={{ backgroundColor: '#000' }}>
      {scenes.map((scene, i) => {
        const durationInFrames = Math.round(scene.duration * fps);
        const startFrame = frameOffset;
        frameOffset += durationInFrames;

        return (
          <Sequence
            key={scene.id || i}
            from={startFrame}
            durationInFrames={durationInFrames}
            name={scene.label}
          >
            <SceneTransition type={scene.transition || 'crossDissolve'}>
              {renderScene(scene, brandColor)}
            </SceneTransition>
          </Sequence>
        );
      })}

      {audioUrl && (
        <Audio src={audioUrl} volume={1} />
      )}

      {musicUrl && (
        <Audio
          src={musicUrl}
          volume={duckVolume ?? musicVolume}
        />
      )}

      {wordTimings && wordTimings.length > 0 && (
        <Captions
          wordTimings={wordTimings}
          style="bottom"
          fontSize={32}
        />
      )}
    </AbsoluteFill>
  );
};

function renderScene(scene: VideoProjectData['scenes'][0], brandColor?: string) {
  switch (scene.type) {
    case 'stock':
    case 'image':
      return <StockScene scene={scene} />;
    case 'avatar':
      return <AvatarScene scene={scene} />;
    case 'graphic':
      return <GraphicScene scene={scene} brandColor={brandColor} />;
    case 'video':
      return <StockScene scene={scene} />;
    default:
      return <StockScene scene={scene} />;
  }
}
