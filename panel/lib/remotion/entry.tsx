import React from 'react';
import { Composition } from 'remotion';
import { VideoProject } from './VideoProject';

export const RemotionRoot: React.FC = () => {
  return (
    <>
      <Composition
        id="SmartVideo"
        component={VideoProject}
        durationInFrames={900}
        fps={30}
        width={1080}
        height={1920}
        defaultProps={{
          scenes: [],
          totalDuration: 30,
          fps: 30,
          width: 1080,
          height: 1920,
        }}
      />
    </>
  );
};
