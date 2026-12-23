// Only these exact provider URLs go through the app for browser CORS.
// Never take a destination URL from a request to the server.
export const modelRoutes = new Map([
  ['/api/model/deepseek', 'https://api.deepseek.com/anthropic/v1/messages'],
  ['/api/model/deepseek-list', 'https://api.deepseek.com/models'],
  ['/api/model/deepseek-chat', 'https://api.deepseek.com/chat/completions'],
  ['/api/model/subq', 'https://api.subq.ai/v1/chat/completions'],
  ['/api/model/nvidia', 'https://integrate.api.nvidia.com/v1/chat/completions'],
  ['/api/model/openai', 'https://api.openai.com/v1/responses'],
  ['/api/model/openai-chat', 'https://api.openai.com/v1/chat/completions'],
  ['/api/model/anthropic', 'https://api.anthropic.com/v1/messages'],
])
