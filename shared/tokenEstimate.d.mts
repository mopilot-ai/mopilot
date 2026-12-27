/** A text's weight in thirds of a token: each Chinese, Japanese, Korean or emoji character 3, any other UTF-16 unit 1. */
export function weight(text: string): number;
/** About how many tokens `text` is. */
export function estimateTokens(text: string): number;
/** The length (UTF-16 units) of the longest prefix of `text` that weighs at most `max` and ends between characters. */
export function prefixLengthWithin(text: string, max: number): number;
