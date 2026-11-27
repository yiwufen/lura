export class HttpError extends Error {
  status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = 'HttpError';
    this.status = status;
  }
}

export async function get(url: string): Promise<string> {
  if (url.endsWith('/missing')) throw new HttpError(404, `not found: ${url}`);
  if (url.endsWith('/teapot')) throw new HttpError(418, `teapot: ${url}`);
  return `ok: ${url}`;
}
