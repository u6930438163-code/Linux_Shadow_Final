import React, { lazy, Suspense } from 'react';
import type { ComponentProps } from 'react';
import type { UnrealEngineViewport as ViewportComponent } from './UnrealEngineViewport';

const Viewport = lazy(() => import('./UnrealEngineViewport').then(m => ({ default: m.UnrealEngineViewport })));

export function LazyViewport(props: ComponentProps<typeof ViewportComponent>) {
  return (
    <Suspense fallback={<div className="h-full w-full grid place-items-center text-xs text-slate-400" role="status">Ładowanie sceny 3D…</div>}>
      <Viewport {...props} />
    </Suspense>
  );
}
