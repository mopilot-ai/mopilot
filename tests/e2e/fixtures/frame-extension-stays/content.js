// E2E fixture: a foreign frame put into the page at every load, in a closed shadow root where the page guard (frameGuard.mjs) cannot reach it.
const host = document.createElement('div');
host.id = 'injected-menu';
const frame = document.createElement('iframe');
frame.src = chrome.runtime.getURL('frame.html');
host.attachShadow({ mode: 'closed' }).append(frame);
document.body.append(host);
