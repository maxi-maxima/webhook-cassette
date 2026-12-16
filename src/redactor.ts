import type { RecordedRequest, Redaction } from "./types.js";

const KEY_PATTERNS = [/authorization/iu, /cookie/iu, /signature/iu, /token/iu, /secret/iu, /password/iu, /api[_-]?key/iu];
const VALUE_PATTERNS = [/bearer\s+[a-z0-9._-]+/iu, /gh[pousr]_[a-z0-9_]+/iu, /sk_(live|test)_[a-z0-9_]+/iu, /[^\s@]+@[^\s@]+\.[^\s@]+/iu];

export function redactRequest(request: RecordedRequest): { request: RecordedRequest; redactions: Redaction[] } {
  const redactions: Redaction[] = [];
  const path = redactPath(request.path, redactions);
  const headers: Record<string, string> = {};
  for (const [key, value] of Object.entries(request.headers)) {
    const path = `headers.${key}`;
    if (isSensitiveKey(key) || isSensitiveValue(value)) {
      headers[key] = "[REDACTED]";
      redactions.push({ path, reason: reasonFor(key, value) });
    } else {
      headers[key] = value;
    }
  }
  const body = redactBody(request, redactions);
  return {
    request: { ...request, path, headers, body },
    redactions
  };
}

function redactBody({ headers, body }: RecordedRequest, redactions: Redaction[]): unknown {
  const contentType = Object.entries(headers).find(([key]) => key.toLowerCase() === "content-type")?.[1];
  if (typeof body !== "string" || contentType?.split(";", 1)[0].trim().toLowerCase() !== "application/x-www-form-urlencoded") {
    return redactValue(body, "body", redactions);
  }

  const fields = new URLSearchParams(body);
  for (const key of fields.keys()) {
    // Field names also appear in the inspection report.
    if (isSensitiveValue(key)) {
      redactions.push({ path: "body", reason: "value-pattern" });
      return "[REDACTED]";
    }
  }
  return redactParams(fields, "body.form", redactions) ?? body;
}

function redactPath(path: string, redactions: Redaction[]): string {
  const queryStart = path.indexOf("?");
  if (queryStart < 0) {
    return path;
  }

  const fragmentStart = path.indexOf("#", queryStart);
  const queryEnd = fragmentStart < 0 ? path.length : fragmentStart;
  const query = new URLSearchParams(path.slice(queryStart + 1, queryEnd));
  const sanitized = redactParams(query, "path.query", redactions);
  return sanitized === undefined ? path : `${path.slice(0, queryStart + 1)}${sanitized}${path.slice(queryEnd)}`;
}

function redactParams(params: URLSearchParams, prefix: string, redactions: Redaction[]): string | undefined {
  const output = new URLSearchParams();
  let changed = false;

  for (const [key, value] of params) {
    if (isSensitiveKey(key) || isSensitiveValue(value)) {
      output.append(key, "[REDACTED]");
      redactions.push({ path: `${prefix}.${key}`, reason: reasonFor(key, value) });
      changed = true;
    } else {
      output.append(key, value);
    }
  }

  return changed ? output.toString() : undefined;
}

function redactValue(value: unknown, path: string, redactions: Redaction[]): unknown {
  if (Array.isArray(value)) {
    return value.map((item, index) => redactValue(item, `${path}[${index}]`, redactions));
  }
  if (isRecord(value)) {
    const output: Record<string, unknown> = {};
    for (const [key, child] of Object.entries(value)) {
      const childPath = `${path}.${key}`;
      if (isSensitiveKey(key) || (typeof child === "string" && isSensitiveValue(child))) {
        output[key] = "[REDACTED]";
        redactions.push({ path: childPath, reason: reasonFor(key, typeof child === "string" ? child : "") });
      } else {
        output[key] = redactValue(child, childPath, redactions);
      }
    }
    return output;
  }
  if (typeof value === "string" && isSensitiveValue(value)) {
    redactions.push({ path, reason: "value-pattern" });
    return "[REDACTED]";
  }
  return value;
}

function isSensitiveKey(key: string): boolean {
  return KEY_PATTERNS.some((pattern) => pattern.test(key));
}

function isSensitiveValue(value: string): boolean {
  return VALUE_PATTERNS.some((pattern) => pattern.test(value));
}

function reasonFor(key: string, value: string): string {
  if (/signature/iu.test(key)) {
    return "signature";
  }
  if (isSensitiveKey(key)) {
    return "sensitive-key";
  }
  return isSensitiveValue(value) ? "value-pattern" : "sensitive";
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
