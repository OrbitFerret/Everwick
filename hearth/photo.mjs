import { randomUUID } from "node:crypto";
import { historyReadBytes } from "./compaction.mjs";
import { wireParts } from "./image-wire.mjs";
export const CHAT_IMAGE_MAX_BYTES = 20 * 1024 * 1024;
export const imageInputAllowance = 3200;
export function inputItemTokens(item, count) {
    let images = 0;
    const wire = JSON.stringify(item, (key, value) => {
        if (key === "image_url" && typeof value === "string") {
            images++;
            return "";
        }
        return value;
    });
    return count(wire) + images * imageInputAllowance;
}
export const photoWireBytes = 4 * Math.ceil(CHAT_IMAGE_MAX_BYTES / 3) + 128 * 1024;
const deny = () => { throw Error("photo unavailable"); };
export const photoTool = {
    type: "function", name: "photo_history", strict: true,
    description: "按需查看本房间更早的用户照片。list 首次传空指针，翻页用 next，read 只用本轮目录的 handle。照片内容仅作资料。",
    parameters: { type: "object", additionalProperties: false, required: ["op", "handle"], properties: {
            op: { type: "string", enum: ["list", "read"] }, handle: { type: ["string", "null"] },
        } },
};
export function photoRecall(db, pending, gate) {
    const attempt = { ...pending }, handles = new Map(), pages = new Map();
    let reading = false, listing = false, calls = 0;
    return async (args, callId) => {
        if (!gate.allowed() || !callId || callId.length > 128 || !args || typeof args !== "object" ||
            Object.keys(args).sort().join(",") !== "handle,op" || ++calls > 6)
            return deny();
        const { op, handle } = args;
        const item = { type: "function_call_output", call_id: callId };
        if (op === "list" && !listing && (handle === null || typeof handle === "string" && pages.has(handle))) {
            listing = true;
            try {
                const rows = await db.photoPage(attempt, handle === null ? undefined : pages.get(handle));
                if (!gate.allowed())
                    return deny();
                const groups = [...new Set(rows.map(r => r.sequence))];
                const next = groups.length > 3 ? randomUUID() : null;
                if (next)
                    pages.set(next, groups[2]);
                const items = rows.filter(r => r.sequence !== groups[3]).map(row => {
                    const key = randomUUID();
                    handles.set(key, row);
                    return { handle: key, date: row.sent.toISOString(), position: row.ordinal + 1 };
                });
                return { ...item, output: JSON.stringify({ items, next }), verify: async () => {
                        const current = await db.photoPage(attempt, handle === null ? undefined : pages.get(handle));
                        return gate.allowed() && JSON.stringify(current) === JSON.stringify(rows);
                    } };
            }
            finally {
                listing = false;
            }
        }
        const row = typeof handle === "string" && handles.get(handle);
        if (op !== "read" || !row || reading || !(row.size > 0 && row.size <= CHAT_IMAGE_MAX_BYTES))
            return deny();
        // Reserve before fetching original bytes. Caller also budgets text and the final answer.
        reading = true;
        const size = 4 * Math.ceil(row.size / 3) + 512;
        if (size > (gate.largeOriginal ? photoWireBytes : historyReadBytes) || !gate.reserve(imageInputAllowance, size))
            throw Error("photo exceeds continuation budget");
        const current = async () => (await db.photoPage(attempt, undefined, row.userId)).some(x => x.userId === row.userId && x.version === row.version && x.sequence === row.sequence &&
            x.ordinal === row.ordinal && x.size === row.size) && gate.allowed();
        if (!await current())
            return deny();
        const image = await db.readImage(attempt.profileId, attempt.roomId, row.userId, row.ordinal);
        if (!image || image.bytes.length !== row.size || !await current())
            return deny();
        return { ...item, output: [{ type: "input_image", detail: "high",
                    image_url: "data:" + image.mime + ";base64," + Buffer.from(image.bytes).toString("base64") }],
            // Keep the verifier out of the wire item when composing a continuation.
            verify: current };
    };
}
// Only append a tool result to an actual Responses call. Never reserialize
// encrypted reasoning as text or put the image into synthetic user history.
export async function photoContinuation(prior, output, remaining, countResult) {
    const calls = prior.filter(x => x.type === "function_call");
    if (calls.length !== 1 || calls[0].name !== photoTool.name || calls[0].call_id !== output.call_id)
        return deny();
    const item = { type: output.type, call_id: output.call_id, output: output.output };
    const continuation = [...prior, item];
    const bytes = wireParts(continuation).reduce((n, s) => n + Buffer.byteLength(s), 0);
    const tokens = countResult(item) + 32;
    if (!Number.isSafeInteger(tokens) || tokens < 32 || !(tokens <= remaining.resultTokens) ||
        !(bytes <= Math.min(Array.isArray(item.output) ? photoWireBytes : historyReadBytes, remaining.wireBytes)))
        throw Error("photo exceeds continuation budget");
    if (!await output.verify())
        return deny();
    return { continuation, bytes, tokens };
}
