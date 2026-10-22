import { ADMIN_ROBOTS } from '@/lib/robots';

/** Admin host robots.txt: nothing is crawled (SEO-008 item 4). */
export function GET(): Response {
  return new Response(ADMIN_ROBOTS, {
    headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' },
  });
}
