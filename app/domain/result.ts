/*
 * 業務の失敗を値で返すための型。注文するで、在庫が足りないことと登録されていない商品があることは、例外でなくこの型で返す。
 * 仕様の確かめを通った後に、値オブジェクトや集約に決まりに合わない値が来たこと (集約の不変条件の違反を含む) と、予期しない誤りは、例外で投げる。
 */

export type Ok<T> = { readonly ok: true; readonly value: T };

export type Err<E> = { readonly ok: false; readonly error: E };

/**
 * 成功か失敗のどちらか。ok を確かめるまで、value も error も読めない。
 * 戻り値を受けずに捨てる呼び出しは、型の検査では止まらない。
 */
export type Result<T, E> = Ok<T> | Err<E>;

export function ok<T>(value: T): Ok<T> {
  return { ok: true, value };
}

export function err<E>(error: E): Err<E> {
  return { ok: false, error };
}
