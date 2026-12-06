/**
 * Lazy WebAssembly M4A/AAC -> WAV decoder fallback.
 *
 * Edge, Chrome, Safari, and Firefox decode AAC (`mp4a.40.2`) natively in
 * hardware, so they never load this module (0 bytes in the main bundle).
 * Unbranded Linux Chromium builds omit proprietary AAC codecs; this fallback
 * decodes JioSaavn M4A streams in WebAssembly so direct ad-free playback works
 * on every browser without falling back to blocked YouTube embeds.
 */
export async function transcodeAacToWavUrl(sourceUrl: string): Promise<string> {
  const [{ default: decodeAac }, res] = await Promise.all([
    import('@audio/decode-aac'),
    fetch(sourceUrl),
  ]);
  if (!res.ok) throw new Error(`Audio HTTP ${res.status}`);
  const encoded = new Uint8Array(await res.arrayBuffer());
  const { channelData, sampleRate } = await decodeAac(encoded);
  if (!channelData?.length || !channelData[0]?.length) {
    throw new Error('Empty decoded audio');
  }

  const channels = Math.min(2, channelData.length);
  const frames = channelData[0].length;
  const bytesPerSample = 2;
  const blockAlign = channels * bytesPerSample;
  const dataBytes = frames * blockAlign;
  const buffer = new ArrayBuffer(44 + dataBytes);
  const view = new DataView(buffer);

  const writeAscii = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i++) view.setUint8(offset + i, text.charCodeAt(i));
  };

  writeAscii(0, 'RIFF');
  view.setUint32(4, 36 + dataBytes, true);
  writeAscii(8, 'WAVE');
  writeAscii(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, channels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * blockAlign, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, 16, true);
  writeAscii(36, 'data');
  view.setUint32(40, dataBytes, true);

  const ch0 = channelData[0];
  const ch1 = channels > 1 ? channelData[1] : ch0;
  const pcm = new Int16Array(buffer, 44, frames * channels);
  if (channels === 2) {
    for (let i = 0, o = 0; i < frames; i++) {
      const s0 = ch0[i];
      const s1 = ch1[i];
      pcm[o++] = s0 >= 1 ? 32767 : s0 <= -1 ? -32768 : (s0 * 32767) | 0;
      pcm[o++] = s1 >= 1 ? 32767 : s1 <= -1 ? -32768 : (s1 * 32767) | 0;
    }
  } else {
    for (let i = 0; i < frames; i++) {
      const s0 = ch0[i];
      pcm[i] = s0 >= 1 ? 32767 : s0 <= -1 ? -32768 : (s0 * 32767) | 0;
    }
  }

  return URL.createObjectURL(new Blob([buffer], { type: 'audio/wav' }));
}
