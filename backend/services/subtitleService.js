function pad2(n) {
  return String(Math.floor(n)).padStart(2, '0');
}

function pad3(n) {
  return String(Math.floor(n)).padStart(3, '0');
}

export function formatSrtTimestamp(ms) {
  const safe = Math.max(0, Math.round(Number(ms) || 0));
  const hours = Math.floor(safe / 3600000);
  const minutes = Math.floor((safe % 3600000) / 60000);
  const seconds = Math.floor((safe % 60000) / 1000);
  const millis = safe % 1000;
  return `${pad2(hours)}:${pad2(minutes)}:${pad2(seconds)},${pad3(millis)}`;
}

export function formatVttTimestamp(ms) {
  const safe = Math.max(0, Math.round(Number(ms) || 0));
  const hours = Math.floor(safe / 3600000);
  const minutes = Math.floor((safe % 3600000) / 60000);
  const seconds = Math.floor((safe % 60000) / 1000);
  const millis = safe % 1000;
  return `${pad2(hours)}:${pad2(minutes)}:${pad2(seconds)}.${pad3(millis)}`;
}

export function normalizeOrderedSegments(segments = []) {
  return [...segments]
    .filter((seg) => String(seg.text || '').trim().length > 0)
    .sort((a, b) => (a.startMs ?? 0) - (b.startMs ?? 0) || (a.segmentIndex ?? 0) - (b.segmentIndex ?? 0))
    .map((seg, idx) => {
      const startMs = Math.max(0, Math.round(Number(seg.startMs ?? (seg.startTime || 0) * 1000)));
      const endMs = Math.max(startMs + 100, Math.round(Number(seg.endMs ?? (seg.endTime || 0) * 1000)));
      return {
        ...seg,
        segmentIndex: idx,
        startMs,
        endMs,
        text: String(seg.text || '').trim(),
      };
    });
}

export function buildSrt(segments, { includeSpeakers = true } = {}) {
  const ordered = normalizeOrderedSegments(segments);
  const blocks = ordered.map((seg, index) => {
    const prefix = includeSpeakers && seg.speakerLabel ? `${seg.speakerLabel}: ` : '';
    return `${index + 1}\n${formatSrtTimestamp(seg.startMs)} --> ${formatSrtTimestamp(seg.endMs)}\n${prefix}${seg.text}`;
  });
  return `${blocks.join('\n\n')}\n`;
}

export function buildVtt(segments, { includeSpeakers = true } = {}) {
  const ordered = normalizeOrderedSegments(segments);
  const blocks = ordered.map((seg) => {
    const prefix = includeSpeakers && seg.speakerLabel ? `<v ${seg.speakerLabel}>${seg.speakerLabel}: ` : '';
    return `${formatVttTimestamp(seg.startMs)} --> ${formatVttTimestamp(seg.endMs)}\n${prefix}${seg.text}`;
  });
  return `WEBVTT\n\n${blocks.join('\n\n')}\n`;
}

export function buildTxt(segments, fallbackText = '', { includeSpeakers = true, includeTimestamps = true } = {}) {
  const ordered = normalizeOrderedSegments(segments);
  if (!ordered.length) return String(fallbackText || '').trim();
  return ordered
    .map((seg) => {
      const time = includeTimestamps ? `[${formatVttTimestamp(seg.startMs).slice(0, 8)}] ` : '';
      const speaker = includeSpeakers && seg.speakerLabel ? `${seg.speakerLabel}: ` : '';
      return `${time}${speaker}${seg.text}`;
    })
    .join('\n');
}
