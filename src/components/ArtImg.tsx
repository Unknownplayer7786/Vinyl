import React from 'react';
import { useArtworkSrc } from '../lib/artwork';

/**
 * An <img> that understands every thumbnail form the library can hold:
 * http(s) URLs pass straight through, `idb:` references resolve out of
 * IndexedDB (audit V-06), and anything missing lands on the Vinyl mark.
 * Drop-in for the raw `<img src={x.thumbnail}>` sites that cannot call a
 * hook per element inside a list.
 */
export default function ArtImg({
  src,
  alt = '',
  className,
  style,
  loading,
  fetchPriority,
  decoding = 'async',
  onError,
}: {
  src?: string | null;
  alt?: string;
  className?: string;
  style?: React.CSSProperties;
  loading?: 'lazy' | 'eager';
  fetchPriority?: 'high' | 'low' | 'auto';
  decoding?: 'async' | 'sync' | 'auto';
  onError?: React.ReactEventHandler<HTMLImageElement>;
}) {
  const resolved = useArtworkSrc(src);
  return (
    <img
      src={resolved}
      alt={alt}
      className={className}
      style={style}
      loading={loading}
      fetchPriority={fetchPriority}
      decoding={decoding}
      onError={onError}
    />
  );
}
