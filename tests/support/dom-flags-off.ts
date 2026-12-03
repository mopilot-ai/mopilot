// A happy-dom window with a native bridge that answers every flag "off": for a component test whose subject asks a flag and nothing else of the app.
import { window } from './dom.ts'; // first: react-dom decides what the DOM supports when it loads
import { installNativeStub } from './ports/native.ts';

installNativeStub({ flags: { isEnabled: () => false } });

export { window };
