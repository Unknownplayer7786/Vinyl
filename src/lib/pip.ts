import { player } from '../player/controller';
import { library } from '../state/library';
import { fetchLyrics, activeLineIndex } from './lyrics';
import { formatTime } from './format';
import { toast } from '../state/toast';

let docPipWin: Window | null = null;
let unsubPip: (() => void) | null = null;
let fallbackVideo: HTMLVideoElement | null = null;
let fallbackTimer: any = null;

export function isMiniPlayerOpen(): boolean {
  return Boolean((docPipWin && !docPipWin.closed) || (typeof document !== 'undefined' && document.pictureInPictureElement));
}

export function closeMiniPlayer() {
  unsubPip?.();
  unsubPip = null;
  clearInterval(fallbackTimer);
  fallbackTimer = null;
  if (docPipWin && !docPipWin.closed) {
    try { docPipWin.close(); } catch { /* ignore */ }
  }
  docPipWin = null;
  if (typeof document !== 'undefined' && document.pictureInPictureElement) {
    document.exitPictureInPicture().catch(() => {});
  }
  if (fallbackVideo) {
    try { fallbackVideo.pause(); fallbackVideo.srcObject = null; fallbackVideo.remove(); } catch { /* ignore */ }
    fallbackVideo = null;
  }
}

export async function toggleMiniPlayer(): Promise<void> {
  if (isMiniPlayerOpen()) {
    closeMiniPlayer();
    return;
  }

  const docPip = (window as any).documentPictureInPicture;
  if (docPip && typeof docPip.requestWindow === 'function') {
    try {
      const pipWin: Window = await docPip.requestWindow({ width: 336, height: 390 });
      docPipWin = pipWin;
      const doc = pipWin.document;
      const rootCs = getComputedStyle(document.documentElement);
      const accent = rootCs.getPropertyValue('--accent').trim() || '#ff7a59';
      const bg = rootCs.getPropertyValue('--bg').trim() || '#0b0a0f';
      const surface = rootCs.getPropertyValue('--surface').trim() || '#1a1723';
      const text = rootCs.getPropertyValue('--text').trim() || '#f5f2fb';
      const muted = rootCs.getPropertyValue('--muted').trim() || '#a89fbd';

      doc.head.innerHTML = `
        <title>Vinyl Mini</title>
        <style>
          * { box-sizing: border-box; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Inter, sans-serif; }
          body {
            margin: 0; height: 100vh; overflow: hidden;
            background: radial-gradient(120% 90% at 50% 0%, color-mix(in srgb, ${accent} 32%, transparent), transparent 65%), ${bg};
            color: ${text}; display: flex; flex-direction: column; align-items: center; justify-content: space-between;
            padding: 16px 18px 18px; user-select: none;
          }
          .disc {
            width: 156px; height: 156px; border-radius: 50%; position: relative;
            background: radial-gradient(circle, #2b2638 0%, #14111c 58%, #07060a 100%);
            display: flex; align-items: center; justify-content: center;
            box-shadow: 0 18px 40px -14px rgba(0,0,0,0.85), 0 0 0 1px rgba(255,255,255,0.08);
          }
          .disc.spin { animation: r 7.5s linear infinite; }
          @keyframes r { to { transform: rotate(360deg); } }
          .disc img { width: 46%; height: 46%; border-radius: 50%; object-fit: cover; background: ${surface}; }
          .spindle { position: absolute; width: 10px; height: 10px; border-radius: 50%; background: #e8e4f2; box-shadow: inset 0 1px 2px rgba(0,0,0,.6); }
          .meta { text-align: center; width: 100%; }
          .title { font-weight: 800; font-size: 15.5px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
          .artist { font-size: 12.5px; color: ${muted}; margin-top: 2px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
          .lyric { font-size: 12.5px; font-weight: 600; color: ${accent}; min-height: 18px; text-align: center; width: 100%; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
          .bar-wrap { width: 100%; display: flex; align-items: center; gap: 8px; font-size: 11px; color: ${muted}; font-variant-numeric: tabular-nums; }
          input[type=range] { flex: 1; accent-color: ${accent}; height: 4px; cursor: pointer; }
          .btns { display: flex; align-items: center; gap: 12px; }
          button { background: rgba(255,255,255,0.07); color: ${text}; border: 1px solid rgba(255,255,255,0.1); width: 38px; height: 38px; border-radius: 12px; cursor: pointer; font-size: 15px; display: inline-flex; align-items: center; justify-content: center; }
          button:hover { border-color: ${accent}; }
          button.play { width: 50px; height: 50px; border-radius: 999px; background: ${accent}; color: #14101a; font-weight: 800; border: none; font-size: 17px; }
          button.liked { color: ${accent}; border-color: ${accent}; }
        </style>
      `;

      doc.body.innerHTML = `
        <div class="disc" id="disc"><img id="art" alt="" /><div class="spindle"></div></div>
        <div class="meta"><div class="title" id="title">Nothing playing</div><div class="artist" id="artist">—</div></div>
        <div class="lyric" id="lyric"></div>
        <div class="bar-wrap"><span id="tcur">0:00</span><input id="seek" type="range" min="0" max="100" step="0.2" value="0" /><span id="tdur">0:00</span></div>
        <div class="btns">
          <button id="like" title="Like">♥</button>
          <button id="prev" title="Previous">⏮</button>
          <button id="play" class="play" title="Play / Pause">▶</button>
          <button id="next" title="Next">⏭</button>
        </div>
      `;

      const artEl = doc.getElementById('art') as HTMLImageElement;
      const discEl = doc.getElementById('disc')!;
      const titleEl = doc.getElementById('title')!;
      const artistEl = doc.getElementById('artist')!;
      const lyricEl = doc.getElementById('lyric')!;
      const seekEl = doc.getElementById('seek') as HTMLInputElement;
      const tCurEl = doc.getElementById('tcur')!;
      const tDurEl = doc.getElementById('tdur')!;
      const playBtn = doc.getElementById('play')!;
      const likeBtn = doc.getElementById('like')!;

      doc.getElementById('prev')!.onclick = () => player.prev();
      doc.getElementById('next')!.onclick = () => player.next();
      playBtn.onclick = () => player.toggle();
      likeBtn.onclick = () => {
        const cur = player.getSnapshot().current;
        if (cur) library.toggleLike(cur.id, cur);
      };
      seekEl.oninput = () => player.seek(Number(seekEl.value));

      let cachedTrackId = '';
      let cachedSynced: { time: number; text: string }[] = [];

      const render = () => {
        if (pipWin.closed) return;
        const snap = player.getSnapshot();
        const libSnap = library.getSnapshot();
        const tr = snap.current;
        const dur = snap.duration || tr?.duration || 0;
        titleEl.textContent = tr?.title || 'Nothing playing';
        artistEl.textContent = tr?.artist || 'Pick a song to start';
        const nextSrc = tr?.thumbnail || `${window.location.origin}${window.location.pathname.replace(/\/[^/]*$/, '/')}vinyl.svg`;
        if (artEl.dataset.src !== nextSrc) {
          artEl.dataset.src = nextSrc;
          artEl.src = nextSrc;
        }
        discEl.className = snap.playing && !snap.loading ? 'disc spin' : 'disc';
        playBtn.textContent = snap.playing ? '⏸' : '▶';
        const isLiked = tr ? libSnap.liked.includes(tr.id) : false;
        likeBtn.className = isLiked ? 'liked' : '';
        seekEl.max = String(dur || 100);
        seekEl.value = String(snap.time || 0);
        tCurEl.textContent = formatTime(snap.time || 0);
        tDurEl.textContent = formatTime(dur);

        if (tr && tr.id !== cachedTrackId) {
          cachedTrackId = tr.id;
          cachedSynced = [];
          lyricEl.textContent = '';
          fetchLyrics(tr, { lrclib: libSnap.settings.lrclibEnabled }).then((l) => {
            if (cachedTrackId === tr.id && l?.synced?.length) {
              cachedSynced = l.synced;
            }
          }).catch(() => {});
        }
        if (cachedSynced.length) {
          const idx = activeLineIndex(cachedSynced as any, snap.time);
          lyricEl.textContent = idx >= 0 ? (cachedSynced[idx]?.text || '♪') : '';
        }
      };

      render();
      const u1 = player.subscribe(render);
      const u2 = library.subscribe(render);
      unsubPip = () => { u1(); u2(); };
      pipWin.addEventListener('pagehide', () => closeMiniPlayer(), { once: true });
      return;
    } catch {
      /* fall through to video PiP */
    }
  }

  // Fallback for Safari / browsers with standard Video Picture-in-Picture
  try {
    const canvas = document.createElement('canvas');
    canvas.width = 480;
    canvas.height = 480;
    const ctx = canvas.getContext('2d');
    if (!ctx || typeof (canvas as any).captureStream !== 'function' || !document.pictureInPictureEnabled) {
      toast('Picture-in-Picture is not supported in this browser', 'info');
      return;
    }

    let angle = 0;
    const drawFrame = () => {
      const snap = player.getSnapshot();
      const tr = snap.current;
      if (snap.playing) angle = (angle + 4) % 360;
      ctx.fillStyle = '#0d0b14';
      ctx.fillRect(0, 0, 480, 480);

      // Vinyl platter
      ctx.save();
      ctx.translate(240, 195);
      ctx.rotate((angle * Math.PI) / 180);
      ctx.beginPath();
      ctx.arc(0, 0, 125, 0, Math.PI * 2);
      ctx.fillStyle = '#1b1726';
      ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,0.12)';
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(0, 0, 46, 0, Math.PI * 2);
      ctx.fillStyle = '#ff7a59';
      ctx.fill();
      ctx.beginPath();
      ctx.arc(0, 0, 7, 0, Math.PI * 2);
      ctx.fillStyle = '#0d0b14';
      ctx.fill();
      ctx.restore();

      ctx.fillStyle = '#f5f2fb';
      ctx.font = 'bold 24px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText((tr?.title || 'Vinyl').slice(0, 32), 240, 382);
      ctx.fillStyle = '#a89fbd';
      ctx.font = '18px sans-serif';
      ctx.fillText((tr?.artist || 'Ready').slice(0, 38), 240, 414);

      const dur = snap.duration || tr?.duration || 0;
      const p = dur > 0 ? Math.min(1, snap.time / dur) : 0;
      ctx.fillStyle = '#2b2538';
      ctx.fillRect(60, 442, 360, 6);
      ctx.fillStyle = '#ff7a59';
      ctx.fillRect(60, 442, 360 * p, 6);
    };

    drawFrame();
    const stream = (canvas as any).captureStream(10);
    const vid = document.createElement('video');
    vid.muted = true;
    vid.playsInline = true;
    vid.srcObject = stream;
    vid.style.cssText = 'position:fixed;width:1px;height:1px;opacity:0;pointer-events:none;left:-9999px;';
    document.body.appendChild(vid);
    fallbackVideo = vid;
    await vid.play();
    await vid.requestPictureInPicture();
    fallbackTimer = setInterval(drawFrame, 120);
    vid.addEventListener('leavepictureinpicture', () => closeMiniPlayer(), { once: true });
  } catch {
    closeMiniPlayer();
    toast('Start playing a song first to pop out Mini-Player', 'info');
  }
}
