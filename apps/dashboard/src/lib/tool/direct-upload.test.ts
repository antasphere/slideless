import { describe, expect, it, vi } from 'vitest';
import { PlatformApiError, type FileUploaded, type PlatformClient } from '@slideless/sdk';

// The module installs itself on the shared client when imported: a stand-in keeps the test off it.
vi.mock('$lib/api', () => ({
  api: { uploadFile: vi.fn(), uploadFileDirect: vi.fn(), instance: vi.fn() }
}));

const { installDirectUpload } = await import('./direct-upload');

const UPLOADED = { file: { id: 'f1' }, deduplicated: false } as unknown as FileUploaded;

function fakeClient(features: Record<string, unknown> | 'fails' = { directUpload: true }) {
  const client = {
    uploadFile: vi.fn<PlatformClient['uploadFile']>(async () => UPLOADED),
    uploadFileDirect: vi.fn<PlatformClient['uploadFileDirect']>(async () => UPLOADED),
    instance: vi.fn<PlatformClient['instance']>(async () => {
      if (features === 'fails') throw new PlatformApiError(503, 'unavailable', 'down');
      return { features } as never;
    })
  };
  const streamed = client.uploadFile;
  installDirectUpload(client as never);
  return { client, streamed };
}

describe('the direct upload on the shared client', () => {
  it('goes direct when the instance says directUpload: true', async () => {
    const { client, streamed } = fakeClient();
    const file = new File([new Uint8Array([1, 2, 3])], 'a.bin', { type: 'image/png' });
    await expect(client.uploadFile('a.bin', file, 'image/png')).resolves.toBe(UPLOADED);
    expect(client.uploadFileDirect).toHaveBeenCalledWith('a.bin', file, 'image/png');
    expect(streamed).not.toHaveBeenCalled();
  });

  it('keeps the streamed upload, untouched, when the feature is absent or false', async () => {
    for (const features of [{}, { directUpload: false }]) {
      const { client, streamed } = fakeClient(features);
      const bytes = new Uint8Array([1]);
      await client.uploadFile('a.bin', bytes, 'text/plain');
      expect(streamed).toHaveBeenCalledWith('a.bin', bytes, 'text/plain');
      expect(client.uploadFileDirect).not.toHaveBeenCalled();
    }
  });

  it('reads the instance once for the page, and again after a failed read', async () => {
    const { client } = fakeClient();
    await client.uploadFile('a', new Uint8Array([1]));
    await client.uploadFile('b', new Uint8Array([2]));
    expect(client.instance).toHaveBeenCalledTimes(1);

    const failing = fakeClient('fails');
    await failing.client.uploadFile('a', new Uint8Array([1]));
    expect(failing.streamed).toHaveBeenCalledTimes(1);
    await failing.client.uploadFile('b', new Uint8Array([1]));
    expect(failing.client.instance).toHaveBeenCalledTimes(2);
  });

  it('takes a Blob, an ArrayBuffer and a Uint8Array; no content type means application/octet-stream', async () => {
    const { client } = fakeClient();
    const blob = new Blob(['hi']);
    const array = new Uint8Array([4, 5]);
    const buffer = new Uint8Array([6, 7, 8]).buffer;
    await client.uploadFile('blob', blob);
    await client.uploadFile('array', array);
    await client.uploadFile('buffer', buffer);
    const calls = client.uploadFileDirect.mock.calls;
    expect(calls[0]).toEqual(['blob', blob, 'application/octet-stream']);
    expect(calls[1]).toEqual(['array', array, 'application/octet-stream']);
    expect(calls[2][1]).toBeInstanceOf(Uint8Array);
    expect([...(calls[2][1] as Uint8Array)]).toEqual([6, 7, 8]);
    expect(calls[2][2]).toBe('application/octet-stream');
  });

  it('falls back to the streamed upload once on 404 direct_upload_unavailable, then stops trying direct', async () => {
    const { client, streamed } = fakeClient();
    client.uploadFileDirect.mockRejectedValueOnce(
      new PlatformApiError(404, 'direct_upload_unavailable', 'off')
    );
    const bytes = new Uint8Array([1]);
    await expect(client.uploadFile('a', bytes, 'text/plain')).resolves.toBe(UPLOADED);
    expect(streamed).toHaveBeenCalledTimes(1);
    expect(streamed).toHaveBeenCalledWith('a', bytes, 'text/plain');
    await client.uploadFile('b', bytes);
    expect(client.uploadFileDirect).toHaveBeenCalledTimes(1);
    expect(streamed).toHaveBeenCalledTimes(2);
  });

  it('passes every other error through as the SDK threw it, a 413 from the start included', async () => {
    const { client, streamed } = fakeClient();
    const tooLarge = new PlatformApiError(413, 'file_too_large', 'File exceeds the limit');
    client.uploadFileDirect.mockRejectedValueOnce(tooLarge);
    const thrown = await client.uploadFile('a', new Uint8Array([1])).catch((e: unknown) => e);
    // the Files screen's 413 branch: `e instanceof PlatformApiError && e.status === 413`
    expect(thrown).toBe(tooLarge);
    expect(thrown instanceof PlatformApiError && thrown.status === 413).toBe(true);

    const other404 = new PlatformApiError(404, 'not_found', 'gone');
    client.uploadFileDirect.mockRejectedValueOnce(other404);
    await expect(client.uploadFile('b', new Uint8Array([1]))).rejects.toBe(other404);
    expect(streamed).not.toHaveBeenCalled();
  });

  it('installing twice changes nothing', async () => {
    const { client, streamed } = fakeClient();
    const once = client.uploadFile;
    installDirectUpload(client as never);
    expect(client.uploadFile).toBe(once);
    await client.uploadFile('a', new Uint8Array([1]));
    expect(client.uploadFileDirect).toHaveBeenCalledTimes(1);
    expect(client.instance).toHaveBeenCalledTimes(1);
    expect(streamed).not.toHaveBeenCalled();
  });
});
