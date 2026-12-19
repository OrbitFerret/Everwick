export function notionPageReader(token, request = fetch, parent) {
    if (!parent || !token.trim()) throw Error("missing integration");
    return async (permit, pointer, version)=>{
        const id = pointer.replaceAll("-", "").toLowerCase();
        const signal = AbortSignal.timeout(10000);
        const fail = ()=>{
            throw Error("page unavailable");
        };
        if (!/^[a-f0-9]{32}$/.test(id) || !Number.isFinite(Date.parse(version))) return fail();
        async function get(path, type) {
            const response = await request("https://api.notion.com/v1/pages/" + id + path, {
                headers: {
                    Authorization: "Bearer " + token,
                    "Notion-Version": "2026-12-01"
                },
                redirect: "error",
                cache: "no-store",
                signal
            });
            if (!response.ok) return fail();
            const row = await response.json();
            if (row.object !== type || row.id?.replaceAll("-", "").toLowerCase() !== id) return fail();
            return row;
        }
        async function check() {
            if (await permit(id, version) !== true) fail();
            const p = await get("", "page");
            if (p.parent?.type !== "page_id" || !/^[0-9a-f]{32}$/i.test(parent.replaceAll("-", "")) || p.parent.page_id?.replaceAll("-", "").toLowerCase() !== parent.replaceAll("-", "").toLowerCase()) fail();
            if (p.archived === true || p.in_trash !== false || Date.parse(p.last_edited_time) !== Date.parse(version)) fail();
        }
        try {
            await check();
            const page = await get("/markdown?markdown_version=v2&include_transcript=false", "page_markdown");
            if (page.truncated !== false || !Array.isArray(page.unknown_block_ids) || page.unknown_block_ids.length || page.warnings?.length || typeof page.markdown !== "string" || !page.markdown.trim() || /<(unknown|file|image|video|audio|transcript|synced_block|page|database)\b/i.test(page.markdown)) return fail();
            await check();
            return {
                pointer,
                version,
                body: page.markdown,
                complete: true
            };
        } catch  {
            return fail();
        }
    };
}
