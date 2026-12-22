/**
 * 编译前端（@sncc/keil2sdcc）公开接口。
 * 实现分别在 converter.ts（转换）、compat-headers.ts（兼容头文件）、sdcc-messages.ts（报错翻译）里；
 * 这里只负责按约定把名字导出去，签名和 src/types.ts 保持一致。
 */
export * from './types';
export { detectDialect, convertKeilToSdcc } from './converter';
export { COMPAT_HEADERS_IMPL as COMPAT_HEADERS, COMPAT_HEADER_SYMBOLS, COMPAT_HEADER_SFR_ADDRS } from './compat-headers';
export { translateSdccMessage, parseSdccOutput, detectFullwidthPunctuation, decodeSdccEscapes, pinSyntaxColumns, isIntrinsicMissingDecl } from './sdcc-messages';
export type { FullwidthHit } from './sdcc-messages';
