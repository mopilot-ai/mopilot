// The share queue as the screens find it: none in a build without the share extension. Apart from production.ts, so a screen draws without any device module.
import { createContext } from 'react';
import type { Share } from './controller';

export const ShareContext = createContext<Share | null>(null);
