import { Injectable, type CanActivate, type ExecutionContext } from '@nestjs/common';
import { PATH_METADATA } from '@nestjs/common/constants';
import { Reflector } from '@nestjs/core';
import { API_PREFIX } from '@tatva/contracts';
import type { Request } from 'express';

/**
 * Records the matched route template (e.g. /api/v1/app/status) on the request before any
 * other guard can reject it, so the access log shows templates, never raw URLs with ids or
 * query strings (08 §1.17 P-3). Built from Nest route metadata, which is always present.
 */
@Injectable()
export class RouteTemplateGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest<Request & { routeTemplate?: string }>();
    const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? '';
    const parts = [
      API_PREFIX,
      first(this.reflector.get<string | string[]>(PATH_METADATA, context.getClass())),
      first(this.reflector.get<string | string[]>(PATH_METADATA, context.getHandler())),
    ];
    req.routeTemplate = `/${parts
      .flatMap((p) => p.split('/'))
      .filter(Boolean)
      .join('/')}`;
    return true;
  }
}
