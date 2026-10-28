import { notFound } from 'next/navigation';

/**
 * Any console path that is not a built section (P14 7.7: every MVP section is built; Audit, Data
 * requests, Staff and Settings are CLI, MVP-D-110 and MVP-D-119) is the console's own not-found
 * page inside the shell. Nothing here is a placeholder.
 */
export default function UnknownSection() {
  notFound();
}
