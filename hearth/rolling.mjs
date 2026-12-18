import { createHash } from "node:crypto";
import { wireParts } from "./image-wire.mjs";
import { record } from "./usage.mjs";
export function createRolling(previous) {
    return ({ roomId, mode, input, labels, pairVersions, instructions, referenceVersions, tools }) => {
        const anchor = labels.indexOf("anchor");
        if (mode === "off" || labels.includes("compaction") || !instructions || anchor !== 1 || labels[0] !== "bootstrap" ||
            input.length !== labels.length || pairVersions.length !== labels.length)
            return;
        const prefix = createHash("sha256").update(JSON.stringify([instructions, referenceVersions, tools]));
        const anchors = [];
        for (let index = 0; index < labels.length; index++) {
            const label = labels[index];
            if (label !== "bootstrap" && label !== "anchor" && label !== "history")
                break;
            const message = record(input[index]);
            for (const part of wireParts([label, input[index], pairVersions[index]]))
                prefix.update(part);
            if (label !== "history")
                continue;
            // A historical user anchor is eligible only with its completed assistant from the same scoped pair.
            if (!pairVersions[index])
                break;
            if (message?.role === "assistant") {
                if (labels[index - 1] !== "history" || record(input[index - 1])?.role !== "user" ||
                    pairVersions[index] !== pairVersions[index - 1] || typeof message.content !== "string" || !message.content.trim())
                    break;
                continue;
            }
            const reply = record(input[index + 1]);
            if (message?.role !== "user" || labels[index + 1] !== "history" || reply?.role !== "assistant" ||
                typeof reply.content !== "string" || !reply.content.trim() || pairVersions[index] !== pairVersions[index + 1])
                break;
            if (typeof message.content === "string" && message.content.trim())
                anchors.push({ index, prefix: prefix.copy().digest("hex") });
            else if (!Array.isArray(message.content) || !message.content.some(block => record(block)?.type === "input_image"))
                break;
        }
        const rolling = mode.startsWith("rolling-");
        const next = rolling ? anchors.at(-1) : undefined;
        const prior = rolling && previous?.roomId === roomId ? anchors.find(anchor => anchor.prefix === previous?.prefix) : undefined;
        const positions = new Set([anchor, prior?.index, next?.index]);
        const marked = input.map((item, index) => {
            const message = record(item);
            if (!positions.has(index) || message?.role !== "user" || typeof message.content !== "string" || !message.content.trim())
                return item;
            return { ...message, content: [{ type: "input_text", text: message.content, prompt_cache_breakpoint: { mode: "explicit" } }] };
        });
        if (marked[anchor] === input[anchor])
            return;
        return { input: marked, options: { prompt_cache_options: { mode: mode === "rolling-explicit" ? "explicit" : "implicit", ttl: "30m" } },
            confirm: () => { return next && { roomId, prefix: next.prefix }; } };
    };
}
