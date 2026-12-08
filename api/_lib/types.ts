import type { IncomingMessage, ServerResponse } from 'node:http';
import type { ParsedUrlQuery } from 'node:querystring';

/** Minimal request/response surface used by Omulimi's Node serverless handlers. */
export interface VercelRequest extends IncomingMessage {
  method?: string;
  query: ParsedUrlQuery;
  body?: unknown;
}

export interface VercelResponse extends ServerResponse {
  status(code: number): this;
  json(body: unknown): this;
  send(body: unknown): this;
}
