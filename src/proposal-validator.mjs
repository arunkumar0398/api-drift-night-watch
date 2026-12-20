// Tokenize a bounded subset of JavaScript and compare with accepted module shapes.
const token = /\s+|[A-Za-z_$][\w$]*|\d+(?:\.\d+)?|'(?:123|INR)'|"(?:123|INR)"|!==|[{}(),:;]/gy;
function tokenize(source) {
  const result = [];
  let position = 0;
  while (position < source.length) {
    token.lastIndex = position;
    const match = token.exec(source);
    if (!match) return null;
    position = token.lastIndex;
    if (!/^\s/.test(match[0])) result.push(match[0].replace(/^"(123|INR)"$/, "'$1'"));
  }
  return result.join(' ');
}

export function validateProposal(text) {
  const rejected = () => { throw new Error('Tirion proposal rejected by the restricted fixture validator'); };
  if (typeof text !== 'string' || text.length > 2048) return rejected();
  let code = text.trim();
  if (code.startsWith('\x60\x60\x60')) {
    const lines = code.split('\n');
    if (!['\x60\x60\x60', '\x60\x60\x60js', '\x60\x60\x60javascript', '\x60\x60\x60mjs'].includes(lines.shift()) || lines.pop() !== '\x60\x60\x60') return rejected();
    code = lines.join('\n').trim();
  }
  const candidate = tokenize(code);
  if (candidate === null) return rejected();
  for (const braced of [false, true]) {
    for (const nullEnd of ['', ';']) {
      for (const comma of ['', ',']) {
        for (const returnEnd of ['', ';']) {
          for (const functionEnd of ['', ';']) {
            const statement = 'return null' + nullEnd;
            const condition = braced ? '{ ' + statement + ' }' : statement;
            const prefix = "export function getOrder(id) { if (id !== '123') " + condition;
            const tail = " return { id, totalAmount: 249.5, currency: 'INR'" + comma + ' }' + returnEnd + ' }' + functionEnd;
            if (candidate === tokenize(prefix + tail) || candidate === tokenize(prefix + ';' + tail)) return code + '\n';
          }
        }
      }
    }
  }
  return rejected();
}
