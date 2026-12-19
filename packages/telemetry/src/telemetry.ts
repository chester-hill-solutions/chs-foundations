import { SpanStatusCode, trace, type Span } from "@opentelemetry/api";

/**
 * Span helpers bound to one tracer.
 *
 * Telemetry never changes the outcome of the operation it observes: a missing
 * SDK, an exhausted exporter or a broken tracer leaves the work behaving as it
 * would alone. Every helper swallows its own failures.
 */
export interface Telemetry {
  startSpan(name: string): Span | undefined;
  finishSpan(span: Span | undefined, failed: boolean): void;
  /**
   * Runs `work` inside one span and ends it whatever happens.
   *
   * `failed` marks a handled failure: a returned result that means the
   * operation did not succeed. A thrown error always marks the span failed,
   * and the error itself is preserved.
   */
  withSpan<T>(name: string, work: () => Promise<T>, failed?: (value: T) => boolean): Promise<T>;
  /**
   * Runs async `work` inside one active span. The work runs exactly once and
   * the span is ended exactly once with its status set exactly once, whatever
   * the tracer, `setStatus` or `end` do; work errors are preserved.
   */
  withActiveSpanAsync<T>(name: string, work: () => Promise<T>): Promise<T>;
}

/** Runs synchronous `work` inside an active span and ends it whatever happens. */
export function withActiveSpan<T>(tracerName: string, name: string, work: () => T): T {
  let invoked = false;
  let value!: T;
  try {
    trace.getTracer(tracerName).startActiveSpan(name, (span) => {
      invoked = true;
      try {
        value = work();
        try {
          span.setStatus({ code: SpanStatusCode.OK });
        } catch {
          // Telemetry never changes the outcome.
        }
        return value;
      } catch (error) {
        try {
          span.setStatus({ code: SpanStatusCode.ERROR });
        } catch {
          // Preserve the work error.
        }
        throw error;
      } finally {
        try {
          span.end();
        } catch {
          // Telemetry never changes the outcome.
        }
      }
    });
  } catch (error) {
    // If the callback ran, the error is the work error: preserve it. Only a
    // tracer that failed before invoking work falls back to running bare.
    if (invoked) throw error;
    return work();
  }
  // A tracer that returns without invoking the callback must not swallow
  // the work: run it bare rather than returning an undefined result.
  return invoked ? value : work();
}

/**
 * Runs async `work` inside one active span, guaranteeing an exactly-once
 * span lifecycle: `work` is invoked exactly once (even if the tracer throws
 * before or after invoking its callback, or never invokes it), the span
 * status is set exactly once (OK, or ERROR when the work fails), and the
 * span is ended exactly once. A throwing tracer, `setStatus` or `end`
 * never changes the outcome: results and work errors are preserved.
 */
export function withActiveSpanAsync<T>(
  tracerName: string,
  name: string,
  work: () => Promise<T>,
): Promise<T> {
  let started: Promise<T> | undefined;
  const run = (span?: Span): Promise<T> =>
    (started ??= (async () => {
      try {
        const value = await work();
        try {
          span?.setStatus({ code: SpanStatusCode.OK });
        } catch {
          // Telemetry never changes the outcome.
        }
        return value;
      } catch (error) {
        try {
          span?.setStatus({ code: SpanStatusCode.ERROR });
        } catch {
          // Preserve the work error.
        }
        throw error;
      } finally {
        try {
          span?.end();
        } catch {
          // Telemetry never changes the outcome.
        }
      }
    })());

  try {
    trace.getTracer(tracerName).startActiveSpan(name, (span) => run(span));
  } catch {
    // The tracer failed. If its callback already started the work, run()
    // below returns that same promise; otherwise it runs the work bare,
    // exactly once.
  }
  // A tracer that returned without invoking the callback never started the
  // work; run() starts it bare rather than losing the result.
  return run();
}

export function createTelemetry(tracerName: string): Telemetry {
  function startSpan(name: string): Span | undefined {
    try {
      return trace.getTracer(tracerName).startSpan(name);
    } catch {
      return undefined;
    }
  }

  // Spans already finished through this telemetry instance: finishSpan is
  // exactly-once per span, so a second call cannot re-end or re-mark it.
  const finishedSpans = new WeakSet<object>();

  function finishSpan(span: Span | undefined, failed: boolean): void {
    if (!span || (typeof span !== "object" && typeof span !== "function")) return;
    if (finishedSpans.has(span)) return;
    finishedSpans.add(span);
    try {
      span.setStatus({ code: failed ? SpanStatusCode.ERROR : SpanStatusCode.OK });
    } catch {
      // Telemetry never changes the outcome.
    }
    try {
      span.end();
    } catch {
      // Telemetry never changes the outcome.
    }
  }

  function withActiveSpanForThisTracer<T>(
    name: string,
    work: () => Promise<T>,
  ): Promise<T> {
    return withActiveSpanAsync(tracerName, name, work);
  }

  async function withSpan<T>(
    name: string,
    work: () => Promise<T>,
    failed?: (value: T) => boolean,
  ): Promise<T> {
    const span = startSpan(name);
    let marked = true;
    try {
      const value = await work();
      try {
        // No predicate: a returned value is a success. A predicate decides.
        marked = failed === undefined ? false : failed(value);
      } catch {
        // A throwing predicate marks the span failed but must not
        // replace a successful return with its own exception.
        marked = true;
      }
      return value;
    } finally {
      finishSpan(span, marked);
    }
  }

  return { startSpan, finishSpan, withSpan, withActiveSpanAsync: withActiveSpanForThisTracer };
}
