#!/usr/bin/env bash
# S7 の spike の確かめをすべて回す。各出力の先頭にコマンド、末尾に終了コードを残し、
# 終了コードと出力の目印を、下の run の行に書いた期待と比べる。期待と違う確かめが 1 つでもあれば、終了コード 1 で終わる。
# 仕様は、HEAD のままの openapi/ をこの中で束ねたものを使い、HEAD と sha256 を spec.txt に残す。
# dist/ は読まない (束ね直し忘れで古い仕様を確かめて通るため。test/support/openapi.ts の loadSpec と同じ)。
# 次のときは止める: openapi/ が HEAD と違う / 束ねられない / 変種が狙いどおりにできていない (check-variants.ts) / 差し替えた openapi/openapi.yaml を戻せない。
# 使い方: bash spike/run-all.sh <prism の実行ファイル> <出力のディレクトリ>  (repo の root で回す)
set -u
# 1 行目は回した版 (tech-notes の _review/README.md の「章の記録」)。commit の新しい clone で回す
echo "HEAD $(git rev-parse --short HEAD) (tree $(git rev-parse --short 'HEAD^{tree}'))、OS $(uname -sr)、git status の行数 $(git status --porcelain -uall | wc -l | tr -d ' ')"
echo "\$ bash spike/run-all.sh $*"
prism="$1"; out="$2"
# plan の版の基準は Node.js 26。PATH の node が違うと結果が版の差を含むので止める (mise exec node@26.13.0 -- bash spike/run-all.sh ...)
case "$(node -v)" in v26.*) ;; *) echo "node が $(node -v)。Node.js 26 で回す" >&2; exit 2;; esac
# 色の符号と Redocly CLI の告知を出力に混ぜず、Redocly CLI の利用データを送らない
export NO_COLOR=1 REDOCLY_SUPPRESS_NOTIFICATIONS=true REDOCLY_TELEMETRY=off
redocly=node_modules/.bin/redocly
vitest=node_modules/.bin/vitest
tsc=node_modules/.bin/tsc
mkdir -p "$out/work"
work="$out/work"
spec="$out/spec.yaml"
mismatches=0

# openapi/ が HEAD のままか (追跡しているファイルの変更も、追跡外のファイルも無い)
openapi_clean() { git diff --quiet HEAD -- openapi && [ -z "$(git ls-files --others --exclude-standard -- openapi)" ]; }
if ! openapi_clean; then
  git status --porcelain -- openapi >&2
  echo "openapi/ が HEAD と違うので止める (前の回が差し替えたまま止まった、など)" >&2
  exit 1
fi
{
  echo "\$ $redocly bundle openapi/openapi.yaml --output $spec"
  "$redocly" bundle openapi/openapi.yaml --output "$spec" 2>&1; echo "exit=$?"
  echo "HEAD: $(git rev-parse HEAD) ($(git describe --tags --always))"
  echo "sha256: $(shasum -a 256 "$spec" | cut -d' ' -f1)"
  echo "git status --porcelain:"
  git status --porcelain
} > "$out/spec.txt" 2>&1
if ! grep -qx 'exit=0' "$out/spec.txt"; then
  cat "$out/spec.txt"
  echo "仕様を束ねられないので止める" >&2
  exit 1
fi
grep -E '^(HEAD|sha256): ' "$out/spec.txt"

# run <名前> <期待の終了コード> <出力に含むはずの目印 (1 行に 1 つ。空なら見ない)> <コマンド...>
# 目印は先頭のコマンドの行を除いて探す (コマンドの行で当たると、出力を見ないまま通る)
run() {
  local name="$1" want_exit="$2" want_text="$3"; shift 3
  local file="$out/$name.txt" got verdict=OK m
  { echo "\$ $*"; "$@" 2>&1; echo "exit=$?"; } > "$file"
  got="$(tail -1 "$file")"; got="${got#exit=}"
  if [ "$got" != "$want_exit" ]; then
    verdict="NG (終了コードの期待は $want_exit)"
  else
    while IFS= read -r m; do
      [ -n "$m" ] || continue
      if ! tail -n +2 "$file" | grep -qF -- "$m"; then verdict="NG (目印「${m}」が無い)"; break; fi
    done <<EOF
$want_text
EOF
  fi
  [ "$verdict" = OK ] || mismatches=$((mismatches + 1))
  echo "$name: exit=$got $verdict"
}
# 目印を 1 行に 1 つずつ並べる
marks() { printf '%s\n' "$@"; }
# spec_tag [<tag か commit>]: HEAD がその上にあり、openapi/ がそれと同じかを見る。渡さなければ、HEAD の上の最も新しい章の tag (rest-NN) で見る
# (spike の commit は openapi/ を変えないので、確かめた仕様は章の tag の仕様になる)
spec_tag() {
  local t="${1:-}"
  [ -n "$t" ] || t="$(git describe --tags --abbrev=0 --match 'rest-[0-9][0-9]' HEAD)" || return 1
  echo "仕様の tag: $t ($(git rev-parse --short "$t^{commit}"))"
  git merge-base --is-ancestor "$t" HEAD || { echo "HEAD は $t の上にない"; return 1; }
  git diff --quiet "$t" HEAD -- openapi || { echo "openapi/ が $t と違う"; return 1; }
  echo "openapi/ は $t と同じ"
}
# 試しの仕様と注文の仕様の組の名前 (spike/trial-cases.json と spike/order-cases.json の keyword の順)
trial_keywords=("type: [string, 'null']" prefixItems dependentRequired unevaluatedProperties minContains)
order_keywords=('additionalProperties: false (知らないキー)' 'format: email' 'minimum (数量 0)' 'type: integer (数量を文字列)' 'minItems (注文明細なし)')
# trial_rows / order_rows <組ごとの "fits=… violates=…">: glue-trial.ts と prism-trial.ts が出す row の行の目印を、組の順に並べる
trial_rows() { local i=0 r; for r in "$@"; do printf 'row %s: %s\n' "${trial_keywords[$i]}" "$r"; i=$((i + 1)); done; }
order_rows() { local i=0 r; for r in "$@"; do printf 'row %s: %s\n' "${order_keywords[$i]}" "$r"; i=$((i + 1)); done; }
# prism-trial.ts の出力で、反するリクエストへの本文 (sha256 の先頭) がどの組も同じか (どの本文かは見ない)
same_bodies() { [ "$(grep -o 'violatesBody=[0-9a-f]*' "$1" | sort -u | wc -l | tr -d ' ')" = 1 ]; }

# 渡された仕様から作る偽の状態と変種
add_after() { awk -v pat="$1" -v line="$2" '{print} $0 ~ pat {print line}' "$3"; }
awk '{print} /^    ContactEmail:$/{f=1} f && /^      format: email$/{print "      example: taro.test@example.com"; f=0}' "$spec" > "$work/neg-example.yaml"
awk '{print} /^    ContactEmail:$/{f=1} f && /^      format: email$/{print "      nullable: true"; f=0}' "$spec" > "$work/neg-nullable.yaml"
# 応答だけで使うスキーマ (Order の status) に example を足す
awk '{print} !done && /^        status:$/{f=1} f && /^          type: string$/{print "          example: PENDING"; f=0; done=1}' "$spec" > "$work/neg-example-response.yaml"
add_after '^      operationId: getOrder$' '      x-no-fastify-config: true' "$spec" > "$work/fs-skip.yaml"
add_after '^openapi: 3\\.1\\.[0-9]+$' 'jsonSchemaDialect: https://json-schema.org/draft/2020-12/schema' "$spec" > "$work/spec-dialect.yaml"
# Path Item の $ref (同じファイルの components/pathItems を指す) と、別のファイルへの $ref
awk '/^  \/orders\/\{orderId\}:$/{print; print "    $ref: '"'"'#/components/pathItems/OrderById'"'"'"; skip=1; next} skip && /^ ? ?[^ ]/{skip=0} !skip{print}' "$spec" > "$work/fs-pathitem-ref.yaml"
sed 's|\$ref: '"'"'#/components/schemas/OrderId'"'"'|$ref: '"'"'./schemas/OrderId.yaml'"'"'|' "$spec" > "$work/fs-external-ref.yaml"
sed '/  getOrder: async () => order,/d' spike/glue.ts > "$work/glue-mut-nohandler.ts"
sed 's/  getOrder: { method: '"'"'GET'"'"', url: `\/orders\/${order.orderId}`, status: 200, body: order },/  getOrder: { method: '"'"'GET'"'"', url: `\/orders\/${order.orderId}`, status: 200, body: { ...order, total: 0 } },/' spike/glue.ts > "$work/glue-mut-body.ts"
sed '/  getOrder: { method: '"'"'GET'"'"', url:/d' spike/glue.ts > "$work/glue-mut-nocall.ts"
sed 's/  getOrder: { method: '"'"'GET'"'"', url:/  getOrder: { method: '"'"'POST'"'"', url:/' spike/glue.ts > "$work/glue-mut-method.ts"
sed 's/  getOrder: { method: '"'"'GET'"'"', url: `\/orders\/${order.orderId}`,/  getOrder: { method: '"'"'GET'"'"', url: `\/orders\/${order.orderId}\/lines`,/' spike/glue.ts > "$work/glue-mut-url.ts"
# 試しの仕様の変種
add_after '^openapi: 3\\.1\\.[0-9]+$' 'jsonSchemaDialect: https://json-schema.org/draft/2020-12/schema' spike/trial-2020.yaml > "$work/trial-dialect.yaml"
add_after '^openapi: 3\\.1\\.[0-9]+$' 'jsonSchemaDialect: https://spec.openapis.org/oas/3.1/dialect/base' spike/trial-2020.yaml > "$work/trial-oasdialect.yaml"
add_after '^            schema:$' '              $schema: https://json-schema.org/draft/2020-12/schema' spike/trial-2020.yaml > "$work/trial-schema.yaml"
sed '/^              minItems: 2$/d' spike/trial-2020.yaml > "$work/trial-no-minitems.yaml"
awk '/^              # Ajv の strict mode \(strictTypes\)/{getline; next} {print}' spike/trial-2020.yaml > "$work/trial-no-type-object.yaml"
# 変種が狙いどおりにできたか。違えば、確かめを回す前に止める
if ! node spike/check-variants.ts "$spec" "$work" > "$out/variants.txt" 2>&1; then
  cat "$out/variants.txt"
  echo "変種が狙いどおりにできていないので止める" >&2
  exit 1
fi
tail -1 "$out/variants.txt"

# 道具の版と置き場
{
  echo "node $(node -v)"
  for p in fastify fastify-openapi-glue @seriousme/openapi-schema-validator ajv ajv-formats fast-json-stringify @fastify/ajv-compiler @redocly/cli vitest typescript; do
    echo "$p $(jq -r .version "node_modules/$p/package.json")"
  done
  echo "prism: $prism"
  echo "prism $("$prism" --version 2>&1)"
  pdir="$(cd "$(dirname "$prism")/.." && pwd)"
  for p in @stoplight/prism-cli @stoplight/prism-http @stoplight/http-spec ajv; do
    echo "$p (prism の側) $(jq -r .version "$pdir/$p/package.json")"
  done
} > "$out/versions.txt" 2>&1

ok_line='## 結果: 操作の一致 OK / inject の対象 OK / inject 2/2 OK'
example_error='unknown keyword: "example"'
coupon='probe 知らないキー coupon を足す'
quantity='probe 数量を文字列 "2" にする'
email='probe 連絡先メールアドレスを形の違う文字列にする'

# HEAD が rest-13 の上にあり、確かめる仕様が rest-13 の仕様と同じか
run spec-tag 0 "$(marks '仕様の tag: rest-13' 'openapi/ は rest-13 と同じ')" spec_tag
# spike の型 (root の tsc は spike を含まない)
run tsc-spike 0 '' "$tsc" -p spike
# 仕様のキーワード
run keywords 0 "$(marks 'draft-07 に無いキーワード: なし' 'type の配列: なし')" node spike/keywords.ts "$spec"
run keywords-trial 0 "$(marks 'draft-07 に無いキーワード: dependentRequired, minContains, prefixItems, unevaluatedProperties' 'type の配列: #/paths//type-null/post/requestBody/content/application/json/schema/properties/note: ["string","null"]')" node spike/keywords.ts spike/trial-2020.yaml
run keywords-external-ref 2 '別のファイルへの $ref があるので数えない' node spike/keywords.ts "$work/fs-external-ref.yaml"
# glue で読む (3 つの検証の器)。参考のリクエストは、strict2020 だけが 3 つとも断る
run glue-strict2020 0 "$(marks "$ok_line" "$coupon: 400" "$quantity: 400" "$email: 400")" node spike/glue.ts "$spec" strict2020
run glue-glue-doc 0 "$(marks "$ok_line" "$coupon: 201" "$quantity: 201" "$email: 400")" node spike/glue.ts "$spec" glue-doc
run glue-fastify-default 0 "$(marks "$ok_line" "$coupon: 201" "$quantity: 201" "$email: 400")" node spike/glue.ts "$spec" fastify-default
# リクエストから届くスキーマの example は、3 つの器とも起動を止める。応答だけのスキーマの example・nullable・dialect は、strict2020 の器で起動を止めない
run glue-neg-example 1 "$example_error" node spike/glue.ts "$work/neg-example.yaml" strict2020
run glue-neg-example-glue-doc 1 "$example_error" node spike/glue.ts "$work/neg-example.yaml" glue-doc
run glue-neg-example-fastify-default 1 "$example_error" node spike/glue.ts "$work/neg-example.yaml" fastify-default
run glue-neg-example-response 0 "$ok_line" node spike/glue.ts "$work/neg-example-response.yaml" strict2020
run glue-neg-nullable 0 "$ok_line" node spike/glue.ts "$work/neg-nullable.yaml" strict2020
run glue-dialect 0 "$ok_line" node spike/glue.ts "$work/spec-dialect.yaml" strict2020
# glue.ts の判定の偽の状態。glue.ts と同じ spike/ に写して回し、終わったら消す
# (work/ が repo の外だと fastify を、spike/ の外だと ./validators.ts を解決できず、判定の前に落ちる)
trap 'rm -f spike/glue-mut-*.ts' EXIT
for m in nohandler body nocall method url; do cp "$work/glue-mut-$m.ts" "spike/glue-mut-$m.ts"; done
run fs-nohandler 1 '仮のハンドラが無い operationId: getOrder' node spike/glue-mut-nohandler.ts "$spec"
run fs-body 1 'bodyEqualsExample: false' node spike/glue-mut-body.ts "$spec"
run fs-nocall 1 'inject の対象 NG' node spike/glue-mut-nocall.ts "$spec"
run fs-method 1 'inject の対象 NG' node spike/glue-mut-method.ts "$spec"
run fs-url 1 'inject の対象 NG' node spike/glue-mut-url.ts "$spec"
rm -f spike/glue-mut-*.ts
trap - EXIT
run fs-skip 1 '操作の一致 NG' node spike/glue.ts "$work/fs-skip.yaml"
run fs-pathitem-ref 2 '## 読めない形の仕様: 束ねた出力を渡す' node spike/glue.ts "$work/fs-pathitem-ref.yaml"
run fs-external-ref 2 '## 読めない形の仕様: 束ねた出力を渡す' node spike/glue.ts "$work/fs-external-ref.yaml"

# 仕様のテスト (test/openapi.test.ts) は openapi/openapi.yaml を束ねて読む。そこを、束ねた仕様と変種 (どれも内部の $ref だけの 1 ファイル) に差し替えて回し、戻す。
# 束ねた仕様のままの対照を先に回す (差し替えたこと自体でテストが落ちていないことを見る)
saved="$out/saved"
mkdir -p "$saved"
cp openapi/openapi.yaml "$saved/openapi.yaml"
restore() {
  cp "$saved/openapi.yaml" openapi/openapi.yaml
  if ! openapi_clean; then
    echo "openapi/openapi.yaml を HEAD に戻せなかった。git checkout -- openapi/openapi.yaml で戻す" >&2
    exit 1
  fi
}
trap restore EXIT
# with_spec <差し替える仕様> <コマンド...>: openapi/openapi.yaml を差し替えてからコマンドを回す (出力の先頭の行に、差し替えた仕様が残る)
with_spec() { cp "$1" openapi/openapi.yaml; shift; "$@"; }
vitest_case() {
  run "vitest-$(basename "$1" .yaml)" "$2" "$3" with_spec "$1" "$vitest" run test/openapi.test.ts
  restore
}
vitest_case "$spec" 0 'Tests  6 passed (6)'
vitest_case "$work/neg-example.yaml" 1 "$(marks "$example_error" 'Tests  2 failed | 4 passed (6)')"
vitest_case "$work/neg-example-response.yaml" 1 "$(marks "$example_error" 'Tests  2 failed | 4 passed (6)')"
trap - EXIT
run openapi-clean-after 0 '' openapi_clean

# Redocly CLI (この repo の redocly.yaml の規則で)
valid='Woohoo! Your API description is valid.'
one_error='Validation failed with 1 error.'
run redocly-spec 0 "$valid" "$redocly" lint "$spec" --lint-config=error
run redocly-spec-dialect 0 "$valid" "$redocly" lint "$work/spec-dialect.yaml" --lint-config=error
run redocly-neg-example 1 "$(marks 'rule/schema-no-example' "$one_error")" "$redocly" lint "$work/neg-example.yaml" --lint-config=error
run redocly-neg-example-response 1 "$(marks 'rule/schema-no-example' "$one_error")" "$redocly" lint "$work/neg-example-response.yaml" --lint-config=error
run redocly-neg-nullable 1 "$(marks 'Property `nullable` is not expected here.' "$one_error")" "$redocly" lint "$work/neg-nullable.yaml" --lint-config=error

# Prism: 仕様。反するリクエストへの本文は、どの組も同じ (same_bodies。仕様の 400 の例かどうかは比べない)
order_ok="$(order_rows 'fits=201 violates=400' 'fits=201 violates=400' 'fits=201 violates=400' 'fits=201 violates=400' 'fits=201 violates=400')"
run prism-spec 0 "$order_ok" node spike/prism-trial.ts "$prism" 4011 "$spec" spike/order-cases.json
run prism-spec-same-body 0 '' same_bodies "$out/prism-spec.txt"
run prism-spec-dialect 0 "$order_ok" node spike/prism-trial.ts "$prism" 4011 "$work/spec-dialect.yaml" spike/order-cases.json
# 試しの仕様: glue の検証の器
run trial-glue-strict2020 0 "$(trial_rows 'fits=204 violates=400' 'fits=204 violates=400' 'fits=204 violates=400' 'fits=204 violates=400' 'fits=204 violates=400')" node spike/glue-trial.ts strict2020
run trial-glue-glue-doc 1 "$(trial_rows 'fits=204 violates=204' 'fits=204 violates=400' 'fits=204 violates=400' 'fits=204 violates=204' 'fits=204 violates=400')" node spike/glue-trial.ts glue-doc
run trial-glue-fastify-default 1 'unknown keyword: "prefixItems"' node spike/glue-trial.ts fastify-default
run trial-glue-no-minitems 1 '"prefixItems" is 2-tuple' node spike/glue-trial.ts strict2020 "$work/trial-no-minitems.yaml"
run trial-glue-no-type-object 1 'missing type "object" for keyword "unevaluatedProperties"' node spike/glue-trial.ts strict2020 "$work/trial-no-type-object.yaml"
# 試しの仕様: Prism。dialect なしと各スキーマの $schema では prefixItems の合うリクエストも拒み、3 つの反するリクエストを受ける。OAS の既定の URI では、どれも拒まない
no_dialect="$(trial_rows 'fits=204 violates=422' 'fits=422 violates=422' 'fits=204 violates=204' 'fits=204 violates=204' 'fits=204 violates=204')"
run trial-prism 1 "$no_dialect" node spike/prism-trial.ts "$prism" 4011 spike/trial-2020.yaml
run trial-prism-dialect 0 "$(trial_rows 'fits=204 violates=422' 'fits=204 violates=422' 'fits=204 violates=422' 'fits=204 violates=422' 'fits=204 violates=422')" node spike/prism-trial.ts "$prism" 4011 "$work/trial-dialect.yaml"
run trial-prism-schema 1 "$no_dialect" node spike/prism-trial.ts "$prism" 4011 "$work/trial-schema.yaml"
run trial-prism-oasdialect 1 "$(trial_rows 'fits=204 violates=204' 'fits=204 violates=204' 'fits=204 violates=204' 'fits=204 violates=204' 'fits=204 violates=204')" node spike/prism-trial.ts "$prism" 4011 "$work/trial-oasdialect.yaml"

# 作業ツリーの記録 (比べない。openapi/ が HEAD のままかは openapi-clean-after で見た)
run git-status 0 '' git status --porcelain

echo "期待と違う確かめ: $mismatches"
[ "$mismatches" -eq 0 ]
