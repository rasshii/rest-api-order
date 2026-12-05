/*
 * リクエストの Accept が application/json を受け入れるかの判定 (docs/api-design/representation.md のメディアタイプの節)。
 * ライブラリ (@fastify/accepts が使う accepts と negotiator) は、Accept: application/json; charset=utf-8 を受け入れず、
 * 「q のほかのパラメータは見ない」決まりと食い違うので、決まりのとおりに書く。
 */

/** RFC 9110 の token。type と subtype とパラメータの名前に使う。 */
const token = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;
/** q の値のうち 0 と読めるもの (RFC 9110 12.4.2 の qvalue の 0 の形)。ほかの値は 0 でないものとして扱う。 */
const zero = /^0(\.0{0,3})?$/;
/** application/json に当たるメディア範囲と、その具体度。大きいほど具体的。 */
const specificity: Readonly<Record<string, number>> = { 'application/json': 3, 'application/*': 2, '*/*': 1 };

/**
 * 引用符の外の delimiter で分ける。要素の区切り (,) とパラメータの区切り (;) の両方に使う。
 * 引用符の中の \ と次の 1 文字 (RFC 9110 5.6.4 の quoted-pair) は、引用の終わりとして数えない。
 */
function split(value: string, delimiter: string): string[] {
  const result: string[] = [];
  let current = '';
  let quoted = false;
  let escaped = false;
  for (const char of value) {
    if (escaped) {
      escaped = false;
    } else if (quoted && char === '\\') {
      escaped = true;
    } else if (char === '"') {
      quoted = !quoted;
    } else if (char === delimiter && !quoted) {
      result.push(current);
      current = '';
      continue;
    }
    current += char;
  }
  result.push(current);
  return result;
}

/** 要素を、application/json に当たる範囲の具体度と、q が 0 かにする。読めない要素と当たらない要素は undefined。 */
function range(element: string): { specificity: number; rejects: boolean } | undefined {
  const [mediaRange, ...parameters] = split(element, ';').map((part) => part.trim());
  const [type, subtype, ...rest] = (mediaRange ?? '').split('/');
  if (type === undefined || subtype === undefined || rest.length > 0 || !token.test(type) || !token.test(subtype)) return undefined;
  const level = specificity[`${type}/${subtype}`.toLowerCase()];
  if (level === undefined) return undefined;
  const q = parameters.map((parameter) => /^([^=]+)=(.*)$/.exec(parameter)).find((match) => match !== null && match[1].trim().toLowerCase() === 'q');
  return { specificity: level, rejects: q !== undefined && q !== null && zero.test(q[2].trim()) };
}

/**
 * Accept が application/json を受け入れるか。Accept が無ければ受け入れる。
 * 当たる範囲のうち最も具体的なものの q で決め、同じ具体度の範囲が 2 つ以上あれば、受け入れる側 (最も大きい q) を取る。
 * 当たる範囲が無ければ (読めない値と空の値を含む)、受け入れない。
 */
export function acceptsJson(accept: string | undefined): boolean {
  if (accept === undefined) return true;
  const ranges = split(accept, ',').flatMap((element) => range(element) ?? []);
  if (ranges.length === 0) return false;
  const highest = Math.max(...ranges.map((r) => r.specificity));
  return ranges.some((r) => r.specificity === highest && !r.rejects);
}
