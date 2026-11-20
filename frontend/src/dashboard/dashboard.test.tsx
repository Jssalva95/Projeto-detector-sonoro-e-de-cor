import { expect, test, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { decodeMachines, decodePeriod, decodeSummary, timestamp } from "./contracts";
import { initialPeriod, periodQuery, dashboardApi } from "./queries";
import { Resource } from "./resource";
import { ApiError } from "../api/errors";
import { Result, StatusBadge } from "./components";
import { SessionController } from "../auth/session";
import { createApiClient } from "../api/client";

const as_of = "2026-11-20T12:00:00Z";
const summary = { as_of, total_machines: 5, normal: 1, fault: 1, offline: 1, maintenance: 1, unknown: 1, critical_events_24h: 2 };
const period = { as_of, start_date: "2026-11-20T10:00:00Z", end_date: "2026-11-20T12:00:00Z", bucket: "hour",
  items: [{ start: "2026-11-20T10:00:00Z", end: "2026-11-20T11:00:00Z", count: 0 },
    { start: "2026-11-20T11:00:00Z", end: "2026-11-20T12:00:00Z", count: 2 }] };
const machine = { machine_id: 1, name: "Fixture", serial_number: "FIXTURE-1", block: "A", corridor: "1", operational_status: null, reason: "INSUFFICIENT_EVIDENCE" };
const page = { as_of, total: 1, limit: 50, offset: 0, items: [machine] };

test("accepts five operational classes, counts and raw nullable state", () => {
  expect(decodeSummary(summary)).toEqual(summary);
  expect(decodePeriod(period)).toEqual(period);
  expect(decodeMachines(page).items[0].operational_status).toBeNull();
});
test.each([-1, 1.5, "1", null, Number.MAX_SAFE_INTEGER + 1, Infinity])("rejects invalid counts %j", value => {
  expect(() => decodeSummary({ ...summary, critical_events_24h: value })).toThrow();
});
test("inconsistent summary is invalid, never silently replaced by zero", () => {
  expect(() => decodeSummary({ ...summary, total_machines: 0 })).toThrow();
});
test.each(["2026-02-30T00:00:00Z", "2026-11-20", "2026-11-20T12:00:00", "invalid"])("rejects malformed/non-UTC timestamp %s", value => {
  expect(() => timestamp(value)).toThrow();
});
test("rejects missing, overlapping and truncated intervals", () => {
  for (const items of [[], [period.items[0]], [period.items[0], period.items[0]]]) {
    expect(() => decodePeriod({ ...period, items })).toThrow();
  }
  expect(() => decodePeriod({ ...period, bucket: "week" })).toThrow();
});
test.each([{ machine_id: 0 }, { machine_id: Number.MAX_SAFE_INTEGER + 1 }, { operational_status: "UNKNOWN" },
  { reason: "toString" }, { name: null }])("rejects invalid machine payload %j", change => {
  expect(() => decodeMachines({ ...page, items: [{ ...machine, ...change }] })).toThrow();
});
test("pagination validates limits and preserves empty pages beyond total", () => {
  expect(decodeMachines({ ...page, offset: 50, items: [] }).total).toBe(1);
  expect(() => decodeMachines({ ...page, limit: 201 })).toThrow();
  expect(() => decodeMachines({ ...page, total: 2, items: [machine, machine] })).toThrow();
});
test("initial period is last 24 hours in UTC regardless of host timezone", () => {
  expect(initialPeriod(new Date("2026-11-20T08:30:59-04:00"))).toEqual({
    start_date: "2026-11-19T12:30:00.000Z", end_date: "2026-11-20T12:30:00.000Z", bucket: "hour",
  });
});
test("period enforces UTC, ordering, real dates and 200 buckets including partial edges", () => {
  expect(periodQuery("2026-11-01T00:00", "2026-11-09T08:00", "hour").bucket).toBe("hour");
  expect(() => periodQuery("2026-11-01T00:01", "2026-11-09T08:01", "hour")).toThrow("200");
  expect(() => periodQuery("2026-11-01T00:00", "2026-11-01T00:00", "day")).toThrow();
  expect(() => periodQuery("2026-02-30T00:00", "2026-03-02T00:00", "day")).toThrow();
  expect(() => periodQuery("", "2026-03-02T00:00", "day")).toThrow();
});
function deferred<T>() { let resolve!: (value: T) => void; let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((ok, fail) => { resolve = ok; reject = fail; }); return { promise, resolve, reject }; }
test("new request aborts previous and late success cannot overwrite latest results", async () => {
  const first = deferred<number>(), second = deferred<number>();
  const load = vi.fn<(signal: AbortSignal) => Promise<number>>().mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
  const resource = new Resource(load);
  const a = resource.refresh(), b = resource.refresh();
  expect(load.mock.calls[0][0].aborted).toBe(true);
  second.resolve(2); await b; first.resolve(1); await a;
  expect(resource.getSnapshot()).toEqual({ status: "ready", data: 2 });
});
test("unmount/cancel and late errors cannot publish", async () => {
  const pending = deferred<number>(), resource = new Resource(() => pending.promise);
  const listener = vi.fn(); resource.subscribe(listener);
  const task = resource.refresh(); listener.mockClear(); resource.cancel(); pending.reject(new Error("private-detail")); await task;
  expect(listener).not.toHaveBeenCalled();
});
test("service failure is explicit and retry recovers instead of returning zero", async () => {
  const load = vi.fn().mockRejectedValueOnce(new ApiError("http", "Serviço indisponível.", 503)).mockResolvedValueOnce(summary);
  const resource = new Resource(load); await resource.refresh();
  expect(resource.getSnapshot()).toEqual({ status: "error", message: "Serviço indisponível." });
  await resource.refresh(); expect(resource.getSnapshot()).toEqual({ status: "ready", data: summary });
});
test("panels distinguish loading/error from real zero values; badges have text", () => {
  for (const state of [{ status: "loading" } as const, { status: "error", message: "Indisponível" } as const]) {
    const html = renderToStaticMarkup(<Result<number> state={state} retry={async () => {}}>{value => <b>{value}</b>}</Result>);
    expect(html).not.toContain("<b>0</b>");
  }
  expect(renderToStaticMarkup(<StatusBadge status="UNKNOWN" />)).toContain("Desconhecido");
});
test.each(["ADMIN", "OPERATOR", "VIEWER"] as const)("dashboard queries reuse bearer session for %s and omit empty filter", async role => {
  const fetcher = vi.fn<typeof fetch>().mockImplementation(async input => {
    const url = new URL(String(input));
    return new Response(JSON.stringify(url.pathname.endsWith("summary") ? summary : url.pathname.endsWith("machine-status") ? page : period), { headers: { "Content-Type": "application/json" } });
  });
  const auth = { restore: async () => ({ access_token: "isolated-fixture", token_type: "bearer" as const, expires_in: 60,
    user: { id: 1, name: "Fixture", email: "fixture@example.invalid", role, is_active: true } }), login: async () => { throw new Error(); }, logout: async () => {} };
  const controller = new SessionController(auth, createApiClient("https://api.example.invalid", fetcher), {
    now: Date.now, exclusive: work => work(), logoutPending: () => false, setLogoutPending: () => {}, notify: () => {},
  });
  const api = dashboardApi(controller), signal = new AbortController().signal;
  await api.summary(signal); await api.machines({ status: "", offset: 0 }, signal);
  await api.period(periodQuery("2026-11-20T10:00", "2026-11-20T12:00", "hour"), signal);
  expect(new URL(String(fetcher.mock.calls[1][0])).searchParams.has("status")).toBe(false);
  for (const [, options] of fetcher.mock.calls) {
    expect(options?.signal).toBe(signal); expect(options?.credentials).toBe("omit");
    expect(new Headers(options?.headers).get("Authorization")).toBe("Bearer isolated-fixture");
  }
});
