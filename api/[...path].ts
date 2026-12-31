import type { IncomingMessage, ServerResponse } from "node:http";
import { handlePublishedApi } from "../server/index";

export const config = {
  maxDuration: 60,
};

/**
 * @brief Run the Hold the Line API on the published host.
 * @param req Incoming request
 * @param res Outgoing response
 */
export default async function handler(
  req: IncomingMessage,
  res: ServerResponse,
): Promise<void>
{
  try
  {
    await handlePublishedApi(req, res);
  }
  catch (error)
  {
    const message = error instanceof Error ? error.message : "Server error";
    if (!res.headersSent)
    {
      res.statusCode = 500;
      res.setHeader("content-type", "application/json; charset=utf-8");
      res.end(JSON.stringify({ error: "server_error", message }));
    }
  }
}
