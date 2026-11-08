export function aiConfigured(): boolean {
  return Boolean(process.env.ACC_AI_API_KEY?.trim() || process.env.OPENAI_API_KEY?.trim());
}

export function xConfigured(): boolean {
  return Boolean(process.env.ACC_X_BEARER_TOKEN?.trim());
}
