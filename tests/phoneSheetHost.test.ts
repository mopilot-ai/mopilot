// A sheet covers the page it is opened on, whoever opens it: the steps of a run and the running tasks were drawn inside their line and inside the dock, with a scrim over that line only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { act, createElement, createRoot } from './support/phone/component-kit';

const hostPath = '../mobile/src/components/SheetHost';
const linePath = '../mobile/src/components/ToolLine';
const picturePath = '../mobile/src/components/StepPicture';
const { SheetHost } = await import(hostPath);
const { ToolLine } = await import(linePath);
const { StepPictureProvider } = await import(picturePath);

const steps = [
  { key: 'a', role: 'step', text: 'Ran ls', kind: 'run' },
  { key: 'b', role: 'step', text: 'Clicked', kind: 'other', thumbnail: 'data:image/png;base64,x', callId: 'b' },
];
const buttons = (host: Element) => [...host.querySelectorAll('button')] as HTMLButtonElement[];
const labelled = (host: Element, label: string) => buttons(host).filter((b) => b.getAttribute('aria-label') === label);
const tap = (el: HTMLElement) => act(async () => el.click());

test('the steps of a run open beside the page’s content, read their pictures as the chat does, and go with their line', async () => {
  const asked: string[] = [];
  const load = async (callId: string) => {
    asked.push(callId);
    return null;
  };
  const page = (line: boolean) =>
    createElement(
      SheetHost,
      null,
      createElement(
        'main',
        null,
        createElement(StepPictureProvider, { load, owner: 'o' }, line ? createElement(ToolLine, { steps }) : null),
      ),
    );
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(page(true)));
  const content = host.querySelector('main')!;
  await tap(labelled(host, 'Ran a command, 1 more step')[0] ?? buttons(host)[0]);
  assert.equal(labelled(content, 'Dismiss').length, 0, 'nothing of the sheet is inside the line');
  const [scrim] = labelled(host, 'Dismiss');
  assert.ok(scrim && !content.contains(scrim));
  // the picture in the sheet asks the same computer as the one in the transcript
  const inSheet = labelled(host, 'Show the screenshot larger').find((b) => !content.contains(b))!;
  await tap(inSheet);
  assert.deepEqual(asked, ['b']);
  await act(async () => root.render(page(false)));
  assert.equal(labelled(host, 'Dismiss').length, 0);
  await act(async () => root.unmount());
  host.remove();
});
