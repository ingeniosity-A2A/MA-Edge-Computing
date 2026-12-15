// Synthesized industrial drone so the transport has a real clock offline.
export function createIndustrialAmbientAudioURL(durationSec = 30, sampleRate = 22050) {
  const numSamples = durationSec * sampleRate;
  const numChannels = 1;
  const bytesPerSample = 2;
  const blockAlign = numChannels * bytesPerSample;
  const byteRate = sampleRate * blockAlign;
  const dataSize = numSamples * blockAlign;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);

  const writeString = (offset, str) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  // Standard RIFF/WAV header
  writeString(0, "RIFF");
  view.setUint32(4, 36 + dataSize, true);
  writeString(8, "WAVE");
  writeString(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, 16, true); // 16-bit
  writeString(36, "data");
  view.setUint32(40, dataSize, true);

  // Synthesize deep harmonic turbine hum + slow pulse modulation
  let offset = 44;
  for (let i = 0; i < numSamples; i++) {
    const t = i / sampleRate;
    const slowLfo = 0.5 + 0.5 * Math.sin(2 * Math.PI * 0.15 * t);
    const pulse = 0.75 + 0.25 * Math.sin(2 * Math.PI * 1.5 * t);

    const subBass = Math.sin(2 * Math.PI * 55 * t) * 0.34;
    const fifth = Math.sin(2 * Math.PI * 82.41 * t) * 0.22;
    const harmonic = Math.sin(2 * Math.PI * 110 * t + slowLfo * 1.4) * 0.14;
    const shimmer = Math.sin(2 * Math.PI * 220 * t) * (0.04 * slowLfo);

    // Seamless fade-in / fade-out at loop boundaries
    const edgeFade = Math.min(1, t / 0.25, (durationSec - t) / 0.25);
    const sample = (subBass + fifth + harmonic + shimmer) * pulse * edgeFade;

    const clamped = Math.max(-1, Math.min(1, sample));
    view.setInt16(offset, clamped * 0x7fff, true);
    offset += 2;
  }

  const blob = new Blob([buffer], { type: "audio/wav" });
  return URL.createObjectURL(blob);
}
