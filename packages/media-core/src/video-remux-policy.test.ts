import assert from 'node:assert/strict';
import { test } from 'node:test';
import { canRemuxCameraPlayback, type CameraVideoProbe } from './index';

const compatible: CameraVideoProbe = {
  format: { format_name: 'mov,mp4', duration: '1.0' },
  streams: [
    {
      codec_type: 'video',
      codec_name: 'h264',
      codec_tag_string: 'avc1',
      pix_fmt: 'yuv420p',
      profile: 'High',
      level: 31,
      width: 640,
      height: 480,
      sample_aspect_ratio: '1:1',
    },
    {
      codec_type: 'audio',
      codec_name: 'aac',
      profile: 'LC',
      channels: 2,
      sample_rate: '48000',
    },
  ],
};

test('remuxes browser-compatible screen recordings without encoding again', () => {
  assert.equal(canRemuxCameraPlayback(compatible), true);
});

test('preserves the normalization path for incompatible pixels, rotation, codecs and dimensions', () => {
  for (const patch of [
    { width: 3440 },
    { side_data_list: [{ rotation: 90 }] },
    { pix_fmt: 'yuv420p10le' },
    { codec_name: 'hevc' },
  ]) {
    assert.equal(
      canRemuxCameraPlayback({
        ...compatible,
        streams: [{ ...compatible.streams![0], ...patch }, compatible.streams![1]!],
      }),
      false,
    );
  }
});
