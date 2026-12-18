export class OpenAITurnBudgetExceeded extends Error {
}
export function record(value) {
    return typeof value === "object" && value !== null && !Array.isArray(value)
        ? value : undefined;
}
function tokenCount(value) {
    return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : undefined;
}
export function readOpenAIUsage(value) {
    const usage = record(value);
    if (!usage)
        return undefined;
    const inputDetails = record(usage.input_tokens_details);
    const writeDetails = record(inputDetails?.cache_write_tokens_details);
    return {
        input: tokenCount(usage.input_tokens),
        output: tokenCount(usage.output_tokens),
        ...(tokenCount(record(usage.output_tokens_details)?.reasoning_tokens) !== undefined && {
            reasoningTokens: tokenCount(record(usage.output_tokens_details)?.reasoning_tokens),
        }),
        total: tokenCount(usage.total_tokens),
        cacheRead: tokenCount(inputDetails?.cached_tokens),
        cacheWrite: tokenCount(inputDetails?.cache_write_tokens),
        cacheWrite30m: tokenCount(writeDetails?.ttl_30m_tokens),
        cacheWrite12h: tokenCount(writeDetails?.ttl_12h_tokens),
    };
}
