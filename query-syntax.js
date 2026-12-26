// SQL and PPL fragments on the landing page. Match strings first, including
// the partial literal under the caret. Never tokenize generated markup.
const keywords = new Set(('source search where fields stats eval sort head top rename dedup parse ' +
  'as by and or not in is like between select from group order asc desc limit having distinct ' +
  'join left right inner outer on with union all case when then else end system resume lake indexer').split(' '));
const queryToken = /'(?:''|\\.|[^'\\\n])*'?|"(?:""|\\.|[^"\\\n])*"?|--[^\n]*|\/\*[\s\S]*?(?:\*\/|$)|[a-z_]\w*(?:\.[a-z_]\w*)*|\b\d+(?:\.\d+)?\b|<>|[!<>]=|[|&<>=*+/-]/gi;
const escape = s => s.replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]);
const token = (type, text) => `<span class="t-${type}">${escape(text)}</span>`;

export function queryHTML(text) {
  return text.replace(queryToken, (word, index) => {
    if (/^['"]/.test(word)) return token('s', word);
    if (word.startsWith('--') || word.startsWith('/*')) return token('comment', word);
    if (/^(?:\d|true$|false$|null$)/i.test(word)) return token('n', word);
    if (!/^[a-z_]/i.test(word)) return token('op', word);
    if (keywords.has(word.toLowerCase())) return token('k', word);
    if (/^\s*\(/.test(text.slice(index + word.length))) return token('f', word);
    return escape(word);
  });
}

// In the demo commands, the final shell argument is the quoted SQL or PPL.
// Highlight its contents as a query, keeping paths and flags in shell syntax.
export function commandHTML(text) {
  // A quoted --file glob is a shell argument, even while it is being typed.
  const glob = text.match(/--file\s+'[^']*'?/);
  const from = glob ? glob.index + glob[0].length : 0;
  const offset = text.slice(from).search(/['"]/);
  const quote = offset < 0 ? -1 : from + offset;
  const shell = quote < 0 ? text : text.slice(0, quote);
  let html = shell.replace(/\b(?:lynxdb|curl|tar)\b|--?[\w-]+|'[^']*'?|(?:https?:\/\/|s3:\/\/|\.\/)[^\s]+|\b\d+(?:gb)?\b|[|&<>]/gi, word => {
    if (/^(lynxdb|curl|tar)$/.test(word)) return token('c', word);
    if (word === '|') return token('op', word);
    if (word.startsWith('-')) return token('d', word);
    if (/^\d/.test(word)) return token('n', word);
    if (word.startsWith("'") || word.includes('/')) return token('s', word);
    return escape(word);
  });
  if (quote >= 0) {
    const delimiter = text[quote];
    const closed = text.length > quote + 1 && text.endsWith(delimiter);
    html += delimiter + queryHTML(text.slice(quote + 1, closed ? -1 : undefined)) + (closed ? delimiter : '');
  }
  return html.replaceAll('\n', '\n<span class="t-d">&gt; </span>');
}
