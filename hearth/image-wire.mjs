import { randomUUID } from "node:crypto";
// Serialize all normal fields with native JSON semantics. Isolate large, already
// validated ASCII data URIs so a non-ASCII caption cannot widen an entire album.
export function wireParts(body) {
    const marker = randomUUID();
    const images = [];
    const skeleton = JSON.stringify(body, (key, value) => {
        if (key === "image_url" && typeof value === "string" && value.length >= 256 * 1024 &&
            /^data:image\/(?:png|jpeg|webp);base64,[a-zA-Z0-9+/]+={0,2}$/.test(value) && !value.endsWith("\n")) {
            images.push(value);
            return marker;
        }
        return value;
    });
    if (!images.length)
        return [skeleton];
    const parts = skeleton.split(marker);
    if (parts.length !== images.length + 1)
        throw Error("image framing conflict");
    return parts.flatMap((part, i) => i < images.length ? [part, images[i]] : [part]);
}
export function responsesBody(payload) {
    const parts = wireParts(payload);
    const headers = { "Content-Type": "application/json", Accept: "text/event-stream" };
    if (parts.length === 1)
        return { headers, body: parts[0] };
    headers["Content-Length"] = String(parts.reduce((n, p) => n + Buffer.byteLength(p), 0));
    // Odd parts contain ASCII only. Never split UTF-16 text in even parts.
    let i = 0, offset = 0;
    const body = new ReadableStream({
        pull(controller) {
            if (i === parts.length)
                return controller.close();
            const value = parts[i];
            const end = i % 2 ? Math.min(value.length, offset + 65536) : value.length;
            controller.enqueue(Buffer.from(value.slice(offset, end)));
            offset = end;
            if (offset === value.length) {
                i++;
                offset = 0;
            }
        },
    });
    return { headers, body, duplex: "half" };
}
