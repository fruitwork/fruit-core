import { describe, expect, it } from "vitest";
import { callBinding, CoreCallError, isAppToken, readBearer } from "../index.js";
import { createHostChannel, HOST_PROTOCOL, isHostMessage } from "../host.js";
import { themeCss } from "../ui.js";

describe("server helpers", () => {
  it("reads a bearer token", () => {
    expect(readBearer(new Request("https://x", { headers: { authorization: "Bearer fwa_abc" } }))).toBe("fwa_abc");
    expect(readBearer(new Request("https://x"))).toBeNull();
  });

  it("recognises the app-token shape only", () => {
    expect(isAppToken("fwa_abc")).toBe(true);
    expect(isAppToken("fwa_")).toBe(false);
    expect(isAppToken("pwe_abc")).toBe(false);
  });

  it("calls a binding and surfaces core's error envelope", async () => {
    const ok = { fetch: async () => new Response(JSON.stringify({ id: "d1" }), { status: 200 }) };
    await expect(callBinding<{ id: string }>(ok, "/v1/x")).resolves.toEqual({ id: "d1" });
    const bad = {
      fetch: async () => new Response(JSON.stringify({ error: "forbidden", message: "no" }), { status: 403 }),
    };
    const err = await callBinding(bad, "/v1/x").catch((e: unknown) => e);
    expect(err).toBeInstanceOf(CoreCallError);
    expect((err as CoreCallError).body.error).toBe("forbidden");
  });
});

describe("host channel", () => {
  it("drops messages from other origins and other protocols", () => {
    const sent: unknown[] = [];
    let listener: ((e: { data: unknown; origin: string }) => void) | undefined;
    const ch = createHostChannel(
      { postMessage: (m) => sent.push(m) },
      { addEventListener: (_t, l) => (listener = l), removeEventListener: () => undefined },
      "https://app.fruit.work",
    );
    const got: unknown[] = [];
    ch.listen((m) => got.push(m));
    const ready = { type: "fruit:ready", protocol: HOST_PROTOCOL, capabilities: { save: true, automation: true, find: false, viewState: false } };
    listener?.({ data: ready, origin: "https://evil.example" });
    listener?.({ data: { ...ready, protocol: 99 }, origin: "https://app.fruit.work" });
    listener?.({ data: ready, origin: "https://app.fruit.work" });
    expect(got).toEqual([ready]);
    expect(isHostMessage({ type: "fruit:unknown", protocol: HOST_PROTOCOL })).toBe(false);
  });
});

describe("ui", () => {
  it("emits both themes", () => {
    const css = themeCss();
    expect(css).toContain(":root {");
    expect(css).toContain(".dark {");
    expect(css).toContain("--primary: 245 80% 60%;");
  });
});
