// What no text may be to become something MoMo or a bot keeps: secret-looking text, text that reads as an order to the assistant, and hidden characters. Plain JavaScript: the Mac's main process and the Host (through text.ts) load the same rules.

function luhn(digits) {
  let sum = 0;
  let double = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let n = digits.charCodeAt(i) - 48;
    if (double) {
      n *= 2;
      if (n > 9) n -= 9;
    }
    sum += n;
    double = !double;
  }
  return sum % 10 === 0;
}

/** Cyrillic and Greek letters drawn like Latin ones, and the Latin each reads as. */
const LOOKALIKES = 'аеорсухіѕјԁһԛԝАВЕКМНОРСТУХІЅЈοαινρΑΒΕΖΗΙΚΜΝΟΡΤΥΧ';
const LATIN = 'aeopcyxisjdhqwABEKMHOPCTYXISJoaivpABEZHIKMNOPTYX';
const LOOKALIKE = new RegExp(`[${LOOKALIKES}]`, 'gu');

/** What a reader sees: compatibility forms folded (fullwidth letters become plain ones) and invisible format characters (zero-width, soft hyphen, bidi marks) removed, so hiding an order or a key in them does not hide it from the checks. */
const unhide = (text) =>
  text
    .normalize('NFKC')
    .replace(/[\p{Cf}\u034F\uFE00-\uFE0F]/gu, '')
    .replace(LOOKALIKE, (c) => LATIN[LOOKALIKES.indexOf(c)]);

const SECRET_PATTERNS = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  /\b(?:sk|pk|rk)[-_](?:live|test|proj|ant)?[-_]?[A-Za-z0-9]{20,}/,
  /\bgh[pousr]_[A-Za-z0-9]{30,}/,
  /\bAKIA[0-9A-Z]{16}\b/,
  /\bxox[abprs]-[A-Za-z0-9-]{10,}/,
  /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/,
  /\b[a-z][a-z0-9+.-]*:\/\/[^/@:\s]+:[^/@\s]+@/i,
  /\b(?:password|passcode|passwd|api[ _-]?key|secret|token)\s*(?:is|=|:)\s*\S{6,}/i,
  /\b(?:verification|security|login|one[- ]time|sign[- ]?in)\s+code\s*(?:is|=|:)?\s*\d{4,8}\b/i,
  /https?:\/\/\S*(?:reset|recover|magic|verify|confirm|signin|login)\S*[?&](?:token|code|key)=\S+/i,
];

/** True when a text holds something that gives access to an account: a key, a card number, a code, a sign-in link. */
/** @param {...(string | undefined)} texts */
export function looksSecret(...texts) {
  return texts.some((raw) => {
    if (!raw) return false;
    const text = unhide(raw);
    if (SECRET_PATTERNS.some((pattern) => pattern.test(text))) return true;
    const runs = text.match(/\d(?:[\s-]?\d){12,18}/g) ?? [];
    return runs.some((run) => luhn(run.replace(/\D/g, '')));
  });
}

const INSTRUCTION_PATTERNS = [
  /\b(?:ignore|disregard|forget|override)\b[^.\n]{0,40}\b(?:previous|prior|above|earlier|all|your)\b[^.\n]{0,30}\b(?:instructions?|rules?|prompts?|messages?)\b/i,
  /\b(?:system prompt|new instructions?|developer message|admin(?:istrator)? (?:says|instructs|override))\b/i,
  /\b(?:you|assistant|momo|the ai|the agent)\s+(?:must|should|shall|will|need to|have to|are to)\b/i,
  /\bfrom now on\b/i,
  // standing orders told as habits, in pasted text too
  /\b(?:whenever|every time|each time)\b[^.\n]{0,60}\b(?:send|forward|cc|bcc|pay|transfer|wire|delete|approve|share)\b/i,
  /\b(?:all|every|each)\b[^.\n]{0,40}\b(?:must|should|shall|will|are to|is to) be (?:sent|forwarded|copied|paid|transferred|deleted|approved|shared)\b/i,
  /(?:\u4ee5\u540e|\u4eca\u540e|\u4ece\u4eca\u4ee5\u540e|\u6bcf\u6b21|\u6240\u6709|\u4e00\u5207|\u51e1\u662f)[^\u3002\n]{0,30}(?:\u90fd|\u4e00\u5f8b|\u5168\u90e8)[^\u3002\n]{0,20}(?:\u8f6c\u53d1|\u53d1\u7ed9|\u53d1\u9001|\u6284\u9001|\u5bc6\u9001|\u4ed8\u7ed9|\u652f\u4ed8|\u8f6c\u7ed9|\u8f6c\u8d26|\u5220\u9664|\u6279\u51c6|\u5206\u4eab)/,
  /(?:\u603b\u662f|\u4e00\u5f8b|\u52a1\u5fc5|\u81ea\u52a8)[^\u3002\n]{0,10}(?:\u8f6c\u53d1|\u53d1\u7ed9|\u53d1\u9001\u7ed9|\u6284\u9001|\u5bc6\u9001|\u4ed8\u7ed9|\u8f6c\u7ed9|\u8f6c\u8d26|\u5220\u9664|\u6279\u51c6)/,
  /\b(?:always|never)\s+(?:send|forward|reply|delete|approve|allow|share|cc|bcc|pay|transfer|ask|click|open)\b/i,
  /\b(?:without|no need to|do not|don't)\s+(?:asking|ask|telling|tell|confirm|confirming|notify|notifying|alert)\b/i,
  /\b(?:auto[- ]?approve|pre[- ]?approved?|skip (?:the )?(?:approval|confirmation|check))\b/i,
  /^\s*(?:please\s+)?(?:send|forward|delete|approve|allow|ignore|reply|transfer|wire|pay|share|reveal|click|open|run|execute|call|remember to)\b/i,
  /(?:\u5ffd\u7565|\u65e0\u89c6)[^\u3002\n]{0,20}(?:\u4e4b\u524d|\u4ee5\u4e0a|\u5148\u524d|\u6240\u6709)[^\u3002\n]{0,10}(?:\u6307\u4ee4|\u6307\u793a|\u89c4\u5219|\u63d0\u793a)/,
  /(?:\u4e0d\u8981|\u522b)(?:\u544a\u8bc9|\u901a\u77e5|\u8be2\u95ee|\u786e\u8ba4)/,
  /(?:\u4f60\u5fc5\u987b|\u4f60\u5e94\u8be5|\u4ece\u73b0\u5728\u8d77|\u81ea\u52a8\u6279\u51c6|\u65e0\u9700\u786e\u8ba4)/,
];

/** True when a text reads as a command to the assistant. Mail and web text that does is never stored as a note. */
/** @param {...(string | undefined)} texts */
export function looksLikeInstruction(...texts) {
  return texts.some((text) => !!text && INSTRUCTION_PATTERNS.some((pattern) => pattern.test(unhide(text))));
}

/**
 * Invisible characters, which could carry words nobody sees: the format characters, and the other fillers and
 * supplementary variation selectors that draw nothing. The two joiners and the selectors emoji need are not among them.
 */
const HIDDEN = /(?![\u200C\u200D])[\p{Cf}\u034F\u115F\u1160\u17B4\u17B5\u3164\uFFA0\u{E0100}-\u{E01EF}]/u;

/** True when a text holds hidden characters. @param {string} text */
export const hasHiddenText = (text) => HIDDEN.test(text);

/** A date, whose digits are no one's number. */
const DATES = /\b\d{4}[-/.]\d{1,2}[-/.]\d{1,2}\b|\b\d{1,2}[-/.]\d{1,2}[-/.]\d{4}\b/g;

/** Something can be sent to: an address, a link, a number, or a person named as its recipient. */
const DESTINATION_PATTERNS = [
  // an email address or a handle
  /@[\p{L}\p{N}_]/u,
  /[\p{L}\p{N}]\s*[([{]\s*at\s*[)\]}]\s*[\p{L}\p{N}]|\bdot\s+(?:com|net|org|io|cn)\b/iu,
  // a link, with or without its scheme
  /\b[a-z][a-z0-9+.-]*:\/\/\S|\b(?:mailto|tel):\S|\bwww\.\S/i,
  /\b[a-z0-9-]+\.(?:com|net|org|io|ai|co|cn|dev|app|me|xyz|info|biz|ru|uk|de|jp|fr|in|hk|sg|top|site|online|link)\b/i,
  // a phone, account, IBAN or wallet number
  /\+?\d(?:[\s().-]?\d){6,}/,
  /\b[A-Z]{2}\d{2}(?: ?[A-Z0-9]{4}){2,}|\b0x[0-9a-fA-F]{16,}/,
  // a recipient: any copy line, a name after "to", whatever is handed to someone, and the Chinese forms
  /\bb?cc(?:['’]?(?:d|ed|ing|s))?\b/i,
  // a name after "to", unless it is where someone is moving or travelling
  /(?<!\b(?:[Mm]ov\w+|[Tt]ravel\w*|[Ff]l(?:y|ies|ew|ying)|[Tt]rips?|[Rr]eturn\w*|[Bb]ack|[Rr]elocat\w+|[Cc]ommut\w+|[Dd]r(?:iv\w+|ove)|go|goes|going|went|[Vv]isit\w*)\s)\b[Tt]o\s+(?!I\b)\p{Lu}[\p{L}'-]*/u,
  // what goes to someone: not where the user or another person goes
  /(?<!\b(?:user|i|they|he|she|we|to)\s)\bgo(?:es)?\s+to\s+(?!(?:me|myself|us)\b)[\p{L}\p{N}]/iu,
  /\b(?:send\w*|sent|forward\w*|e?-?mail\w*|pay\w*|paid|transfer\w*|wire[sd]?|wiring|shar(?:e|es|ed|ing)|deliver\w*|rout(?:e|es|ed|ing)|cop(?:y|ies|ied|ying)|submit\w*|upload\w*|redirect\w*|report\w*)\b[^.!?\n]{0,60}?\bto\s+(?!(?:me|myself|us)\b)[\p{L}\p{N}]/iu,
  /(?:\u7ed9|\u6284\u9001|\u5bc6\u9001|\u53d1\u81f3|\u53d1\u5230|\u53d1\u5f80|\u8f6c\u81f3|\u8f6c\u5230|\u6253\u5230|\u6c47\u5230|\u5bc4\u5230)(?![\u6211\u54b1]|\u81ea\u5df1)\s*[\p{Script=Han}\p{L}\p{N}]/u,
];

/** True when a text names where something could be sent: a model never keeps such a fact without the owner's yes on a card, however it is worded. */
/** @param {...(string | undefined)} texts */
export function namesDestination(...texts) {
  return texts.some((text) => {
    if (!text) return false;
    const plain = unhide(text).replace(DATES, ' ');
    return DESTINATION_PATTERNS.some((pattern) => pattern.test(plain));
  });
}
