// The rebuilt renderer behind the chat flag passes the classic reply suites: Markdown drawing, links, in-place selection and MoMo’s plain-link replies (R7 parity).
import './support/phone/component-kit';
const { bindChatFlag } = await import(String('../mobile/src/ui/chatFlag'));
bindChatFlag(() => true);
await import(String('./phoneMarkdown.test.ts'));
await import(String('./phoneReplyLinks.test.ts'));
await import(String('./phoneInPlaceSelection.test.ts'));
await import(String('./momoPhoneHomeScreens.test.ts'));
