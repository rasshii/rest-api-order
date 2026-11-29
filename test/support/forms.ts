/** 表現の決まり (docs/api-design/representation.md) の注文 ID の形。ハイフンで区切った 36 文字の UUIDv7 で、16 進数の英字は小文字。 */
export const uuidV7Form = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
