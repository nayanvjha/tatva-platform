import { publicOrigin } from '@/lib/public-api';
import { publicRobots } from '@/lib/robots';

/** Public host robots.txt (SEO-008, D-P8-32). */
export function GET(): Response {
  const body = publicRobots(process.env.PUBLIC_INDEXING === 'on', publicOrigin());
  return new Response(body, {
    headers: {
      'Content-Type': 'text/plain; charset=utf-8',
      'Cache-Control': 'public, max-age=3600',
    },
  });
}
