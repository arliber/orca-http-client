// Turns a failed exchange into one line a person can act on: DNS, refused, TLS, timeout...
import type { SendFailure } from '../protocol'

type Described = Omit<SendFailure, 'ok' | 'timings'>

const TLS_CODES: Record<string, string> = {
  CERT_HAS_EXPIRED: "The server's certificate has expired",
  CERT_NOT_YET_VALID: "The server's certificate isn't valid yet",
  DEPTH_ZERO_SELF_SIGNED_CERT: 'The server uses a self-signed certificate',
  SELF_SIGNED_CERT_IN_CHAIN: "The server's certificate chain has a self-signed certificate",
  UNABLE_TO_VERIFY_LEAF_SIGNATURE: "The server's certificate can't be verified",
  UNABLE_TO_GET_ISSUER_CERT: "The server's certificate issuer is unknown",
  UNABLE_TO_GET_ISSUER_CERT_LOCALLY: "The server's certificate issuer is unknown",
  ERR_TLS_CERT_ALTNAME_INVALID: "The server's certificate is for another host name",
  CERT_REVOKED: "The server's certificate was revoked",
  ERR_SSL_WRONG_VERSION_NUMBER: 'The server did not answer with TLS',
  EPROTO: 'The TLS handshake failed'
}

function codeOf(error: unknown): string | undefined {
  if (!error || typeof error !== 'object') return undefined
  const own = (error as { code?: unknown }).code
  if (typeof own === 'string') return own
  const cause = (error as { cause?: unknown }).cause
  return cause ? codeOf(cause) : undefined
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function endpoint(url: URL): string {
  const port = url.port || (url.protocol === 'https:' ? '443' : '80')
  return `${url.hostname}:${port}`
}

export function describeError(
  error: unknown,
  context: { url: URL; timeoutMs: number; abort: 'timeout' | 'cancelled' | null }
): Described {
  const { url } = context
  if (context.abort === 'cancelled') {
    return { kind: 'cancelled', title: 'Request cancelled' }
  }
  if (context.abort === 'timeout') {
    const seconds = Math.round(context.timeoutMs / 100) / 10
    return {
      kind: 'timeout',
      title: `No complete response within ${seconds} s`,
      hint: 'The server is slow or unreachable. Raise the limit for this request with `# @timeout 60` (seconds).'
    }
  }
  const code = codeOf(error)
  const detail = messageOf(error)
  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN' || code === 'EAI_NONAME' || code === 'EAI_NODATA') {
    return {
      kind: 'dns',
      title: `Couldn't resolve host ${url.hostname}`,
      hint:
        code === 'EAI_AGAIN'
          ? 'DNS lookup failed for now: check your connection or VPN.'
          : 'Check the host name for typos, or your connection and VPN.',
      code,
      detail
    }
  }
  if (code === 'ECONNREFUSED') {
    return {
      kind: 'refused',
      title: `Connection refused by ${endpoint(url)}`,
      hint: 'Nothing is listening on that port: is the server running?',
      code,
      detail
    }
  }
  if (code && TLS_CODES[code]) {
    return {
      kind: 'tls',
      title: TLS_CODES[code],
      hint:
        code === 'ERR_SSL_WRONG_VERSION_NUMBER'
          ? `Try http:// instead of https:// for ${url.host}.`
          : `TLS to ${url.host} failed, so nothing was sent.`,
      code,
      detail
    }
  }
  if (code && /^(ERR_SSL_|ERR_TLS_|CERT_)/.test(code)) {
    return { kind: 'tls', title: 'The TLS connection failed', code, detail }
  }
  if (code === 'ECONNRESET' || code === 'EPIPE') {
    return {
      kind: 'connection',
      title: 'The server closed the connection',
      hint: 'It may have crashed, or refused the request before answering.',
      code,
      detail
    }
  }
  if (code === 'ETIMEDOUT' || code === 'ENETUNREACH' || code === 'EHOSTUNREACH' || code === 'ENETDOWN') {
    return {
      kind: 'connection',
      title: `Couldn't connect to ${endpoint(url)}`,
      hint: 'The host is unreachable from this machine: check your network or VPN.',
      code,
      detail
    }
  }
  if (code === 'ERR_INVALID_CHAR' || code === 'ERR_INVALID_HTTP_TOKEN' || code === 'ERR_HTTP_INVALID_HEADER_VALUE') {
    return {
      kind: 'invalid_request',
      title: 'A header has a character HTTP does not allow',
      hint: 'Check header names and values for spaces, line breaks or unresolved variables.',
      code,
      detail
    }
  }
  if (code === 'ERR_UNESCAPED_CHARACTERS') {
    return {
      kind: 'invalid_url',
      title: 'The URL has characters that must be encoded',
      hint: 'Replace spaces with %20, or use {{%name}} to encode a variable.',
      code,
      detail
    }
  }
  if (code?.startsWith('HPE_')) {
    return { kind: 'protocol', title: "The server's response isn't valid HTTP", code, detail }
  }
  if (code === 'Z_DATA_ERROR' || code === 'ERR__ERROR_FORMAT_PADDING_1' || code?.startsWith('ERR_BROTLI')) {
    return {
      kind: 'protocol',
      title: "The response body couldn't be decompressed",
      code,
      detail
    }
  }
  return { kind: 'unknown', title: detail || 'The request failed', code, detail }
}
