import React, { useEffect, useState } from 'react';
import type { Track } from '../lib/types';
import { ytThumb } from '../lib/api';

/**
 * Track artwork with a dependable source chain.
 *
 * YouTube's `hqdefault.jpg` is a 4:3 frame with black letterbox bars, which
 * looks broken inside a square tile. `mqdefault`/`maxresdefault` are true
 * 16:9 with no bars, so they are preferred; if a size is missing we fall back
 * to `hqdefault` and crop the bars away in CSS, then to the Vinyl mark.
 * Instance thumbnail proxies are never used, so artwork keeps working even
 * when a Piped instance goes down.
 */
export default function Artwork({ track, className = '', large = false, style, alt = '' }: {
  track?: Track | null;
  className?: string;
  large?: boolean;
  style?: React.CSSProperties;
  alt?: string;
}) {
  const vid = track?.source === 'youtube' ? track.videoId : undefined;
  const [stage, setStage] = useState(0);
  useEffect(() => { setStage(0); }, [track?.id, track?.thumbnail]);

  let src: string;
  if (vid) {
    src = stage === 0 ? ytThumb(vid, large ? 'maxres' : 'mq') : stage === 1 ? ytThumb(vid, 'hq') : './vinyl.svg';
  } else {
    src = stage === 0 ? (track?.thumbnail || './vinyl.svg') : './vinyl.svg';
  }
  const cropped = !!vid && stage === 1;

  return (
    <img
      className={`${className}${cropped ? ' art-crop' : ''}`}
      src={src}
      alt={alt}
      style={style}
      loading="lazy"
      decoding="async"
      onError={() => setStage((s) => Math.min(s + 1, 2))}
    />
  );
}
