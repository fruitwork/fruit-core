// @fruit/app-sdk/host — the JS side of the fruit-host contract.
//
// An app's editor runs as a page core opens (pdf.fruit.work for PDF). Its
// native bridge implements the Rust `fruit_host::HostBridge` trait
// (crates/fruit-host); the page and the console talk to it over postMessage
// with the messages below. Field names match the crate's, one to one.

/** The version of this message protocol. A breaking change bumps it. */
export const HOST_PROTOCOL = 1;

/** Branding the host passes to the app so it renders as part of Fruit.work. */
export interface HostBrand {
  productName: string;
  /** The app's fruit colour, as a CSS colour. */
  accent: string;
  theme: "light" | "dark";
}

/** What a bridge can do; the host hides anything not listed. */
export interface HostCapabilities {
  save: boolean;
  automation: boolean;
  find: boolean;
  viewState: boolean;
}

/** One tool call routed to the open document (FC7's session executor). */
export interface AutomationCall {
  callId: string;
  tool: string;
  input: Record<string, unknown>;
}

export type AutomationResult =
  | { callId: string; ok: true; output: Record<string, unknown> }
  | { callId: string; ok: false; error: string; message: string };

/** Events a bridge raises; the host reacts (title bar, unsaved guard, …). */
export type HostEvent =
  | { kind: "opened"; documentId: string }
  | { kind: "dirty"; dirty: boolean }
  | { kind: "saved"; documentId: string; version: number }
  | { kind: "error"; message: string };

/** Host → app. */
export type HostToApp =
  | { type: "fruit:open"; protocol: number; documentId: string; bytesUrl: string; brand: HostBrand }
  | { type: "fruit:brand"; protocol: number; brand: HostBrand }
  | { type: "fruit:save"; protocol: number; requestId: string }
  | { type: "fruit:is-dirty"; protocol: number; requestId: string }
  | { type: "fruit:automation"; protocol: number; call: AutomationCall }
  | { type: "fruit:navigate"; protocol: number; target: string }
  | { type: "fruit:find"; protocol: number; query: string };

/** App → host. */
export type AppToHost =
  | { type: "fruit:ready"; protocol: number; capabilities: HostCapabilities }
  | { type: "fruit:event"; protocol: number; event: HostEvent }
  | { type: "fruit:dirty-state"; protocol: number; requestId: string; dirty: boolean }
  | { type: "fruit:automation-result"; protocol: number; result: AutomationResult }
  | { type: "fruit:view-state"; protocol: number; state: Record<string, unknown> };

export type HostMessage = HostToApp | AppToHost;

const HOST_TYPES = new Set<HostMessage["type"]>([
  "fruit:open",
  "fruit:brand",
  "fruit:save",
  "fruit:is-dirty",
  "fruit:automation",
  "fruit:navigate",
  "fruit:find",
  "fruit:ready",
  "fruit:event",
  "fruit:dirty-state",
  "fruit:automation-result",
  "fruit:view-state",
]);

/** True for a message of this protocol (any direction). */
export function isHostMessage(value: unknown): value is HostMessage {
  if (!value || typeof value !== "object") return false;
  const v = value as { type?: unknown; protocol?: unknown };
  return typeof v.type === "string" && HOST_TYPES.has(v.type as HostMessage["type"]) && v.protocol === HOST_PROTOCOL;
}

export interface MessageTarget {
  postMessage(message: unknown, targetOrigin: string): void;
}

export interface MessageSource {
  addEventListener(type: "message", listener: (event: { data: unknown; origin: string }) => void): void;
  removeEventListener(type: "message", listener: (event: { data: unknown; origin: string }) => void): void;
}

/**
 * A typed channel to one peer at one origin. Messages from any other origin,
 * or not of this protocol, are dropped.
 */
export function createHostChannel<Out extends HostMessage, In extends HostMessage>(
  target: MessageTarget,
  source: MessageSource,
  peerOrigin: string,
) {
  return {
    send(message: Out): void {
      target.postMessage(message, peerOrigin);
    },
    listen(handler: (message: In) => void): () => void {
      const listener = (event: { data: unknown; origin: string }) => {
        if (event.origin !== peerOrigin || !isHostMessage(event.data)) return;
        handler(event.data as In);
      };
      source.addEventListener("message", listener);
      return () => source.removeEventListener("message", listener);
    },
  };
}
