import type { Track } from './types';
import { uid } from './format';
import { putFile, idbHealthy } from './storage';
import { storeArtwork } from './artwork';
import { toast } from '../state/toast';

// @ts-ignore - browser UMD build (package "browser" field points to a missing file)
import 'jsmediatags/dist/jsmediatags.min.js';
const jsmediatags: any = (window as any).jsmediatags;

export interface LocalParseResult { track: Track; blob: Blob; }

function pictureToDataUrl(pic: any): string | undefined {
  if (!pic?.data) return undefined;
  const bytes = new Uint8Array(pic.data);
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) binary += String.fromCharCode.apply(null, Array.from(bytes.subarray(i, i + chunk)));
  return `data:${pic.format || 'image/jpeg'};base64,${btoa(binary)}`;
}

export async function parseLocalFile(file: File): Promise<LocalParseResult> {
  const id = `local:${uid()}`;
  const blob = file.slice(0, file.size, file.type || 'audio/mpeg');
  await putFile(id, blob);

  const tags = await new Promise<any>((resolve) => {
    try {
      jsmediatags.read(file, { onSuccess: (r: any) => resolve(r?.tags || {}), onError: () => resolve({}) });
    } catch { resolve({}); }
  });

  const duration = await new Promise<number>((resolve) => {
    const audio = document.createElement('audio');
    const url = URL.createObjectURL(blob);
    const done = (d: number) => { URL.revokeObjectURL(url); resolve(isFinite(d) ? d : 0); };
    audio.addEventListener('loadedmetadata', () => done(audio.duration));
    audio.addEventListener('error', () => done(0));
    audio.src = url;
    setTimeout(() => done(audio.duration || 0), 4000);
  });

  const fallbackTitle = file.name.replace(/\.[^.]+$/, '');
  const inlineArt = pictureToDataUrl(tags.picture);
  const track: Track = {
    id,
    title: tags.title || fallbackTitle,
    artist: tags.artist || 'Local file',
    album: tags.album || undefined,
    duration,
    // Oversized covers go to IndexedDB instead of riding inside every
    // library JSON save (audit V-06); small ones stay inline.
    thumbnail: inlineArt ? await storeArtwork(id, inlineArt) : undefined,
    source: 'local',
    url: `idb:${id}`,
    mime: file.type || 'audio/mpeg',
    addedAt: Date.now(),
    offline: true,
  };
  return { track, blob };
}

export async function importLocalFiles(files: FileList | File[]): Promise<Track[]> {
  // Warn BEFORE the import (audit V-05): once the files are in the list the
  // user believes they are stored; memory-only storage must be visible at the
  // moment the decision is made, not discovered after the tab closes.
  if (!idbHealthy()) {
    toast(
      'This browser is blocking durable storage — imported files will live in memory only and disappear when this tab closes. Export a backup of your library settings.',
      'error',
    );
  }
  const out: Track[] = [];
  for (const file of Array.from(files)) {
    if (!/^audio\//.test(file.type) && !/\.(mp3|m4a|aac|ogg|oga|opus|wav|flac|webm)$/i.test(file.name)) continue;
    try { out.push((await parseLocalFile(file)).track); } catch { /* skip */ }
  }
  return out;
}
