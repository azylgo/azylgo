import {
  PrivateAiGatewayError,
  proxyPrivateAiRequest,
  type PrivateAiGatewayEnv,
} from "../lib/infra/private-ai-gateway";

function privateJson(code: string, status: number): Response {
  return new Response(JSON.stringify({ code }), {
    status,
    headers: {
      "cache-control": "private, no-store, max-age=0",
      "content-type": "application/json; charset=utf-8",
      "x-content-type-options": "nosniff",
    },
  });
}

export default {
  async fetch(request: Request, env: PrivateAiGatewayEnv): Promise<Response> {
    try {
      return await proxyPrivateAiRequest(request, env);
    } catch (error) {
      if (error instanceof PrivateAiGatewayError) {
        return privateJson(error.code, error.status);
      }
      return privateJson("PRIVATE_AI_GATEWAY_FAILED", 503);
    }
  },
} satisfies ExportedHandler<PrivateAiGatewayEnv>;
