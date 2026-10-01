import { extendZodWithOpenApi } from '@asteasolutions/zod-to-openapi';
import { z } from 'zod';

// zod 4 attaches methods per instance, so `.openapi()` exists only on schemas created after
// this call. Every schema module imports `z` from here, never from 'zod' directly.
extendZodWithOpenApi(z);

export { z };
