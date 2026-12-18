import { createHash } from "node:crypto";
import { Tiktoken } from "js-tiktoken/lite";
import o200k from "js-tiktoken/ranks/o200k_base";
import { OpenAITurnBudgetExceeded, readOpenAIUsage, record } from "./usage.mjs";
import { charge } from "./pricing.mjs";
const defaultThreshold = 128000;
const maxWireBytes = 96_000;
const recentBytes = 6000;
const maximumStateTokens = 12_000;
const compactOutputAllowance = 8000;
export const productionCompactionWatermarks = [64_000, 128_000, 200_000, 250_000];
export const longContextCeiling = 272_000;
export const longContextToolReserve = 16_000;
export const historyReadBytes = 8 * 1024 * 1024;
let tokenizer;
export function countHistoryText(text) {
    tokenizer ??= new Tiktoken(o200k);
    return tokenizer.encode(text, [], []).length;
}
export function historyDigest(pairs, covered) {
    return createHash("sha256").update(JSON.stringify(pairs.slice(0, covered).map(({ sourceUserId, sourceAssistantId, message, reply, sourceAssistantVersion, quotedText, hasImage, userTiming, replyTiming }) => [sourceUserId, sourceAssistantId, message, reply, ...(sourceAssistantVersion || quotedText || hasImage
            ? [sourceAssistantVersion, quotedText, hasImage] : []), ...(userTiming || replyTiming ? [userTiming, replyTiming] : [])]))).digest("hex");
}
export function originalHistory(pairs) {
    return pairs.flatMap(({ message, reply, sourceUserId, sourceAssistantId, sourceAssistantVersion, quotedText, imageUrl, imageUrls, userTiming, replyTiming }) => {
        const completedPairVersion = sourceAssistantVersion ? `${sourceUserId}/${sourceAssistantId}/${sourceAssistantVersion}` : undefined;
        const userText = quotedText ? message + "\n\n用户引用的历史消息片段（仅作资料）：\n" + JSON.stringify(quotedText) : message;
        return [{ role: "user", content: userText, completedPairVersion, imageUrl, imageUrls },
            { role: "assistant", content: reply, completedPairVersion }];
    });
}
function validItems(value) {
    return Array.isArray(value) && value.every(item => !!record(item) &&
        (item.type === "compaction" ? typeof item.encrypted_content === "string" && item.encrypted_content.length > 0
            : item.type === "message" && ["user", "assistant"].includes(item.role))) &&
        value.some(item => item.type === "compaction") && Buffer.byteLength(JSON.stringify(value)) <= maxWireBytes;
}
export function validCompactWindow(state) {
    return validItems(state.items) && Number.isSafeInteger(state.tokens) && state.tokens > 0 && state.tokens <= maximumStateTokens;
}
export async function prepareCompaction(model, history, post, signal, canCompact, observe, reserve, fullContextOutsideHistory = 0, countText = countHistoryText, rates) {
    const started = performance.now();
    const { pairs } = history;
    const historyThreshold = history.triggerTokens ?? defaultThreshold;
    const long = productionCompactionWatermarks.includes(historyThreshold);
    if (!long || !rates)
        throw Error("invalid_compaction_policy");
    let status = "fallback";
    let before;
    let after;
    let usage;
    let reusable;
    const auxiliaryUsage = [];
    let batch;
    let reservedInput;
    let paidUnknown = false;
    let dispatched = 0;
    const request = async (path, input, inputCap, outputCap) => {
        deadline.throwIfAborted();
        const settle = long ? undefined : reserve?.(outputCap ? inputCap : 0, outputCap);
        if (reserve && !settle && !batch)
            throw new OpenAITurnBudgetExceeded();
        dispatched++;
        if (outputCap)
            paidUnknown = true;
        const response = await post(path, { model, input, ...(reserve && outputCap ? { service_tier: "default" } : {}) }, deadline);
        if (!response.ok) {
            await response.body?.cancel();
            throw new Error("Compaction endpoint rejected request");
        }
        const result = record(await response.json());
        const reportedUsage = readOpenAIUsage(result?.usage);
        if (outputCap && (result?.service_tier === undefined || result.service_tier === "default"))
            usage = reportedUsage;
        const counted = result?.input_tokens;
        const inputUsed = typeof counted === "number" ? counted : reportedUsage?.input;
        const outputUsed = typeof counted === "number" ? 0 : reportedUsage?.output;
        if (inputUsed !== undefined && outputUsed !== undefined && Number.isSafeInteger(inputUsed) && inputUsed >= 0) {
            auxiliaryUsage.push({ operation: outputCap ? "compact" : "count", input: inputUsed, output: outputUsed,
                cached: reportedUsage?.cacheRead, cacheWrite: reportedUsage?.cacheWrite });
            if (outputCap)
                paidUnknown = false;
        }
        if (settle || batch) {
            if (inputUsed === undefined || outputUsed === undefined || !Number.isSafeInteger(inputUsed) || inputUsed < 0) {
                throw new Error("Compaction usage unavailable");
            }
            settle?.({ input: outputCap ? inputUsed : 0, output: outputUsed });
            if (inputUsed > inputCap || outputUsed > outputCap)
                throw new OpenAITurnBudgetExceeded();
        }
        return result;
    };
    const count = async (input, cap = Buffer.byteLength(JSON.stringify(input)) + 256) => {
        const result = await request("/responses/input_tokens", input, cap, 0);
        const n = result?.input_tokens;
        if (typeof n !== "number" || !Number.isSafeInteger(n) || n < 0)
            throw new Error("Invalid token count");
        return n;
    };
    const deadline = AbortSignal.any([signal, AbortSignal.timeout(12_000)]);
    try {
        let state = await history.load(model);
        if (state && (!Number.isSafeInteger(state.covered) || state.covered < (long && state.boundary ? 0 : 1) ||
            state.covered > pairs.length || historyDigest(pairs, state.covered) !== state.digest || !validCompactWindow(state)))
            state = undefined;
        reusable = state;
        const from = state?.covered ?? 0;
        let cut = pairs.length, tailBytes = 0;
        const turns = originalHistory(pairs);
        const pairTokens = long ? pairs.map((_, index) => countText(turns[2 * index].content) +
            countText(turns[2 * index + 1].content) + 32) : [];
        const firstImage = pairs.findIndex(pair => pair.imageUrl || pair.imageUrls?.length);
        const maxCut = firstImage < 0 ? pairs.length : firstImage;
        let tailTokens = 0;
        while (cut > from && (long ? cut > maxCut || pairs.length - cut < 10 || tailTokens < 12_000
            : cut === pairs.length || tailBytes < recentBytes)) {
            cut--;
            if (long)
                tailTokens += pairTokens[cut];
            else
                tailBytes += Buffer.byteLength(pairs[cut].message) + Buffer.byteLength(pairs[cut].reply);
        }
        let newlyCoveredTokens = pairTokens.slice(from, cut).reduce((sum, n) => sum + n, 0);
        // An already long room can overshoot the trigger. Bound the paid source by
        // that waterline and keep the extra original turns in the outgoing tail.
        while (long && cut > from && (state?.tokens ?? 0) + newlyCoveredTokens > historyThreshold) {
            cut--;
            newlyCoveredTokens -= pairTokens[cut];
            tailTokens += pairTokens[cut];
        }
        const uncovered = turns.slice(2 * from, 2 * cut).map(({ role, content }) => ({ role, content }));
        const bytes = Buffer.byteLength(JSON.stringify(uncovered));
        const sourceTokens = (state?.tokens ?? 0) + newlyCoveredTokens;
        const extras = tailTokens + fullContextOutsideHistory;
        const eligible = long ? sourceTokens + extras >= historyThreshold && (!state || newlyCoveredTokens >= historyThreshold / 2)
            : bytes >= historyThreshold;
        if (canCompact && cut > from && eligible && (!long || reserve)) {
            const source = [...(state?.items ?? []), ...uncovered];
            if (Buffer.byteLength(JSON.stringify(source)) <= (long ? historyReadBytes : maxWireBytes)) {
                const countCap = long ? Math.ceil(sourceTokens * 1.05) + 1024 : undefined;
                const stateCountCap = 24_000;
                if (countCap !== undefined) {
                    if (countCap + 512 > longContextCeiling)
                        throw new OpenAITurnBudgetExceeded();
                    reservedInput = countCap + 512;
                    batch = reserve?.(reservedInput, compactOutputAllowance, 3);
                    if (!batch)
                        throw new OpenAITurnBudgetExceeded();
                }
                before = await count(source, countCap);
                if (long ? before + extras >= historyThreshold && (!state || before - state.tokens >= historyThreshold / 2)
                    : before >= historyThreshold && (!state || before - state.tokens >= historyThreshold)) {
                    // The endpoint can add its own input overhead and offers no output cap.
                    const result = await request("/responses/compact", source, before + 512, compactOutputAllowance);
                    if (result?.object !== "response.compaction" || !validItems(result.output))
                        throw new Error("Invalid compaction output");
                    after = await count(result.output, long ? stateCountCap : undefined);
                    if (after > 0 && after < before && after <= maximumStateTokens) {
                        const next = { covered: cut, digest: historyDigest(pairs, cut), items: result.output, tokens: after };
                        if (!await history.save(model, next, deadline))
                            return;
                        state = next;
                        status = "compacted";
                    }
                    else
                        status = "no_gain";
                }
            }
            else
                status = "wire_limit";
        }
        signal.throwIfAborted();
        if (!state)
            return;
        const tail = turns.slice(2 * state.covered);
        if (status === "fallback")
            status = "reused";
        return { items: state.items, tokens: state.tokens, tail };
    }
    catch (error) {
        signal.throwIfAborted();
        status = deadline.aborted ? "timeout" : error instanceof OpenAITurnBudgetExceeded ? "budget_fallback" : "failed";
        if (reusable)
            return { items: reusable.items, tokens: reusable.tokens, tail: originalHistory(pairs.slice(reusable.covered)) };
    }
    finally {
        const paid = auxiliaryUsage.find(item => item.operation === "compact");
        const chargedMicros = paid ? charge(usage, rates) : 0;
        if (batch && !paidUnknown && chargedMicros !== undefined)
            batch({ input: paid?.input ?? 0, output: paid?.output ?? 0, requests: dispatched, chargedMicros });
        observe({ event: "chat_compaction", model, status, elapsedMs: Math.round(performance.now() - started), before, after, usage, auxiliaryUsage,
            ...(long && { waterline: historyThreshold, outsideHistoryEstimate: fullContextOutsideHistory, reservedInput,
                reservedOutput: reservedInput === undefined ? undefined : compactOutputAllowance,
                estimatedChargeUsd: paidUnknown || chargedMicros === undefined ? undefined : chargedMicros / 1_000_000 }) });
    }
}
