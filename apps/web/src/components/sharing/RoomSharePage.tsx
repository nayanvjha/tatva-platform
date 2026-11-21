'use client';

import studio from '../plan-studio/studio.module.css';
import { RoomShareView, type RoomShareSource } from './RoomShareView';

/** EC-018: the page frame around a shared room design (a client boundary for the server routes). */
export function RoomSharePage({ source }: { source: RoomShareSource }) {
  return (
    <main className={studio.sharedPage}>
      <RoomShareView source={source} />
    </main>
  );
}
