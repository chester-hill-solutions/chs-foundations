import { describe, expect, spyOn, test } from "bun:test";
import { SpanStatusCode, trace } from "@opentelemetry/api";
import { createTelemetry, withActiveSpan, withActiveSpanAsync } from "./telemetry.js";

describe("createTelemetry", () => {
  const telemetry = createTelemetry("test");

  test("withSpan returns the work result", async () => {
    expect(await telemetry.withSpan("ok", async () => 42)).toBe(42);
  });

  test("withSpan rethrows and preserves the error", async () => {
    const error = new Error("boom");
    await expect(
      telemetry.withSpan("fail", async () => {
        throw error;
      }),
    ).rejects.toBe(error);
  });

  test("a failed predicate marks the span without changing the result", async () => {
    const value = await telemetry.withSpan("handled", async () => ({ ok: false }), result => !result.ok);
    expect(value).toEqual({ ok: false });
  });

  test("withActiveSpan returns the work result", () => {
    expect(withActiveSpan("test", "sync", () => 7)).toBe(7);
  });

  test("withActiveSpan rethrows and preserves the error", () => {
    const error = new Error("boom");
    expect(() =>
      withActiveSpan("test", "sync", () => {
        throw error;
      }),
    ).toThrow(error);
  });

  test("withActiveSpan runs the work bare when the tracer throws", () => {
    const tracer = spyOn(trace, "getTracer").mockImplementation(() => {
      throw new Error("provider unavailable");
    });
    try {
      let calls = 0;
      expect(withActiveSpan("test", "sync", () => { calls++; return 7; })).toBe(7);
      expect(calls).toBe(1);
      const error = new Error("work failed");
      expect(() => withActiveSpan("test", "sync", () => { calls++; throw error; })).toThrow(error);
      expect(calls).toBe(2);
    } finally {
      tracer.mockRestore();
    }
  });

  test("withActiveSpan preserves results and work errors when span calls throw", () => {
    const brokenSpan = {
      setStatus: () => { throw new Error("setStatus unavailable"); },
      end: () => { throw new Error("end unavailable"); },
    };
    const tracer = spyOn(trace, "getTracer").mockImplementation( () => ({
      startActiveSpan: (_name: string, callback: (span: unknown) => unknown) => callback(brokenSpan),
    }) as never);
    try {
      expect(withActiveSpan("test", "sync", () => 7)).toBe(7);
      const error = new Error("work failed");
      expect(() => withActiveSpan("test", "sync", () => { throw error; })).toThrow(error);
    } finally {
      tracer.mockRestore();
    }
  });

  test("a throwing failed predicate does not replace a successful withSpan result", async () => {
    const value = await telemetry.withSpan("handled", async () => ({ ok: true }), () => {
      throw new Error("predicate unavailable");
    });
    expect(value).toEqual({ ok: true });
  });

  test("span helpers tolerate the absence of an SDK", () => {
    expect(() => telemetry.finishSpan(telemetry.startSpan("noop"), false)).not.toThrow();
  });

  function countingSpan(broken = false) {
    const span = {
      statuses: [] as number[],
      ends: 0,
      setStatus(status: { code: number }) {
        span.statuses.push(status.code);
        if (broken) throw new Error("setStatus unavailable");
      },
      end() {
        span.ends++;
        if (broken) throw new Error("end unavailable");
      },
    };
    return span;
  }

  function installTracer(tracer: unknown) {
    return spyOn(trace, "getTracer").mockImplementation(() => tracer as never);
  }

  test("withActiveSpanAsync runs work and ends the span exactly once on success", async () => {
    const span = countingSpan();
    const tracer = installTracer({
      startActiveSpan: (_name: string, callback: (span: unknown) => unknown) => callback(span),
    });
    try {
      let calls = 0;
      const value = await withActiveSpanAsync("test", "async", async () => { calls++; return 42; });
      expect(value).toBe(42);
      expect(calls).toBe(1);
      expect(span.statuses).toEqual([SpanStatusCode.OK]);
      expect(span.ends).toBe(1);
    } finally {
      tracer.mockRestore();
    }
  });

  test("withActiveSpanAsync records the error once and preserves it on rejection", async () => {
    const span = countingSpan();
    const tracer = installTracer({
      startActiveSpan: (_name: string, callback: (span: unknown) => unknown) => callback(span),
    });
    try {
      const error = new Error("async boom");
      let calls = 0;
      await expect(withActiveSpanAsync("test", "async", async () => { calls++; throw error; })).rejects.toBe(error);
      expect(calls).toBe(1);
      expect(span.statuses).toEqual([SpanStatusCode.ERROR]);
      expect(span.ends).toBe(1);
    } finally {
      tracer.mockRestore();
    }
  });

  test("withActiveSpanAsync preserves a synchronously throwing work exactly once", async () => {
    const span = countingSpan();
    const tracer = installTracer({
      startActiveSpan: (_name: string, callback: (span: unknown) => unknown) => callback(span),
    });
    try {
      const error = new Error("sync boom");
      let calls = 0;
      await expect(withActiveSpanAsync("test", "async", () => { calls++; throw error; })).rejects.toBe(error);
      expect(calls).toBe(1);
      expect(span.statuses).toEqual([SpanStatusCode.ERROR]);
      expect(span.ends).toBe(1);
    } finally {
      tracer.mockRestore();
    }
  });

  test("withActiveSpanAsync runs work bare exactly once when the tracer throws", async () => {
    const tracer = spyOn(trace, "getTracer").mockImplementation(() => {
      throw new Error("provider unavailable");
    });
    try {
      let calls = 0;
      expect(await withActiveSpanAsync("test", "async", async () => { calls++; return 7; })).toBe(7);
      const error = new Error("work failed");
      await expect(withActiveSpanAsync("test", "async", async () => { calls++; throw error; })).rejects.toBe(error);
      expect(calls).toBe(2);
    } finally {
      tracer.mockRestore();
    }
  });

  test("withActiveSpanAsync runs work bare when the tracer never invokes the callback", async () => {
    const tracer = installTracer({ startActiveSpan: () => undefined });
    try {
      let calls = 0;
      expect(await withActiveSpanAsync("test", "async", async () => { calls++; return 9; })).toBe(9);
      expect(calls).toBe(1);
    } finally {
      tracer.mockRestore();
    }
  });

  test("withActiveSpanAsync does not re-run work when the tracer throws after invoking the callback", async () => {
    const span = countingSpan();
    const tracer = installTracer({
      startActiveSpan: (_name: string, callback: (span: unknown) => unknown) => {
        void callback(span);
        throw new Error("provider failed after callback");
      },
    });
    try {
      let calls = 0;
      expect(await withActiveSpanAsync("test", "async", async () => { calls++; return 3; })).toBe(3);
      expect(calls).toBe(1);
      expect(span.statuses).toEqual([SpanStatusCode.OK]);
      expect(span.ends).toBe(1);
    } finally {
      tracer.mockRestore();
    }
  });

  test("withActiveSpanAsync preserves results and errors when span calls throw", async () => {
    const span = countingSpan(true);
    const tracer = installTracer({
      startActiveSpan: (_name: string, callback: (span: unknown) => unknown) => callback(span),
    });
    try {
      expect(await withActiveSpanAsync("test", "async", async () => 5)).toBe(5);
      const error = new Error("work failed");
      await expect(withActiveSpanAsync("test", "async", async () => { throw error; })).rejects.toBe(error);
      expect(span.statuses).toEqual([SpanStatusCode.OK, SpanStatusCode.ERROR]);
      expect(span.ends).toBe(2);
    } finally {
      tracer.mockRestore();
    }
  });

  test("createTelemetry().withActiveSpanAsync has the same exactly-once lifecycle", async () => {
    const span = countingSpan();
    const tracer = installTracer({
      startActiveSpan: (_name: string, callback: (span: unknown) => unknown) => callback(span),
    });
    try {
      const bound = createTelemetry("test");
      expect(await bound.withActiveSpanAsync("async", async () => 11)).toBe(11);
      const error = new Error("bound boom");
      await expect(bound.withActiveSpanAsync("async", async () => { throw error; })).rejects.toBe(error);
      expect(span.statuses).toEqual([SpanStatusCode.OK, SpanStatusCode.ERROR]);
      expect(span.ends).toBe(2);
    } finally {
      tracer.mockRestore();
    }
  });

  test("withSpan without a predicate does not mark a success as failed", async () => {
    const span = countingSpan();
    const tracer = installTracer({ startSpan: () => span });
    try {
      const value = await createTelemetry("test").withSpan("ok", async () => ({ ok: true }));
      expect(value).toEqual({ ok: true });
      expect(span.statuses).toEqual([SpanStatusCode.OK]);
      expect(span.ends).toBe(1);
    } finally {
      tracer.mockRestore();
    }
  });

  test("withSpan predicate outcomes still mark the span (false OK, true/throwing ERROR)", async () => {
    const spans: ReturnType<typeof countingSpan>[] = [];
    const tracer = installTracer({
      startSpan: () => {
        const span = countingSpan();
        spans.push(span);
        return span;
      },
    });
    try {
      const bound = createTelemetry("test");
      await bound.withSpan("predicate-false", async () => ({ ok: true }), result => !result.ok);
      await bound.withSpan("predicate-true", async () => ({ ok: false }), result => !result.ok);
      const value = await bound.withSpan("predicate-throws", async () => 1, () => {
        throw new Error("predicate unavailable");
      });
      expect(value).toBe(1);
      expect(spans.map(span => span.statuses)).toEqual([
        [SpanStatusCode.OK],
        [SpanStatusCode.ERROR],
        [SpanStatusCode.ERROR],
      ]);
      expect(spans.map(span => span.ends)).toEqual([1, 1, 1]);
    } finally {
      tracer.mockRestore();
    }
  });

  test("withSpan without a predicate marks a thrown work error as failed", async () => {
    const span = countingSpan();
    const tracer = installTracer({ startSpan: () => span });
    try {
      const error = new Error("work failed");
      await expect(
        createTelemetry("test").withSpan("fail", async () => {
          throw error;
        }),
      ).rejects.toBe(error);
      expect(span.statuses).toEqual([SpanStatusCode.ERROR]);
      expect(span.ends).toBe(1);
    } finally {
      tracer.mockRestore();
    }
  });

  test("finishSpan ends and marks a span exactly once however often called", () => {
    const span = countingSpan();
    telemetry.finishSpan(span as never, true);
    telemetry.finishSpan(span as never, false);
    expect(span.statuses).toEqual([SpanStatusCode.ERROR]);
    expect(span.ends).toBe(1);
  });
});
