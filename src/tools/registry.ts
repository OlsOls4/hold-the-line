export interface LiveToolDeclaration
{
  type: "function";
  name: string;
  description: string;
  parameters: {
    type: "object";
    properties: Record<string, { type: string; description: string }>;
    required: string[];
  };
}

export interface FunctionCallEvent
{
  event_type: "function_call";
  call_id: string;
  name: string;
  arguments: Record<string, unknown>;
}

export interface FunctionResultEvent
{
  event_type: "function_result";
  call_id: string;
  name: string;
  is_error: boolean;
  result: Record<string, unknown>;
}

export type ToolHandler = (
  args: Record<string, unknown>,
) => Promise<Record<string, unknown>> | Record<string, unknown>;

/**
 * @brief Generic live tools. Concept-specific tools can be added later.
 */
export const FOUNDATION_TOOLS: LiveToolDeclaration[] = [
  {
    type: "function",
    name: "emit_event",
    description: "Emit a structured live event for the app to display.",
    parameters: {
      type: "object",
      properties: {
        kind: { type: "string", description: "Short event kind, such as notice or request." },
        text: { type: "string", description: "Human-readable event text." },
      },
      required: ["kind", "text"],
    },
  },
  {
    type: "function",
    name: "request_view",
    description: "Ask the user to show a camera or screen view.",
    parameters: {
      type: "object",
      properties: {
        reason: { type: "string", description: "Why the view is needed." },
      },
      required: ["reason"],
    },
  },
];

/**
 * @brief Create a registry that turns function_call events into function_result events.
 * @param handlers Map of tool name to handler
 */
export function createToolRegistry(handlers: Record<string, ToolHandler>)
{
  return {
    /**
     * @brief Handle one function_call and return the matching function_result.
     * @param event Function call from the Live session
     */
    async handle(event: FunctionCallEvent): Promise<FunctionResultEvent>
    {
      const handler = handlers[event.name];
      if (!handler)
      {
        return {
          event_type: "function_result",
          call_id: event.call_id,
          name: event.name,
          is_error: true,
          result: { error: `Unknown tool: ${event.name}` },
        };
      }

      try
      {
        const result = await handler(event.arguments ?? {});
        return {
          event_type: "function_result",
          call_id: event.call_id,
          name: event.name,
          is_error: false,
          result,
        };
      }
      catch (error)
      {
        const message = error instanceof Error ? error.message : "Tool failed";
        return {
          event_type: "function_result",
          call_id: event.call_id,
          name: event.name,
          is_error: true,
          result: { error: message },
        };
      }
    },
  };
}

/**
 * @brief Narrow an unknown Live event to a function call.
 * @param event Unknown server event
 */
export function asFunctionCall(event: unknown): FunctionCallEvent | null
{
  if (!event || typeof event !== "object")
  {
    return null;
  }
  const raw = event as Record<string, unknown>;
  if (raw.event_type !== "function_call")
  {
    return null;
  }
  if (typeof raw.call_id !== "string" || typeof raw.name !== "string")
  {
    return null;
  }
  const args =
    raw.arguments && typeof raw.arguments === "object" && !Array.isArray(raw.arguments)
      ? (raw.arguments as Record<string, unknown>)
      : {};
  return {
    event_type: "function_call",
    call_id: raw.call_id,
    name: raw.name,
    arguments: args,
  };
}
