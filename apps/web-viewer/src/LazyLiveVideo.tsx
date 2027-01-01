import { lazyPage } from './lazy-page';

export const LiveVideo = lazyPage(() =>
  import('./LiveVideo').then((module) => ({ default: module.LiveVideo })),
);
