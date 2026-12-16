import { describe, expect, test } from "vitest";
import { redactRequest } from "../src/redactor.js";
import type { RecordedRequest } from "../src/types.js";

describe("redactRequest", () => {
  test("redacts sensitive headers and body fields", () => {
    const request: RecordedRequest = {
      method: "POST",
      path: "/webhook",
      headers: {
        authorization: "Bearer ghp_1234567890abcdef",
        "stripe-signature": "t=123,v1=abcdef",
        "content-type": "application/json"
      },
      body: {
        email: "user@example.com",
        nested: { api_key: "sk_live_secret" },
        id: "evt_123"
      }
    };

    const result = redactRequest(request);

    expect(result.request.headers.authorization).toBe("[REDACTED]");
    expect(result.request.headers["stripe-signature"]).toBe("[REDACTED]");
    expect(result.request.body).toMatchObject({
      email: "[REDACTED]",
      nested: { api_key: "[REDACTED]" },
      id: "evt_123"
    });
    expect(result.redactions.map((redaction) => redaction.path)).toEqual(
      expect.arrayContaining(["headers.authorization", "headers.stripe-signature", "body.email", "body.nested.api_key"])
    );
  });

  test("redacts sensitive query parameters without changing safe values", () => {
    const request: RecordedRequest = {
      method: "POST",
      path: "/webhook?api_key=sk_live_secret&event=evt_123&email=user%40example.com#debug",
      headers: {},
      body: null
    };

    const result = redactRequest(request);

    expect(result.request.path).toBe(
      "/webhook?api_key=%5BREDACTED%5D&event=evt_123&email=%5BREDACTED%5D#debug"
    );
    expect(result.redactions.map((redaction) => redaction.path)).toEqual([
      "path.query.api_key",
      "path.query.email"
    ]);
  });

  test("redacts decoded form fields while keeping repeated keys in order", () => {
    const result = redactRequest({
      method: "POST",
      path: "/events",
      headers: { "Content-Type": "Application/X-WWW-Form-Urlencoded; charset=UTF-8" },
      body: "tag=one&api%5Fkey=sample&contact=user%40example.test&tag=two&token=first&token=second"
    });

    expect(result.request.body).toBe(
      "tag=one&api_key=%5BREDACTED%5D&contact=%5BREDACTED%5D&tag=two&token=%5BREDACTED%5D&token=%5BREDACTED%5D"
    );
    expect(result.redactions).toEqual([
      { path: "body.form.api_key", reason: "sensitive-key" },
      { path: "body.form.contact", reason: "value-pattern" },
      { path: "body.form.token", reason: "sensitive-key" },
      { path: "body.form.token", reason: "sensitive-key" }
    ]);
  });

  test.each([
    ["application/x-www-form-urlencoded", "tag=two%20words&flag&tag=one"],
    ["text/plain", "token=part-of-a-sentence"]
  ])("leaves unchanged %s bodies byte-for-byte intact", (type, body) => {
    const result = redactRequest({ method: "POST", path: "/", headers: { "content-type": type }, body });

    expect(result.request.body).toBe(body);
    expect(result.redactions).toEqual([]);
  });

  test("keeps sensitive form field names out of both the body and redaction metadata", () => {
    const result = redactRequest({
      method: "POST",
      path: "/",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: "user%40example.test=on"
    });

    expect(result.request.body).toBe("[REDACTED]");
    expect(result.redactions).toEqual([{ path: "body", reason: "value-pattern" }]);
  });
});
