import { describe, expect, it } from "vitest";
import { asFunctionCall, createToolRegistry } from "../src/tools/registry";

describe("live tool plumbing", () =>
{
  it("returns a matching function_result for a known tool", async () =>
  {
    const registry = createToolRegistry({
      emit_event: (args) => ({ echoed: args.text ?? "" }),
    });
    const result = await registry.handle({
      event_type: "function_call",
      call_id: "call-1",
      name: "emit_event",
      arguments: { text: "hello" },
    });
    expect(result).toEqual({
      event_type: "function_result",
      call_id: "call-1",
      name: "emit_event",
      is_error: false,
      result: { echoed: "hello" },
    });
  });

  it("returns an error result for an unknown tool", async () =>
  {
    const registry = createToolRegistry({});
    const result = await registry.handle({
      event_type: "function_call",
      call_id: "call-2",
      name: "missing",
      arguments: {},
    });
    expect(result.is_error).toBe(true);
    expect(result.call_id).toBe("call-2");
  });

  it("parses a function_call event and ignores other events", () =>
  {
    expect(asFunctionCall({ event_type: "output.transcript.delta" })).toBeNull();
    expect(
      asFunctionCall({
        event_type: "function_call",
        call_id: "abc",
        name: "emit_event",
        arguments: { kind: "notice" },
      }),
    ).toMatchObject({ call_id: "abc", name: "emit_event" });
  });
});
