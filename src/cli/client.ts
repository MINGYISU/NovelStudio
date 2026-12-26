import http from 'node:http';

const MAX_RESPONSE_BYTES = 64 * 1024 * 1024;

export interface Reply {
  status: number;
  headers: http.IncomingHttpHeaders;
  body: string;
}

export class TransportError extends Error {
  override name = 'TransportError';

  constructor(
    /** False only when the connection was never made, so nothing can have happened. */
    readonly sent: boolean,
    message: string,
  ) {
    super(message);
  }
}

export interface Call {
  method: 'GET' | 'POST';
  path: string;
  body?: unknown;
  /** Does something in an open window, so a lost answer leaves it unknown whether it did. */
  acts?: boolean;
}

/**
 * One request to the server on this machine. It is made once: redirects are not followed, no proxy
 * or kept-alive socket is used, and a failed request is never sent again.
 */
export function send(port: number, call: Call, timeoutMs: number): Promise<Reply> {
  return new Promise((resolve, reject) => {
    const payload = call.body === undefined ? null : Buffer.from(JSON.stringify(call.body));
    const fail = (error: Error & { code?: string }) => {
      clearTimeout(timer);
      reject(new TransportError(error.code !== 'ECONNREFUSED', error.message));
    };
    const request = http.request(
      {
        host: '127.0.0.1',
        port,
        method: call.method,
        path: call.path,
        agent: false,
        headers: payload
          ? { 'Content-Type': 'application/json', 'Content-Length': payload.length }
          : {},
      },
      (response) => {
        const chunks: Buffer[] = [];
        let size = 0;
        response.on('data', (chunk: Buffer) => {
          size += chunk.length;
          if (size > MAX_RESPONSE_BYTES) request.destroy(new Error('The response is too large.'));
          else chunks.push(chunk);
        });
        response.on('error', fail);
        response.on('end', () => {
          clearTimeout(timer);
          if (!response.complete) return fail(new Error('The response was cut off.'));
          resolve({
            status: response.statusCode ?? 0,
            headers: response.headers,
            body: Buffer.concat(chunks).toString('utf8'),
          });
        });
      },
    );
    const timer = setTimeout(
      () => request.destroy(new Error('The server did not answer in time.')),
      timeoutMs,
    );
    request.on('error', fail);
    request.end(payload ?? undefined);
  });
}
