/** Fixed public categories only; never derive a diagnostic code from provider text. */
export const SYSTEM_ASSISTANT_MODEL_REASONS = Object.freeze([
 'invalid_response','invalid_choices','invalid_finish_reason','truncated','refusal',
 'multiple_actions','missing_tool','invalid_tool_call','unknown_tool',
 'invalid_arguments_json','invalid_arguments_schema','unsafe_clarification',
 'invalid_conversation','disabled','invalid_input','invalid_tools','provider_failed',
] as const);
export type SystemAssistantModelReason = typeof SYSTEM_ASSISTANT_MODEL_REASONS[number];
export function isSystemAssistantModelReason(value:unknown):value is SystemAssistantModelReason {
 return typeof value==='string'&&(SYSTEM_ASSISTANT_MODEL_REASONS as readonly string[]).includes(value);
}
