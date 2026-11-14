import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  deleteComposeUpload,
  suggestContacts,
  UnifoldApiError,
  UnifoldClient,
  uploadComposeAttachment,
  type ComposeTransport,
  type ComposeUpload,
  type SendMessageRequest,
} from './index';

interface RecordedXHR {
  method: string;
  url: string;
  withCredentials: boolean;
  headers: Record<string, string>;
  body: unknown;
  status: number;
  responseText: string;
  aborted: boolean;
  upload: { onprogress: ((ev: ProgressEvent) => void) | null };
  onload: (() => void) | null;
  onerror: (() => void) | null;
  onabort: (() => void) | null;
}

const origXHR = globalThis.XMLHttpRequest;

function installMockXHR(onSend: (xhr: RecordedXHR) => void): RecordedXHR[] {
  const instances: RecordedXHR[] = [];

  class FakeXHR {
    method = '';
    url = '';
    withCredentials = false;
    headers: Record<string, string> = {};
    body: unknown;
    status = 0;
    responseText = '';
    aborted = false;
    upload = { onprogress: null as ((ev: ProgressEvent) => void) | null };
    onload: (() => void) | null = null;
    onerror: (() => void) | null = null;
    onabort: (() => void) | null = null;

    constructor() {
      instances.push(this);
    }

    open(method: string, url: string) {
      this.method = method;
      this.url = url;
    }

    setRequestHeader(name: string, value: string) {
      this.headers[name] = value;
    }

    send(body: unknown) {
      this.body = body;
      onSend(this);
    }

    abort() {
      this.aborted = true;
      this.onabort?.();
    }
  }

  globalThis.XMLHttpRequest = FakeXHR as unknown as typeof XMLHttpRequest;
  return instances;
}

afterEach(() => {
  globalThis.XMLHttpRequest = origXHR;
});

function jsonResponse(body: unknown, status = 200): Response {
  return { ok: status >= 200 && status < 300, status, json: async () => body } as unknown as Response;
}

function emptyResponse(status = 204): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => {
      throw new SyntaxError('Unexpected end of JSON input');
    },
  } as unknown as Response;
}

describe('uploadComposeAttachment', () => {
  const uploaded: ComposeUpload = {
    id: 'up-1',
    filename: 'report.pdf',
    content_type: 'application/pdf',
    size_bytes: 4096,
  };

  it('POSTs multipart/form-data via XMLHttpRequest with CSRF header, credentials and progress callback', async () => {
    const progressCalls: Array<[number, number]> = [];
    const instances = installMockXHR((xhr) => {
      xhr.upload.onprogress?.({ loaded: 1024, total: 4096, lengthComputable: true } as ProgressEvent);
      xhr.upload.onprogress?.({ loaded: 4096, total: 4096, lengthComputable: true } as ProgressEvent);
      xhr.status = 201;
      xhr.responseText = JSON.stringify({ data: uploaded, error: null });
      xhr.onload?.();
    });

    const client = new UnifoldClient({
      baseUrl: 'https://mail.example.com/',
      csrfToken: 'csrf-compose-1',
    });
    const file = new File([new Uint8Array(4096)], 'report.pdf', { type: 'application/pdf' });

    const res = await client.uploadComposeAttachment(file, (loaded, total) => {
      progressCalls.push([loaded, total]);
    });

    expect(res).toEqual(uploaded);
    expect(progressCalls).toEqual([
      [1024, 4096],
      [4096, 4096],
    ]);
    expect(instances).toHaveLength(1);
    const xhr = instances[0]!;
    expect(xhr.method).toBe('POST');
    expect(xhr.url).toBe('https://mail.example.com/api/v1/compose/uploads');
    expect(xhr.withCredentials).toBe(true);
    expect(xhr.headers['X-CSRF-Token']).toBe('csrf-compose-1');
    expect(xhr.headers['Accept']).toBe('application/json');
    expect(xhr.body).toBeInstanceOf(FormData);
    expect((xhr.body as FormData).get('file')).toBeInstanceOf(File);
  });

  it('turns 413 ERR_ATTACHMENT_TOO_LARGE into UnifoldApiError', async () => {
    installMockXHR((xhr) => {
      xhr.status = 413;
      xhr.responseText = JSON.stringify({
        data: null,
        error: { code: 'ERR_ATTACHMENT_TOO_LARGE', message: '单个附件不能超过 20MB' },
      });
      xhr.onload?.();
    });

    const client = new UnifoldClient({ baseUrl: 'https://mail.example.com', csrfToken: 'csrf-413' });
    const file = new File(['too-big'], 'huge.bin');

    await expect(uploadComposeAttachment(client, file)).rejects.toMatchObject({
      name: 'UnifoldApiError',
      code: 'ERR_ATTACHMENT_TOO_LARGE',
      message: '单个附件不能超过 20MB',
      status: 413,
    });
  });

  it('aborts the XHR when the AbortSignal fires and rejects with UnifoldApiError', async () => {
    const controller = new AbortController();
    const instances = installMockXHR(() => {
      controller.abort();
    });

    const client = new UnifoldClient({ baseUrl: 'https://mail.example.com', csrfToken: 'csrf-abort' });
    const file = new File(['data'], 'cancel.txt');

    await expect(client.uploadComposeAttachment(file, undefined, controller.signal)).rejects.toBeInstanceOf(
      UnifoldApiError,
    );
    expect(instances[0]?.aborted).toBe(true);
  });
});

describe('deleteComposeUpload', () => {
  it('DELETEs /api/v1/compose/uploads/{id} with CSRF header and handles 204', async () => {
    const fetchMock = vi.fn<typeof fetch>(async () => emptyResponse(204));
    const client = new UnifoldClient({
      baseUrl: 'https://mail.example.com',
      fetch: fetchMock,
      csrfToken: 'csrf-del-up',
    });

    await expect(client.deleteComposeUpload('up/123')).resolves.toBeUndefined();
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe('https://mail.example.com/api/v1/compose/uploads/up%2F123');
    expect(init?.method).toBe('DELETE');
    expect((init?.headers as Record<string, string>)['X-CSRF-Token']).toBe('csrf-del-up');

    const del = vi.fn(async () => undefined);
    const transport: ComposeTransport = { get: vi.fn(), delete: del };
    await deleteComposeUpload(transport, 'up-2');
    expect(del).toHaveBeenCalledWith('/api/v1/compose/uploads/up-2');
  });
});

describe('suggestContacts & SendMessageRequest attachment fields', () => {
  it('GETs /api/v1/contacts/suggest with encoded q and optional limit and unwraps contacts', async () => {
    const contacts = [
      { name: 'Alice Zhang', address: 'alice@example.com' },
      { name: '', address: 'bob@example.com' },
    ];
    const fetchMock = vi.fn<typeof fetch>(async () => jsonResponse({ data: { contacts }, error: null }));
    const client = new UnifoldClient({ baseUrl: 'https://mail.example.com', fetch: fetchMock });

    const res = await client.suggestContacts('alice & bob', 8);
    expect(res).toEqual(contacts);
    expect(fetchMock.mock.calls[0]?.[0]).toBe(
      'https://mail.example.com/api/v1/contacts/suggest?q=alice+%26+bob&limit=8',
    );

    const get = vi.fn(async () => ({ contacts }));
    const transport: ComposeTransport = { get: get as ComposeTransport['get'], delete: vi.fn() };
    await expect(suggestContacts(transport, 'al')).resolves.toEqual(contacts);
    expect(get).toHaveBeenCalledWith('/api/v1/contacts/suggest?q=al');

    await expect(suggestContacts(transport, '')).resolves.toEqual(contacts);
    expect(get).toHaveBeenLastCalledWith('/api/v1/contacts/suggest?q=');
    await client.suggestContacts('', 5);
    expect(fetchMock.mock.calls[1]?.[0]).toBe('https://mail.example.com/api/v1/contacts/suggest?q=&limit=5');
  });

  it('SendMessageRequest accepts attachment_ids, forward_attachment_ids and forward_of_message_id', () => {
    const req: SendMessageRequest = {
      account_id: 'acc-1',
      to: ['alice@example.com'],
      subject: 'Fwd: Spec',
      body_html: '<p>See attached</p>',
      attachment_ids: ['up-1', 'up-2'],
      forward_attachment_ids: ['att-9'],
      forward_of_message_id: 'msg-42',
    };
    expect(req.attachment_ids).toEqual(['up-1', 'up-2']);
    expect(req.forward_attachment_ids).toEqual(['att-9']);
    expect(req.forward_of_message_id).toBe('msg-42');
  });
});
