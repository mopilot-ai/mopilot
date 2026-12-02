// A fake page with one file input for upload tests: it answers DOM.resolveNode, Runtime.callFunctionOn and Runtime.releaseObject by running the page functions it is sent.
import vm from 'node:vm';

type Input = {
  localName: string;
  type: string;
  multiple: boolean;
  files: File[] | null;
  events: string[];
  dispatchEvent: (e: Event) => void;
};

/**
 * One input (`<input type=file>` unless `kind` says otherwise) that page functions run against, in their own context
 * with File, DataTransfer and Event as a page has them. `cdp` plugs into a fake Chrome's command table.
 */
export function fileInputPage({ multiple = true, localName = 'input', type = 'file', clearsOnChange = false } = {}) {
  const input: Input & { received: string[] } = {
    localName,
    type,
    multiple,
    files: null,
    events: [],
    received: [],
    dispatchEvent(e) {
      this.events.push(e.type);
      // a React upload widget: it reads the files in its change handler, then sets value '' so the same file can be picked again
      if (clearsOnChange && e.type === 'change') {
        this.received.push(...(this.files ?? []).map((f) => f.name));
        this.files = [];
      }
    },
  };
  class DataTransfer {
    list: File[] = [];
    items = { add: (f: File) => this.list.push(f) };
    get files() {
      return this.list;
    }
  }
  const context = vm.createContext({ atob, File, Event, DataTransfer, Uint8Array });
  const objects = new Map<string, any>([['input-1', input]]);
  const released: string[] = [];
  const calls: string[] = [];
  let next = 0;
  const cdp: Record<string, (p: any) => any> = {
    'DOM.resolveNode': (p) => {
      calls.push('DOM.resolveNode');
      return p.backendNodeId === 7 || p.nodeId === 3 ? { object: { objectId: 'input-1' } } : {};
    },
    'Runtime.releaseObject': (p) => {
      released.push(p.objectId);
      return {};
    },
    'Runtime.callFunctionOn': (p) => {
      calls.push('Runtime.callFunctionOn');
      const fn = vm.runInContext(`(${p.functionDeclaration})`, context);
      const args = (p.arguments ?? []).map((a: any) => ('objectId' in a ? objects.get(a.objectId) : a.value));
      try {
        const value = fn.apply(objects.get(p.objectId), args);
        if (p.returnByValue) return { result: { value } };
        const objectId = `obj-${++next}`;
        objects.set(objectId, value);
        return { result: { objectId } };
      } catch (e: any) {
        return { exceptionDetails: { text: 'Uncaught', exception: { description: String(e?.message ?? e) } } };
      }
    },
  };
  return { input, cdp, released, calls, objects };
}
