/*!
 * MarkdownLint —— 轻量级 Markdown 语法检查与格式修复
 * 供「吉光片语」使用：粘贴到输入框时自动检查并修复，也可手动触发。
 * 设计原则：只做“可逆、可解释”的修复；判断不了的语法只提醒、不擅自改。
 */
(function (global) {
    'use strict';

    const PH = '\u0001';
    const FENCE_RE = /^\s{0,3}(`{3,}|~{3,})(.*)$/;
    const HEADING_RE = /^( {0,3})(#{1,6})(?!#)(.*)$/;
    const TABLE_DELIM_RE = /^\s*\|?\s*:?-{1,}:?\s*(\|\s*:?-{1,}:?\s*)*\|?\s*$/;
    const MD_HINT_RE = /(^|\n)\s{0,3}(#{1,6}\S|`{3,}|~{3,}|>\S|[-*+][^\s\d]|\d{1,9}[.)][^\s\d]|\|)|(\*\*[^\s*]|__[^\s_]|\[[^\]]*\]\()/;

    function looksLikeMarkdown(text) {
        return typeof text === 'string' && MD_HINT_RE.test(text);
    }

    // 行内代码先替换成占位符，避免加粗/链接等规则误伤
    function maskInlineCode(line) {
        const store = [];
        let out = '';
        let i = 0;
        while (i < line.length) {
            if (line[i] === '`') {
                let j = i;
                while (j < line.length && line[j] === '`') j += 1;
                const ticks = line.slice(i, j);
                const close = line.indexOf(ticks, j);
                if (close !== -1) {
                    out += PH + store.length + PH;
                    store.push(line.slice(i, close + ticks.length));
                    i = close + ticks.length;
                    continue;
                }
                out += ticks;
                i = j;
                continue;
            }
            out += line[i];
            i += 1;
        }
        return {
            masked: out,
            restore(value) {
                const re = new RegExp(PH + '(\\d+)' + PH, 'g');
                return value.replace(re, (m, n) => (store[Number(n)] === undefined ? m : store[Number(n)]));
            }
        };
    }

    // 拆分表格行（尊重 \| 转义），保留单元格内容
    function splitCells(line) {
        let s = line.trim();
        if (s.startsWith('|')) s = s.slice(1);
        if (s.endsWith('|') && !s.endsWith('\\|')) s = s.slice(0, -1);
        const cells = [];
        let cur = '';
        let escaped = false;
        for (const ch of s) {
            if (escaped) {
                cur += ch;
                escaped = false;
                continue;
            }
            if (ch === '\\') {
                cur += ch;
                escaped = true;
                continue;
            }
            if (ch === '|') {
                cells.push(cur);
                cur = '';
                continue;
            }
            cur += ch;
        }
        cells.push(cur);
        return cells.map((c) => c.trim());
    }

    function normalizeDelimiterCell(cell) {
        const left = cell.startsWith(':');
        const right = cell.endsWith(':');
        if (left && right) return ':---:';
        if (right) return '---:';
        if (left) return ':---';
        return '---';
    }

    function repair(text, options) {
        const opts = options || {};
        const boldFixer = typeof opts.boldFixer === 'function' ? opts.boldFixer : null;
        const issues = [];
        const push = (status, rule, line, message) => issues.push({ status, rule, line, message });

        const source = typeof text === 'string' ? text : '';
        const eol = source.indexOf('\r\n') !== -1 ? '\r\n' : '\n';
        let rows = source.replace(/\r\n?/g, '\n').split('\n').map((t) => ({ text: t, code: false }));

        // ---------- 1. 标记围栏代码块 ----------
        let fenceOpen = -1;
        let fenceChar = '';
        let fenceOpenText = '';
        for (let i = 0; i < rows.length; i += 1) {
            const m = rows[i].text.match(FENCE_RE);
            if (fenceOpen === -1 && m) {
                fenceOpen = i;
                fenceChar = m[1][0];
                fenceOpenText = m[1];
                rows[i].code = true;
                continue;
            }
            if (fenceOpen !== -1) {
                rows[i].code = true;
                if (m && m[1][0] === fenceChar && !m[2].trim()) fenceOpen = -1;
            }
        }

        // ---------- 2. 逐行规则 ----------
        for (let i = 0; i < rows.length; i += 1) {
            if (rows[i].code) continue;
            const lineNo = i + 1;
            const original = rows[i].text;
            const mask = maskInlineCode(original);
            let line = mask.masked;

            // 2.1 行尾空白（保留 2 个空格构成的硬换行）
            const trailing = line.match(/[ \t]+$/);
            if (trailing) {
                const tail = trailing[0];
                if (!line.trim()) {
                    line = '';
                    push('fixed', 'trailing-space', lineNo, '空行里残留了空格');
                } else if (tail.indexOf('\t') !== -1 || tail.length === 1) {
                    line = line.replace(/[ \t]+$/, '');
                    push('fixed', 'trailing-space', lineNo, '行尾多余空白');
                } else if (tail.length > 2) {
                    line = line.replace(/[ \t]+$/, '  ');
                    push('fixed', 'trailing-space', lineNo, '行尾空白压缩为 2 个（保留硬换行）');
                }
            }

            // 2.2 标题：# 与标题文字之间缺空格 / 多余的闭合 #
            const h = line.match(HEADING_RE);
            if (h) {
                const indent = h[1];
                const hashes = h[2];
                let rest = h[3];
                // 只有段首（文档开头或空行之后）的 # 才当成标题，避免把行内 #话题 改成标题
                const prevRow = i > 0 ? rows[i - 1] : null;
                const atBlockStart = !prevRow || prevRow.code || prevRow.text.trim() === '';
                if (rest && !/^\s/.test(rest)) {
                    // 单个 # 只认段首，避免把行内 #话题 误改成标题；## 及以上基本不会误判
                    if ((atBlockStart || hashes.length > 1) && !/\d/.test(rest[0])) {
                        rest = ' ' + rest;
                        push('fixed', 'heading-space', lineNo, '标题 ' + hashes + ' 后缺少空格');
                    }
                } else if (!rest.trim() && atBlockStart) {
                    push('warn', 'heading-empty', lineNo, '标题只有 # 没有文字');
                }
                if (/\s#+\s*$/.test(rest)) {
                    rest = rest.replace(/\s+#+\s*$/, '');
                    push('fixed', 'heading-close', lineNo, '标题末尾多余的闭合 #');
                }
                line = indent + hashes + rest.replace(/\s+$/, '');
            }

            // 2.3 无序列表：-、*、+ 后缺空格
            const ul = line.match(/^(\s*)([-+*])(?=\S)(.*)$/);
            if (ul) {
                const marker = ul[2];
                const rest = ul[3];
                const nextChar = rest[0];
                const isRule = /^[-*_]{3,}\s*$/.test(line.trim());
                const isEmphasis = marker === '*' && /^\*[^*\s][^*]*\*/.test(line.trim());
                const badNext = /[*=\-+]/.test(nextChar) || /\d/.test(nextChar);
                if (!isRule && !isEmphasis && !badNext) {
                    line = ul[1] + marker + ' ' + rest;
                    push('fixed', 'list-space', lineNo, '列表标记 ' + marker + ' 后缺少空格');
                }
            }

            // 2.4 有序列表：1. 1) 后缺空格
            const ol = line.match(/^(\s*)(\d{1,9})([.)])(?=\S)(.*)$/);
            if (ol && !/\d/.test(ol[4][0])) {
                line = ol[1] + ol[2] + ol[3] + ' ' + ol[4];
                push('fixed', 'list-space', lineNo, '有序列表标记后缺少空格');
            }

            // 2.5 引用：> 后缺空格
            const quote = line.match(/^(\s*)(>+)(?=\S)(.*)$/);
            if (quote && quote[3][0] !== '>') {
                line = quote[1] + quote[2] + ' ' + quote[3];
                push('fixed', 'quote-space', lineNo, '引用符号 > 后缺少空格');
            }

            // 2.6 链接：中括号与圆括号之间多空格 / URL 两侧空格
            if (/\]\s+\(/.test(line)) {
                const fixed = line.replace(/(!?)\[([^\]]*)\]\s+\(/g, '$1[$2](');
                if (fixed !== line) {
                    line = fixed;
                    push('fixed', 'link-space', lineNo, '链接文字与括号之间多了空格');
                }
            }
            if (/\]\(\s|\s\)/.test(line)) {
                const fixed = line.replace(/(!?\[[^\]]*\]\()\s*([^)]*?)\s*\)/g, (m, head, body) => head + body.trim() + ')');
                if (fixed !== line) {
                    line = fixed;
                    push('fixed', 'link-space', lineNo, '链接地址两侧多余空格');
                }
            }

            // 2.7 加粗标记成对检查（只提醒，不自动补）
            const noEscape = line.replace(/\\\*/g, '');
            const boldCount = (noEscape.match(/\*\*/g) || []).length;
            if (boldCount % 2 === 1) {
                push('warn', 'bold-unclosed', lineNo, '加粗标记 ** 可能未闭合');
            }

            // 2.8 加粗边界与波浪号微调（复用原有 formatMarkdown 规则）
            if (boldFixer) {
                const fixed = boldFixer(line);
                if (fixed !== line) {
                    line = fixed;
                    push('fixed', 'bold-spacing', lineNo, '加粗边界或波浪号已规范化');
                }
            }

            rows[i].text = mask.restore(line);
        }

        // ---------- 3. 标题前后空行 ----------
        const isHeadingRow = (row) => !!row && !row.code && /^ {0,3}#{1,6}(\s|$)/.test(row.text) && row.text.trim() !== '';
        let staged = [];
        for (let i = 0; i < rows.length; i += 1) {
            const row = rows[i];
            if (isHeadingRow(row)) {
                const prev = staged[staged.length - 1];
                if (prev && prev.text.trim() !== '' && !isHeadingRow(prev) && !prev.code) {
                    staged.push({ text: '', code: false });
                    push('fixed', 'heading-blank', i + 1, '标题前缺少空行');
                }
                staged.push(row);
                const next = rows[i + 1];
                if (next && next.text.trim() !== '' && !isHeadingRow(next) && !next.code) {
                    staged.push({ text: '', code: false });
                    push('fixed', 'heading-blank', i + 1, '标题后缺少空行');
                }
                continue;
            }
            staged.push(row);
        }
        rows = staged;

        // ---------- 4. 表格：分隔行列数、缺列补齐 ----------
        for (let i = 0; i < rows.length - 1; i += 1) {
            if (rows[i].code) continue;
            const delim = rows[i + 1];
            if (!delim || delim.code) continue;
            if (rows[i].text.indexOf('|') === -1) continue;
            if (!TABLE_DELIM_RE.test(delim.text) || delim.text.indexOf('-') === -1) continue;

            const header = splitCells(rows[i].text);
            const delims = splitCells(delim.text);
            if (delims.length !== header.length) {
                const built = [];
                for (let k = 0; k < header.length; k += 1) {
                    built.push(delims[k] ? normalizeDelimiterCell(delims[k]) : '---');
                }
                delim.text = '| ' + built.join(' | ') + ' |';
                push('fixed', 'table-delimiter', i + 2, '表格分隔行列数与表头不一致（已对齐为 ' + header.length + ' 列）');
            }

            let k = i + 2;
            while (k < rows.length) {
                const row = rows[k];
                if (row.code || row.text.trim() === '' || row.text.indexOf('|') === -1) break;
                const cells = splitCells(row.text);
                if (cells.length < header.length) {
                    while (cells.length < header.length) cells.push('');
                    row.text = '| ' + cells.join(' | ') + ' |';
                    push('fixed', 'table-cell', k + 1, '表格行缺少单元格（已按表头补齐）');
                } else if (cells.length > header.length) {
                    push('warn', 'table-cell', k + 1, '表格行的单元格多于表头，可能有残留的 |');
                }
                k += 1;
            }
        }

        // ---------- 5. 表格前后空行 ----------
        const isTableStart = (idx) => {
            const row = rows[idx];
            const next = rows[idx + 1];
            return !!row && !!next && !row.code && !next.code
                && row.text.indexOf('|') !== -1
                && TABLE_DELIM_RE.test(next.text)
                && next.text.indexOf('-') !== -1;
        };
        staged = [];
        for (let i = 0; i < rows.length; i += 1) {
            const row = rows[i];
            if (isTableStart(i)) {
                const prev = staged[staged.length - 1];
                if (prev && prev.text.trim() !== '' && !prev.code) {
                    staged.push({ text: '', code: false });
                    push('fixed', 'table-blank', i + 1, '表格前缺少空行');
                }
                // 整张表搬过去
                let j = i;
                while (j < rows.length && !rows[j].code && rows[j].text.trim() !== '' && rows[j].text.indexOf('|') !== -1) {
                    staged.push(rows[j]);
                    j += 1;
                }
                const next = rows[j];
                if (next && next.text.trim() !== '' && !next.code && !isHeadingRow(next)) {
                    staged.push({ text: '', code: false });
                    push('fixed', 'table-blank', j, '表格后缺少空行');
                }
                i = j - 1;
                continue;
            }
            staged.push(row);
        }
        rows = staged;

        // ---------- 6. 连续空行压缩 & 文档首尾空行 ----------
        const compact = [];
        let blankRun = 0;
        let blankReported = false;
        for (const row of rows) {
            if (!row.code && row.text.trim() === '') {
                blankRun += 1;
                if (blankRun > 1) {
                    if (!blankReported) {
                        push('fixed', 'blank-lines', compact.length + 1, '多个连续空行已合并为一个');
                        blankReported = true;
                    }
                    continue;
                }
                compact.push({ text: '', code: false });
                continue;
            }
            blankRun = 0;
            compact.push(row);
        }
        while (compact.length && compact[0].text.trim() === '' && !compact[0].code) compact.shift();
        while (compact.length && compact[compact.length - 1].text.trim() === '' && !compact[compact.length - 1].code) compact.pop();
        rows = compact;

        // ---------- 7. 未闭合的代码围栏 ----------
        if (fenceOpen !== -1) {
            while (rows.length && rows[rows.length - 1].text.trim() === '') rows.pop();
            rows.push({ text: fenceOpenText || '```', code: true });
            push('fixed', 'fence-unclosed', fenceOpen + 1, '代码块缺少结束围栏（已在文末补上）');
        }

        const result = rows.map((row) => row.text).join(eol);
        const fixedCount = issues.filter((it) => it.status === 'fixed').length;
        const warnCount = issues.filter((it) => it.status === 'warn').length;

        return {
            text: result,
            issues,
            fixedCount,
            warnCount,
            changed: result !== source
        };
    }

    const api = { repair, looksLikeMarkdown, version: '1.0.0' };
    global.MarkdownLint = api;
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
}(typeof window !== 'undefined' ? window : globalThis));
