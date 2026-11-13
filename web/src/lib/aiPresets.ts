export interface AIPreset {
  id: string
  label: string
  provider: 'openai' | 'anthropic' | 'gemini'
  baseUrl: string
  modelHint: string
  keyOptional?: boolean
}

export const AI_PRESETS: readonly AIPreset[] = [
  { id: 'openai', label: 'OpenAI', provider: 'openai', baseUrl: 'https://api.openai.com/v1', modelHint: 'gpt-4o-mini' },
  { id: 'deepseek', label: 'DeepSeek', provider: 'openai', baseUrl: 'https://api.deepseek.com/v1', modelHint: 'deepseek-chat' },
  { id: 'qwen', label: '通义千问', provider: 'openai', baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1', modelHint: 'qwen-plus' },
  { id: 'kimi', label: 'Kimi', provider: 'openai', baseUrl: 'https://api.moonshot.cn/v1', modelHint: 'moonshot-v1-8k' },
  { id: 'zhipu', label: '智谱', provider: 'openai', baseUrl: 'https://open.bigmodel.cn/api/paas/v4', modelHint: 'glm-4-flash' },
  { id: 'mistral', label: 'Mistral', provider: 'openai', baseUrl: 'https://api.mistral.ai/v1', modelHint: 'mistral-small-latest' },
  { id: 'gemini', label: 'Gemini', provider: 'gemini', baseUrl: 'https://generativelanguage.googleapis.com/v1beta', modelHint: 'gemini-2.0-flash' },
  { id: 'anthropic', label: 'Anthropic', provider: 'anthropic', baseUrl: 'https://api.anthropic.com/v1', modelHint: 'claude-3-5-haiku-latest' },
  { id: 'openrouter', label: 'OpenRouter', provider: 'openai', baseUrl: 'https://openrouter.ai/api/v1', modelHint: 'openai/gpt-4o-mini' },
  { id: 'ollama', label: 'Ollama 本地', provider: 'openai', baseUrl: 'http://localhost:11434/v1', modelHint: 'qwen2.5:7b', keyOptional: true },
]

export function findPreset(id: string | undefined): AIPreset | undefined {
  return id ? AI_PRESETS.find((p) => p.id === id) : undefined
}
