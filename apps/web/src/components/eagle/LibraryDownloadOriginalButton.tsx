import { IconDownload } from '@tabler/icons-react';
import { useState } from 'react';
import { t } from '../../i18n';
import { saveOriginalFile, type OriginalFileTarget } from '../../lib/original-file-export';

export function LibraryDownloadOriginalButton({ asset }: { asset: OriginalFileTarget }) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string>();

  async function download() {
    setError(undefined);
    setPending(true);
    try {
      await saveOriginalFile(asset);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t('下载失败'));
    } finally {
      setPending(false);
    }
  }

  return (
    <>
      <button type="button" disabled={pending} onClick={() => void download()}>
        <IconDownload size={17} />
        <span data-viewer-label>{pending ? t('正在保存…') : t('下载原图')}</span>
      </button>
      {error && <small role="alert">{error}</small>}
    </>
  );
}
