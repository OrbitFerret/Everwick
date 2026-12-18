const segmenter = new Intl.Segmenter("zh", { granularity: "word" });
const stopWords = new Set(["the", "and", "for", "what", "was", "about", "please", "我们", "你们", "什么", "关于", "一下", "记得", "上次", "当时", "时候", "那个", "这个", "之前",
    "原文", "全文", "逐字", "原话", "看看", "给我", "现在", "知道"]);
function normalized(text) {
    return text.normalize("NFKC").toLowerCase().trim().replace(/\s+/gu, " ");
}
function keywords(text) {
    const words = new Set();
    let previousSingleHan = "";
    for (const { segment, isWordLike } of segmenter.segment(normalized(text))) {
        if (isWordLike && segment.length >= 2 && !stopWords.has(segment))
            words.add(segment);
        const singleHan = isWordLike && /^\p{Script=Han}$/u.test(segment) ? segment : "";
        if (singleHan && singleHan === previousSingleHan)
            words.add(singleHan + singleHan);
        previousSingleHan = singleHan;
    }
    return words;
}
export function recallTerms(query) {
    return [...keywords(query.slice(0, 512))].slice(0, 16);
}
const sentences = new Intl.Segmenter("zh", { granularity: "sentence" });
const sameText = (value) => value.normalize("NFKC").toLowerCase().replace(/[\s\p{P}]+/gu, "");
export function projectEvidenceWindow(row, queries, history, purpose) {
    const terms = [...new Set(queries.flatMap(recallTerms).map(sameText).filter(term => term.length >= 2))];
    const visibleHistory = history.filter(message => message.handoffUserExcerpt === undefined)
        .slice(-8).map(message => sameText(message.content));
    const spans = [...sentences.segment(row.text)];
    const candidates = spans.flatMap(({ index, segment }, ordinal) => {
        const text = segment.trim();
        if ((row.sourceTruncated && ordinal === spans.length - 1) || !text || text.length > 240 ||
            Buffer.byteLength(text) > 420)
            return [];
        const normalized = sameText(text);
        if (!normalized || visibleHistory.some(turn => turn.includes(normalized)))
            return [];
        const matches = terms.filter(term => normalized.includes(term));
        const score = matches.reduce((sum, term) => sum + term.length, 0);
        const start = index + segment.indexOf(text);
        // A short, complete single-sentence result can rely on the Gate's semantic match.
        if (!score && (row.sourceTruncated || spans.length !== 1))
            return [];
        return [{ ordinal, text, start, end: start + text.length, score }];
    }).sort((a, b) => b.score - a.score || a.ordinal - b.ordinal);
    const best = candidates[0];
    if (!best)
        return;
    // Keep the immediately following sentence on the same line when it fits, including corrections and qualifications.
    const next = spans[best.ordinal + 1];
    const extended = next && !(row.sourceTruncated && best.ordinal + 1 === spans.length - 1)
        ? row.text.slice(best.start, next.index + next.segment.trimEnd().length) : "";
    const text = extended && !/[\r\n]/u.test(extended) && extended.length <= 240 && Buffer.byteLength(extended) <= 420
        ? extended : best.text;
    const start = row.sourceRange ? row.sourceRange.start + [...row.text.slice(0, best.start)].length : undefined;
    return { ...row, fullOriginal: undefined, text, sourceTruncated: row.sourceTruncated || text !== row.text,
        ...(row.sourceRange && start !== undefined ? { sourceRange: { ...row.sourceRange, start, end: start + [...text].length } } : {}),
        window: { ordinal: best.ordinal, start: best.start, end: best.start + text.length, purpose } };
}
