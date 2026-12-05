/*
 * 失敗を、誤りの応答の決まり (docs/api-design/problems.md) の問題の詳細に写す処理を、Fastify に登録する。
 * 失敗の出どころは、仕様の検証 (Ajv)・ハンドラが投げる ProblemError・予期しない例外・Fastify と Node.js の HTTP の層 (ルーティング・内容の交渉・本文の読み取り・HTTP のパーサ)。
 * 確かめる順は、HTTP の要求として読めるか・パス・メソッド・Accept・Content-Type・本文の大きさ・本文の形・商品・在庫で、最初に当たった失敗だけを返す。
 * 成功の応答の Content-Type から charset を外す hook も、ここで登録する (Fastify が JSON に足す charset を外す処理を、問題の詳細と 1 か所に置く)。
 */
import { randomUUID } from 'node:crypto';
import type { Socket } from 'node:net';
import type { FastifyError, FastifyInstance, FastifyReply, FastifyRequest, FastifyServerOptions } from 'fastify';
import {
  aboutBlank,
  type BlankStatus,
  internalError,
  invalidRequest,
  orderNotFound,
  type ProblemBody,
  ProblemError,
  type SchemaError,
  schemaBodyError,
  statusNames,
  unreadableBodyDetail,
} from './handlers/problems.ts';
import { acceptsJson } from './negotiation.ts';

/**
 * 問題の詳細を送る。Fastify は JSON のメディアタイプに charset=utf-8 を足すが、直列化の関数を渡した応答には足さない
 * (lib/reply.js)。problem+json の登録には charset のパラメータが無いので、付けずに返す。
 */
function sendProblem(reply: FastifyReply, problem: ProblemBody, headers: Readonly<Record<string, string>> = {}): FastifyReply {
  return reply.code(problem.status).headers(headers).type('application/problem+json').serializer(JSON.stringify).send(problem);
}

/** find-my-way の maxParamLength (Fastify の既定。buildApp は変えない)。これより長いパスの変数は、ルートを探す段で断られる。 */
const maxParamLength = 100;

/** absolute-form の要求行 (http://host/path。RFC 9112 の 3.2.2) の scheme と authority (host とポートなど)。find-my-way と同じく、scheme の大文字と小文字を問わない。 */
const absoluteForm = /^https?:\/\/([^/?#]*)/i;

/**
 * ルートを探すためのパス。absolute-form は scheme と authority を外し (host にある unreserved でない文字の百分率符号化 (http://%C3%A9/… の %C3%A9) まで読み替えると、find-my-way が URL を読めない)、
 * 空のパスは、find-my-way と同じくメソッドを問わず / にする (RFC 9110 の 4.2.3 が / と同じとするのは、OPTIONS の対象でないとき)。クエリと # の後ろも、find-my-way と同じく除く。
 * find-my-way は、URL を読めないとき・解けない百分率符号化・maxParamLength を超えるパスの変数で、ルートの当たりでない値を返し、
 * Fastify の findRoute はそれを当たりとして返す。そこで、unreserved の文字 (英数字と - . _ ~) の符号化だけを解き、残りの % を %25 に読み替え、
 * maxParamLength を超える区切りを短い文字に替えて、文字のままのパスでルートを探す (固定の部分を符号化した /%6Frders/%zz も、/orders/%zz と同じく判定する)。
 */
function routablePath(request: FastifyRequest): string {
  const schemeAndAuthority = absoluteForm.exec(request.url)?.[0];
  let target = request.url;
  if (schemeAndAuthority !== undefined) {
    target = request.url.slice(schemeAndAuthority.length);
    if (!target.startsWith('/')) target = `/${target}`;
  }
  return (target.split(/[?#]/)[0] ?? '')
    .replace(/%([0-9A-Fa-f]{2})/g, (encoded, hex: string) => {
      const char = String.fromCharCode(Number.parseInt(hex, 16));
      return /^[A-Za-z0-9\-._~]$/.test(char) ? char : encoded;
    })
    .replaceAll('%', '%25')
    .split('/')
    .map((segment) => (segment.length > maxParamLength ? '_' : segment))
    .join('/');
}

/** パスにルートのあるメソッドが無ければ 404、あれば 405 と、そのメソッドを並べた Allow。 */
function routeFailure(reply: FastifyReply, allowed: readonly string[]): FastifyReply {
  if (allowed.length === 0) return sendProblem(reply, aboutBlank(404));
  return sendProblem(reply, aboutBlank(405), { allow: allowed.join(', ') });
}

/**
 * absolute-form の要求行が、URI として読めるか。host の無いもの (http:///orders・http://@/orders。RFC 9110 の 4.2.1 は、受け手が無効として断ると決める)・
 * # を含むもの (URI の文法で要求行に書けない。RFC 9112 の 3.2)・URL として読めないもの (ポートが範囲の外の http://x:99999/orders) は、
 * find-my-way も受け付けず、ルートに渡さない。origin-form は、読めるものとして true (# は find-my-way が切る)。
 * userinfo を持つもの (http://u@x/orders) は、find-my-way がルートに渡すので true。RFC 9110 の 4.2.4 (信頼できない出どころの URI の userinfo は、受け手が誤りとして扱うべき) から外れる。断る形は試していない。
 */
function readableTarget(url: string): boolean {
  const authority = absoluteForm.exec(url)?.[1];
  return authority === undefined || (authority !== '' && !url.includes('#') && (URL.parse(url)?.host ?? '') !== '');
}

/**
 * HTTP のパーサの誤りの code を、問題の詳細のステータスコードにする。知らないメソッドは 501 (サーバーがメソッドそのものを知らない)、
 * 大きすぎる要求行とヘッダは 431、ヘッダを決まった時間のうちに送り終えない要求は 408 (Node.js の headersTimeout。Fastify は変えない)、ほかは 400。
 */
function clientErrorStatus(code: string | undefined): BlankStatus {
  if (code === 'HPE_INVALID_METHOD') return 501;
  if (code === 'HPE_HEADER_OVERFLOW') return 431;
  if (code === 'ERR_HTTP_REQUEST_TIMEOUT') return 408;
  return 400;
}

/**
 * Node.js の HTTP のパーサが要求を読めないときに、ソケットへ問題の詳細を書く。Fastify の既定の処理 (fastify.js の defaultClientErrorHandler) と
 * 同じく、書けるソケットにだけ書いて閉じる。既定の処理と違い、Date と Connection: close を書く
 * (RFC 9110 の 6.6.1 は、時計を持つサーバーに 4xx の応答の Date を求める。書いた後に接続を閉じることをクライアントに伝える)。
 */
function writeClientError(error: Error & { code?: string }, socket: Socket): void {
  if (error.code === 'ECONNRESET' || socket.destroyed) return;
  const status = clientErrorStatus(error.code);
  const body = JSON.stringify(aboutBlank(status));
  if (socket.writable) {
    socket.write(
      `HTTP/1.1 ${status} ${statusNames[status]}\r\nContent-Length: ${Buffer.byteLength(body)}\r\nContent-Type: application/problem+json\r\n` +
        `Date: ${new Date().toUTCString()}\r\nConnection: close\r\n\r\n${body}`,
    );
  }
  socket.destroy(error);
}

/** 写し方を持つ誤りを問題の詳細にする。持たない誤りは undefined (予期しない誤りとして 500 にする)。 */
function knownProblem(error: FastifyError): { problem: ProblemBody; headers?: Readonly<Record<string, string>> } | undefined {
  if (error instanceof ProblemError) return { problem: error.problem, headers: error.headers };
  if (error.code === 'FST_ERR_VALIDATION' && error.validationContext === 'body' && error.validation !== undefined) {
    const [first] = error.validation as SchemaError[];
    if (first !== undefined) return { problem: invalidRequest(schemaBodyError(first)) };
  }
  // Fastify が 400 を付けて渡す、検証でない誤りは、本文を読む段の誤り (壊れた JSON・本文なし・Content-Length の食い違い・本文の途中の切断)
  if (error.statusCode === 400 && error.validation === undefined) return { problem: invalidRequest({ pointer: '', detail: unreadableBodyDetail }) };
  if (error.code === 'FST_ERR_CTP_BODY_TOO_LARGE') return { problem: aboutBlank(413) };
  return undefined;
}

/**
 * 誤りを問題の詳細に写す処理。serverOptions を Fastify を作るときに渡し、register をルートを登録する前に呼ぶ。
 * 2 つは、ルートを登録したメソッドの集まりを共有する (405 の Allow の並びはこの登録の順で、Fastify が GET に足す HEAD は GET の後)。
 * 予期しない誤りは、追跡 ID を作り、本文とログの両方に載せる。本文には例外の文を載せない。
 */
export function problemHandling(): {
  serverOptions: Required<Pick<FastifyServerOptions, 'frameworkErrors' | 'clientErrorHandler'>>;
  register: (app: FastifyInstance) => void;
} {
  const methods = new Set<string>();
  const allowedMethods = (app: FastifyInstance, request: FastifyRequest): string[] => {
    const path = routablePath(request);
    return [...methods].filter((method) => Boolean(app.findRoute({ method: method as never, url: path })));
  };

  return {
    serverOptions: {
      /*
       * 壊れた百分率符号化と URI として読めない absolute-form (FST_ERR_BAD_URL) と、maxParamLength を超えるパスの変数 (FST_ERR_MAX_PARAM_LENGTH) で呼ばれる。
       * hook を通らないので、ここで要求行・パス・メソッド・Accept を判定する。読めない要求行は、HTTP の要求として読めない 400 にする。
       * ルートのあるメソッドで来たなら、パスの変数を持つルートは注文を確かめるだけなので、注文が無い 404 にする (UUID の形でない注文 ID は注文が無いものとして扱う決まり)。
       */
      frameworkErrors: (_error, request, reply) => {
        if (!readableTarget(request.url)) return sendProblem(reply, aboutBlank(400));
        const allowed = allowedMethods(request.server, request);
        if (!allowed.includes(request.method)) return routeFailure(reply, allowed);
        if (!acceptsJson(request.headers.accept)) return sendProblem(reply, aboutBlank(406));
        return sendProblem(reply, orderNotFound());
      },
      clientErrorHandler: writeClientError,
    },
    register: (app) => {
      app.addHook('onRoute', (route) => {
        for (const method of [route.method].flat()) methods.add(method);
      });

      // Accept は Content-Type より先に確かめる。ルートの無い要求でここから投げた 406 は、誤りの処理がパスとメソッドの判定 (404・405) に読み替える。
      app.addHook('onRequest', async (request) => {
        if (!acceptsJson(request.headers.accept)) throw new ProblemError(aboutBlank(406));
      });

      // 成功の応答の Content-Type から charset を外す (表現の決まり)。問題の詳細は sendProblem が charset を付けずに送る。
      app.addHook('onSend', async (_request, reply, payload) => {
        if (reply.getHeader('content-type') === 'application/json; charset=utf-8') reply.header('content-type', 'application/json');
        return payload;
      });

      app.setNotFoundHandler((request, reply) => routeFailure(reply, allowedMethods(app, request)));

      app.setErrorHandler((error: FastifyError, request, reply) => {
        try {
          // ルートの無い要求でも、本文を持てるメソッドは本文を先に読み、読み取りの誤りがここへ来る。パスとメソッドを本文より先に答える。
          if (request.routeOptions.url === undefined) return routeFailure(reply, allowedMethods(app, request));
          const known = knownProblem(error);
          if (known !== undefined) return sendProblem(reply, known.problem, known.headers);
          const trackingId = randomUUID();
          request.log.error({ err: error, trackingId }, 'unexpected error');
          return sendProblem(reply, internalError(trackingId));
        } catch (failure) {
          /*
           * 写す途中で投げると、Fastify の既定の 500 が例外の文を本文に載せるので、ここで固定の本文を返す。
           * 元の誤りは文字列にして残す (誤りのまま渡すと、ログの直列化が写す途中と同じ所でまた投げうる)。
           */
          const trackingId = randomUUID();
          request.log.error({ err: failure, cause: String(error), trackingId }, 'failed to map an error');
          return sendProblem(reply, internalError(trackingId));
        }
      });
    },
  };
}
