import type { Track } from './types';
import { uid } from './format';
import { putFile } from './storage';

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
  const track: Track = {
    id,
    title: tags.title || fallbackTitle,
    artist: tags.artist || 'Local file',
    album: tags.album || undefined,
    duration,
    thumbnail: pictureToDataUrl(tags.picture),
    source: 'local',
    url: `idb:${id}`,
    mime: file.type || 'audio/mpeg',
    addedAt: Date.now(),
    offline: true,
  };
  return { track, blob };
}

export async function importLocalFiles(files: FileList | File[]): Promise<Track[]> {
  const out: Track[] = [];
  for (const file of Array.from(files)) {
    if (!/^audio\//.test(file.type) && !/\.(mp3|m4a|aac|ogg|oga|opus|wav|flac|webm)$/i.test(file.name)) continue;
    try { out.push((await parseLocalFile(file)).track); } catch { /* skip */ }
  }
  return out;
}
