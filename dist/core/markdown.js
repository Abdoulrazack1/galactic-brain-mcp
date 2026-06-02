// ── Escaping / slugs ─────────────────────────────────────────
export function escapeMd(s) {
    return String(s ?? '')
        .replace(/\r?\n/g, ' ')
        .replace(/\s+/g, ' ')
        .replace(/\|/g, '\\|')
        .trim();
}
export function slug(title) {
    const s = String(title ?? '')
        .toLowerCase()
        .normalize('NFD').replace(/[̀-ͯ]/g, '')
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '')
        .slice(0, 60);
    return s.length > 0 ? s : `note-${Date.now().toString(36)}`;
}
// ── Frontmatter ──────────────────────────────────────────────
export function parseFrontmatter(content) {
    if (!content.startsWith('---\n'))
        return { fm: {}, body: content };
    const lines = content.split('\n');
    let endIdx = -1;
    for (let i = 1; i < lines.length; i++) {
        if (lines[i] === '---') {
            endIdx = i;
            break;
        }
    }
    if (endIdx === -1)
        return { fm: {}, body: content };
    const fm = {};
    for (let i = 1; i < endIdx; i++) {
        const m = lines[i].match(/^([a-zA-Z_][a-zA-Z0-9_-]*):\s*(.*)$/);
        if (!m)
            continue;
        let val = m[2].trim();
        if (val.startsWith('[') && val.endsWith(']')) {
            val = val.slice(1, -1).split(',').map(s => s.trim().replace(/^["']|["']$/g, '')).filter(Boolean);
        }
        else if (val.startsWith('"') && val.endsWith('"')) {
            val = val.slice(1, -1);
        }
        fm[m[1]] = val;
    }
    const body = lines.slice(endIdx + 1).join('\n');
    return { fm, body };
}
export function buildFrontmatter(fm) {
    const lines = ['---'];
    for (const [k, v] of Object.entries(fm)) {
        if (v == null)
            continue;
        if (Array.isArray(v)) {
            lines.push(`${k}: [${v.map(s => JSON.stringify(s)).join(', ')}]`);
        }
        else if (typeof v === 'string' && /[:#"'\[\]]/.test(v)) {
            lines.push(`${k}: ${JSON.stringify(v)}`);
        }
        else {
            lines.push(`${k}: ${v}`);
        }
    }
    lines.push('---');
    return lines.join('\n') + '\n';
}
// ── Section splitting (## headings, big sections chunked) ─────
export function splitNote(content) {
    const lines = content.split('\n');
    const chunks = [];
    let currentHeading = '_intro';
    let currentBody = [];
    for (const line of lines) {
        const m = line.match(/^##\s+(.*)/);
        if (m) {
            if (currentBody.length > 0)
                chunks.push({ heading: currentHeading, body: currentBody.join('\n').trim() });
            currentHeading = m[1].trim();
            currentBody = [];
        }
        else {
            currentBody.push(line);
        }
    }
    if (currentBody.length > 0)
        chunks.push({ heading: currentHeading, body: currentBody.join('\n').trim() });
    const out = [];
    for (const c of chunks) {
        if (c.body.length <= 1500) {
            out.push(c);
            continue;
        }
        const paras = c.body.split(/\n\n+/);
        let buf = [], len = 0;
        for (const p of paras) {
            if (len + p.length > 1200 && buf.length > 0) {
                out.push({ heading: c.heading, body: buf.join('\n\n') });
                buf = [];
                len = 0;
            }
            buf.push(p);
            len += p.length;
        }
        if (buf.length > 0)
            out.push({ heading: c.heading, body: buf.join('\n\n') });
    }
    return out;
}
// ── Tokenizer (shared by search + reasoning tools) ───────────
const STOP = new Set([
    'le', 'la', 'les', 'de', 'des', 'un', 'une', 'et', 'ou', 'à', 'en', 'dans', 'sur', 'pour',
    'avec', 'par', 'que', 'qui', 'est', 'ce', 'cette', 'ces', 'mes', 'mon', 'ma', 'tu', 'je',
    'il', 'elle', 'nous', 'vous', 'ils', 'elles', 'the', 'an', 'of', 'to', 'in', 'for', 'on',
    'with', 'as', 'at', 'by', 'this', 'that', 'is', 'are', 'was', 'were', 'be', 'been',
]);
export function tokenize(s) {
    return s.toLowerCase()
        .replace(/[^\p{L}\p{N}_\-+#]+/gu, ' ')
        .split(/\s+/)
        .filter(w => w.length >= 1 && !STOP.has(w));
}
// ── Token-budget helpers (compact mode) ──────────────────────
export function capTokens(text, maxChars) {
    if (!text || text.length <= maxChars)
        return text;
    const slice = text.slice(0, maxChars);
    const lastEnd = Math.max(slice.lastIndexOf('. '), slice.lastIndexOf('! '), slice.lastIndexOf('? '), slice.lastIndexOf('\n\n'));
    return (lastEnd > maxChars * 0.6 ? slice.slice(0, lastEnd + 1) : slice) + ' …';
}
export function compact(md) {
    return md
        .replace(/^#+\s+/gm, '§ ')
        .replace(/\n{3,}/g, '\n\n')
        .replace(/^[\s\-\*]+/gm, '· ')
        .trim();
}
