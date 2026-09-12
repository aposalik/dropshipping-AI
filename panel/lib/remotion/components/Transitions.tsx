import React from 'react';
import {
  AbsoluteFill,
  useCurrentFrame,
  useVideoConfig,
  interpolate,
} from 'remotion';
import type { TransitionType } from '../types';

interface TransitionProps {
  type: TransitionType;
  durationFrames?: number;
  children: React.ReactNode;
}

export const SceneTransition: React.FC<TransitionProps> = ({
  type,
  durationFrames,
  children,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const dur = durationFrames ?? Math.round(fps * 0.4);

  switch (type) {
    case 'crossDissolve': {
      const opacity = interpolate(frame, [0, dur], [0, 1], {
        extrapolateRight: 'clamp',
      });
      return <AbsoluteFill style={{ opacity }}>{children}</AbsoluteFill>;
    }

    case 'fade': {
      const opacity = interpolate(frame, [0, dur], [0, 1], {
        extrapolateRight: 'clamp',
      });
      return (
        <AbsoluteFill>
          <AbsoluteFill style={{ backgroundColor: '#000', opacity: 1 - opacity }} />
          <AbsoluteFill style={{ opacity }}>{children}</AbsoluteFill>
        </AbsoluteFill>
      );
    }

    case 'slideLeft': {
      const x = interpolate(frame, [0, dur], [100, 0], {
        extrapolateRight: 'clamp',
      });
      return (
        <AbsoluteFill style={{ transform: `translateX(${x}%)` }}>
          {children}
        </AbsoluteFill>
      );
    }

    case 'slideRight': {
      const x = interpolate(frame, [0, dur], [-100, 0], {
        extrapolateRight: 'clamp',
      });
      return (
        <AbsoluteFill style={{ transform: `translateX(${x}%)` }}>
          {children}
        </AbsoluteFill>
      );
    }

    case 'cut':
    default:
      return <AbsoluteFill>{children}</AbsoluteFill>;
  }
};
