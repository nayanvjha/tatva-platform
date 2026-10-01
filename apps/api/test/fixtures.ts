import { Body, Controller, Get, HttpCode, Post } from '@nestjs/common';
import { z } from 'zod';
import { Access, Public } from '../src/common/access/access.decorator';
import { RateLimit } from '../src/common/rate-limit/rate-limit.decorator';
import { ZodPipe } from '../src/common/validation/zod.pipe';

/** Test-only routes that exercise the conventions. Mounted only by integration tests. */
const EchoBody = z
  .object({
    name: z.string().min(2).max(20),
    count: z.number().int().min(0).optional(),
  })
  .strict();

@Controller('test')
export class ConventionsTestController {
  @Post('echo')
  @HttpCode(200)
  @Public()
  echo(@Body(new ZodPipe(EchoBody)) body: z.infer<typeof EchoBody>) {
    return body;
  }

  @Get('ping')
  @Public()
  ping() {
    return { pong: true };
  }

  @Get('limited')
  @Public()
  @RateLimit({ id: 'T-1', limit: 2, windowS: 60, key: 'ip' })
  limited() {
    return { ok: true };
  }

  @Get('private')
  @Access({ realm: 'app', auth: 'session', states: ['active'], role: 'any' })
  privateRoute() {
    return { secret: true };
  }

  @Get('no-policy')
  noPolicy() {
    return { reachable: true };
  }

  @Get('boom')
  @Public()
  boom() {
    const err = new Error('duplicate key value violates unique constraint "users_phone_uq"');
    Object.assign(err, {
      query: 'INSERT ...',
      parameters: ['+919812345670'],
      detail: 'Key (phone)=(+919812345670)',
    });
    throw err;
  }
}

@Controller('admin/test')
export class AdminTestController {
  @Get('ping')
  @Access({ realm: 'admin', auth: 'staff', staffRoles: ['ops'] })
  ping() {
    return { pong: true };
  }
}

@Controller('test')
export class GateTestController {
  @Get('homeowner-only')
  @Access({ realm: 'app', auth: 'session', states: ['active'], role: 'homeowner' })
  homeownerOnly() {
    return { ok: true };
  }
}

@Controller('admin/test')
export class SuperAdminTestController {
  @Get('super-only')
  @Access({ realm: 'admin', auth: 'staff', staffRoles: ['super_admin'] })
  superOnly() {
    return { ok: true };
  }
}
