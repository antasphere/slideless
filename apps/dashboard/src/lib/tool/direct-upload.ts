import { PlatformApiError, type FileUploaded, type PlatformClient } from '@slideless/sdk';
import { api } from '$lib/api';

/**
 * The direct upload, for an instance whose request bodies are capped below the files it
 * takes: on function hosting a request body is 4.5 MB at most, so the streamed
 * `POST /api/v1/files` answers 413 past it. While the instance says
 * `features.directUpload: true` (the operator's FILES_DIRECT_UPLOAD switch), the shared client's
 * `uploadFile` sends the bytes straight to the bucket instead (`uploadFileDirect`: start, PUT,
 * complete), so every screen that calls `api.uploadFile` (the Files screen, a shell file) uploads
 * the large file unchanged.
 *
 * The instance is read lazily, on the first upload, and kept for the page's life: the tool half
 * cannot reach the bootstrap's discovery without a shell edit, and an extra read on the first
 * upload costs one small request. A failed read is not kept (the next upload asks again) and
 * that upload goes the streamed way. If the start answers 404 `direct_upload_unavailable` (the
 * switch went off since), the upload is sent the streamed way once, and this page stops trying
 * direct. Every other error passes through as the SDK threw it, so the screen's sentences for a
 * 413 and for a billing refusal still apply.
 *
 * Off by default: on an instance where the operator has not set FILES_DIRECT_UPLOAD (the
 * template's container default), discovery says no direct upload, and every upload stays the
 * streamed one, unchanged. `./index.ts` imports this module once, at its end.
 */
type Client = Pick<PlatformClient, 'uploadFile' | 'uploadFileDirect' | 'instance'>;

const installed = new WeakSet<object>();

export function installDirectUpload(client: Client): void {
  // A stand-in client without uploads (a test's mock of $lib/api) is left as it is.
  if (installed.has(client) || typeof client?.uploadFile !== 'function') return;
  installed.add(client);
  const streamed = client.uploadFile.bind(client);
  let direct: Promise<boolean> | null = null;

  const useDirect = (): Promise<boolean> =>
    (direct ??= client.instance().then(
      (instance) => instance.features?.directUpload === true,
      () => {
        direct = null;
        return false;
      }
    ));

  client.uploadFile = async (
    name: string,
    body: Blob | ArrayBuffer | Uint8Array,
    contentType?: string
  ): Promise<FileUploaded> => {
    if (!(await useDirect())) return streamed(name, body, contentType);
    const bytes = body instanceof ArrayBuffer ? new Uint8Array(body) : body;
    try {
      return await client.uploadFileDirect(name, bytes, contentType ?? 'application/octet-stream');
    } catch (error) {
      if (
        error instanceof PlatformApiError &&
        error.status === 404 &&
        error.code === 'direct_upload_unavailable'
      ) {
        direct = Promise.resolve(false);
        return streamed(name, body, contentType);
      }
      throw error;
    }
  };
}

installDirectUpload(api);
