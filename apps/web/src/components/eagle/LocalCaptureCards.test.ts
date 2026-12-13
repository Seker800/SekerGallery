import { describe, expect, it } from 'vitest';
import type { EagleAssetListItem } from '../../lib/eagle-api';
import type { DesktopLocalCapture } from '../../lib/media-resolver';
import { matchLocalCaptureCards } from './LocalCaptureCards';

const capture: DesktopLocalCapture = {
  id: 'capture',
  name: 'Screenshot 2026-12-11T00-00-00.000-12345678.png',
  mimeType: 'image/png',
  assetId: null,
  acknowledged: false,
  failed: false,
};

const item = {
  id: 'asset',
  originalName: capture.name,
  mimeType: capture.mimeType,
  mediaRevision: 1,
  lifecycleStatus: 'PROCESSING',
} as EagleAssetListItem;

describe('local capture cards', () => {
  it('finds pending captures by name before upload and hides unrelated matches', () => {
    expect(
      matchLocalCaptureCards([capture], [], 'SCREENSHOT', true).pending.get(capture.id),
    ).toEqual(capture);
    expect(matchLocalCaptureCards([capture], [], 'recording', true).pending.size).toBe(0);
    expect(matchLocalCaptureCards([capture], [], 'screenshot', false).pending.size).toBe(0);
  });

  it('shows the ordinary asset card with its local media as soon as the remote row arrives', () => {
    const beforeReceipt = matchLocalCaptureCards([capture], [item], '', true);
    expect(beforeReceipt.pending.size).toBe(0);
    expect(beforeReceipt.originals.get(item.id)).toEqual(capture);
    const receipt = { ...capture, assetId: item.id };
    const afterReceipt = matchLocalCaptureCards([receipt], [item], '', true);
    expect(afterReceipt.originals.get(item.id)).toEqual(receipt);
    expect(afterReceipt.receipts).toEqual([{ id: capture.id, assetId: item.id }]);
  });

  it('does not reinsert an acknowledged asset missing from the list or show old media after edits', () => {
    const acknowledged = { ...capture, assetId: item.id, acknowledged: true };
    const absent = matchLocalCaptureCards([acknowledged], [], '', true);
    expect(absent.pending.size).toBe(0);
    expect(absent.originals.size).toBe(0);
    const modified = matchLocalCaptureCards(
      [acknowledged],
      [{ ...item, mediaRevision: 2 }],
      '',
      true,
    );
    expect(modified.originals.size).toBe(0);
    expect(modified.receipts).toEqual([]);
  });
});
