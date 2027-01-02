import React, { memo, useEffect, useRef, useState } from 'react';
import type { Track } from '../lib/types';
import { ytThumb } from '../lib/api';
import { useArtworkSrc } from '../lib/artwork';

/**
 * Track artwork with a dependable source chain and hung-CDN watchdog.
 *
 * YouTube's `hqdefault.jpg` is a 4:3 frame with black letterbox bars, which
 * looks broken inside a square tile. `mqdefault`/`maxresdefault` are true
 * 16:9 with no bars, so they are preferred; if a size is missing we fall back
 * to `hqdefault` and crop the bars away in CSS, then to the Vinyl mark.
 * If an external host hangs without responding in 4.5s, we advance cleanly
 * to the next stage so no dead mirror or offline NAS IP leaves a blank tile.
 */
function Artwork({ track, className = '', large = false, style, alt = '' }: {
  track?: Track | null;
  className?: string;
  large?: boolean;
  style?: React.CSSProperties;
  alt?: string;
}) {
  const vid = track?.source === 'youtube' ? track.videoId : undefined;
  const [stage, setStage] = useState(0);
  const [loaded, setLoaded] = useState(false);
  const imgRef = useRef<HTMLImageElement>(null);
  // `target` is the stage-chain URL we WANT; `shown` is what is painted.
  // On a track swap the old artwork stays up until the new one has fully
  // decoded (preload-then-commit), so rapid skips never flash a blank tile.
  // null = first paint of this component: render `target` directly (LCP).
  const [shown, setShown] = useState<string | null>(null);
  const preloadGen = useRef(0);
  // Resolves `idb:art:` references out of IndexedDB (audit V-06); http and
  // data URLs come back unchanged on the first render.
  const resolvedThumb = useArtworkSrc(track?.thumbnail);

  useEffect(() => {
    setStage(0);
    setLoaded(false);
  }, [track?.id, track?.thumbnail]);

  let src: string;
  if (vid) {
    src = stage === 0 ? ytThumb(vid, large ? 'maxres' : 'mq') : stage === 1 ? ytThumb(vid, 'hq') : './vinyl.svg';
  } else {
    src = stage === 0 ? (resolvedThumb || './vinyl.svg') : './vinyl.svg';
  }
  const cropped = !!vid && stage === 1;
  const displayed = shown ?? src;

  // Preload the next stage/track image off-DOM; only swap when it can paint
  // in one frame. Failure or a 4.5s hang advances the stage chain instead of
  // leaving the user on a dead URL.
  useEffect(() => {
    if (src === displayed) return;
    const gen = ++preloadGen.current;
    let settled = false;
    const commit = () => {
      if (settled || gen !== preloadGen.current) return;
      settled = true;
      setLoaded(true);
      setShown(src);
    };
    const fail = () => {
      if (settled || gen !== preloadGen.current) return;
      settled = true;
      if (src === './vinyl.svg') commit();
      else setStage((s) => Math.min(s + 1, 2));
    };
    const img = new Image();
    img.onload = commit;
    img.onerror = fail;
    img.src = src;
    const watchdog = window.setTimeout(() => {
      if (settled || gen !== preloadGen.current) return;
      settled = true;
      setStage((s) => Math.min(s + 1, 2));
    }, 4500);
    return () => {
      settled = true;
      window.clearTimeout(watchdog);
      img.onload = null;
      img.onerror = null;
    };
  }, [src, displayed]);

  // First-paint (or a committed image that somehow never finished): the
  // original displayed-image hang watchdog, keyed on what is painted.
  useEffect(() => {
    if (displayed === './vinyl.svg' || loaded) return;
    if (imgRef.current?.complete && imgRef.current.naturalWidth > 0) {
      setLoaded(true);
      return;
    }
    const timer = window.setTimeout(() => {
      if (!imgRef.current?.complete) {
        setStage((s) => Math.min(s + 1, 2));
      }
    }, 4500);
    return () => window.clearTimeout(timer);
  }, [displayed, loaded]);

  return (
    <img
      ref={imgRef}
      className={`${className}${cropped ? ' art-crop' : ''}`}
      src={displayed}
      alt={alt}
      style={style}
      /* Above-the-fold art (the hero, the bar, the player) must not be deferred:
         `lazy` there delays the one image the user is looking at. Below-the-fold
         shelves keep `lazy` so a 300-tile page never decodes what is off-screen.
         `fetchpriority` mirrors the same split for the network. */
      loading={large ? 'eager' : 'lazy'}
      fetchPriority={large ? 'high' : 'auto'}
      decoding="async"
      onLoad={() => setLoaded(true)}
      onError={() => { setLoaded(false); setStage((s) => Math.min(s + 1, 2)); }}
    />
  );
}

export default memo(Artwork);
