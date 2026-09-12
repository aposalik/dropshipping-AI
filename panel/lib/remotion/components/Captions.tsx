import React from 'react';
import {
  AbsoluteFill,
  useCurrentFrame,
  useVideoConfig,
  interpolate,
} from 'remotion';
import type { WordTiming } from '@/lib/providers/tts-provider';

interface CaptionsProps {
  wordTimings: WordTiming[];
  style?: 'bottom' | 'center';
  fontSize?: number;
  color?: string;
  backgroundColor?: string;
  maxWordsPerLine?: number;
}

export const Captions: React.FC<CaptionsProps> = ({
  wordTimings,
  style = 'bottom',
  fontSize = 36,
  color = '#FFFFFF',
  backgroundColor = 'rgba(0,0,0,0.7)',
  maxWordsPerLine = 6,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const currentTimeMs = (frame / fps) * 1000;

  // Find current word group (show a few words at a time)
  const groups = groupWords(wordTimings, maxWordsPerLine);
  const activeGroup = groups.find(
    g => currentTimeMs >= g.startMs && currentTimeMs <= g.endMs
  );

  if (!activeGroup) return null;

  // Highlight the currently-spoken word
  const activeWordIdx = activeGroup.words.findIndex(
    w => currentTimeMs >= w.startMs && currentTimeMs <= w.endMs
  );

  const fadeIn = interpolate(
    currentTimeMs,
    [activeGroup.startMs - 100, activeGroup.startMs],
    [0, 1],
    { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' }
  );

  return (
    <AbsoluteFill
      style={{
        justifyContent: style === 'center' ? 'center' : 'flex-end',
        alignItems: 'center',
        paddingBottom: style === 'bottom' ? 80 : 0,
        opacity: fadeIn,
      }}
    >
      <div
        style={{
          backgroundColor,
          borderRadius: 8,
          padding: '8px 20px',
          maxWidth: '80%',
        }}
      >
        <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'center', gap: 6 }}>
          {activeGroup.words.map((w, i) => (
            <span
              key={i}
              style={{
                color: i === activeWordIdx ? '#FFD700' : color,
                fontSize,
                fontWeight: i === activeWordIdx ? 800 : 600,
                transition: 'color 0.1s, font-weight 0.1s',
              }}
            >
              {w.word}
            </span>
          ))}
        </div>
      </div>
    </AbsoluteFill>
  );
};

interface WordGroup {
  words: WordTiming[];
  startMs: number;
  endMs: number;
}

function groupWords(timings: WordTiming[], maxPerGroup: number): WordGroup[] {
  const groups: WordGroup[] = [];
  for (let i = 0; i < timings.length; i += maxPerGroup) {
    const chunk = timings.slice(i, i + maxPerGroup);
    groups.push({
      words: chunk,
      startMs: chunk[0].startMs,
      endMs: chunk[chunk.length - 1].endMs,
    });
  }
  return groups;
}
