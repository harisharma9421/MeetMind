import test from 'node:test';
import assert from 'node:assert/strict';
import { buildSrt, buildTxt, buildVtt, formatSrtTimestamp, formatVttTimestamp } from '../services/subtitleService.js';

test('subtitle timestamp formatting uses SRT comma and VTT dot', () => {
  assert.equal(formatSrtTimestamp(12400), '00:00:12,400');
  assert.equal(formatVttTimestamp(12400), '00:00:12.400');
});

test('buildSrt and buildVtt preserve chronological order and speaker labels', () => {
  const segments = [
    { segmentIndex: 1, startMs: 18900, endMs: 22100, speakerLabel: 'Speaker 2', text: 'Second line.' },
    { segmentIndex: 0, startMs: 12400, endMs: 18700, speakerLabel: 'Speaker 1', text: 'We need to complete auth.' },
  ];

  const srt = buildSrt(segments);
  assert.match(srt, /^1\n00:00:12,400 --> 00:00:18,700\nSpeaker 1: We need to complete auth\./);
  assert.match(srt, /2\n00:00:18,900 --> 00:00:22,100\nSpeaker 2: Second line\./);

  const vtt = buildVtt(segments);
  assert.ok(vtt.startsWith('WEBVTT\n\n'));
  assert.match(vtt, /00:00:12\.400 --> 00:00:18\.700\n<v Speaker 1>Speaker 1: We need to complete auth\./);

  const txt = buildTxt(segments);
  assert.match(txt, /\[00:00:12\] Speaker 1: We need to complete auth\./);
});
