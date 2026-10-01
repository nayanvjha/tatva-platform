import { Injectable, RequestMethod } from '@nestjs/common';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { DiscoveryService, MetadataScanner, Reflector } from '@nestjs/core';
import { ADMIN_PREFIX, API_PREFIX } from '@tatva/contracts';
import { ACCESS_KEY, type AccessPolicy } from './access.decorator';

export interface RouteEntry {
  method: string;
  path: string;
  controller: string;
  handler: string;
  access: AccessPolicy | undefined;
}

function joinPath(...parts: string[]): string {
  const joined = parts
    .flatMap((p) => p.split('/'))
    .filter(Boolean)
    .join('/');
  return `/${joined}`;
}

/**
 * Every HTTP route the application exposes, with its access policy. Used by the
 * route-coverage test, by the access guard's realm check and by 405 detection.
 */
@Injectable()
export class RouteCatalogue {
  private cache: RouteEntry[] | undefined;

  constructor(
    private readonly discovery: DiscoveryService,
    private readonly scanner: MetadataScanner,
    private readonly reflector: Reflector,
  ) {}

  routes(): RouteEntry[] {
    if (this.cache) return this.cache;
    const entries: RouteEntry[] = [];
    for (const wrapper of this.discovery.getControllers()) {
      const instance = wrapper.instance as Record<string, unknown> | undefined;
      const metatype = wrapper.metatype;
      if (!instance || !metatype) continue;
      const controllerPaths = [
        this.reflector.get<string | string[]>(PATH_METADATA, metatype) ?? '',
      ].flat();
      const prototype = Object.getPrototypeOf(instance) as object;
      for (const name of this.scanner.getAllMethodNames(prototype)) {
        const handler = (prototype as Record<string, unknown>)[name];
        if (typeof handler !== 'function') continue;
        const method = this.reflector.get<RequestMethod | undefined>(METHOD_METADATA, handler);
        if (method === undefined) continue;
        const handlerPaths = [
          this.reflector.get<string | string[]>(PATH_METADATA, handler) ?? '',
        ].flat();
        const access =
          this.reflector.get<AccessPolicy | undefined>(ACCESS_KEY, handler) ??
          this.reflector.get<AccessPolicy | undefined>(ACCESS_KEY, metatype);
        for (const cp of controllerPaths) {
          for (const hp of handlerPaths) {
            entries.push({
              method: RequestMethod[method],
              path: joinPath(API_PREFIX, cp, hp),
              controller: metatype.name,
              handler: name,
              access,
            });
          }
        }
      }
    }
    this.cache = entries;
    return entries;
  }

  /** Methods registered for a concrete path (":param" segments match any single segment). */
  methodsFor(path: string): string[] {
    const segments = path.split('/').filter(Boolean);
    return this.routes()
      .filter((r) => {
        const pattern = r.path.split('/').filter(Boolean);
        return (
          pattern.length === segments.length &&
          pattern.every((p, i) => p.startsWith(':') || p === segments[i])
        );
      })
      .map((r) => r.method);
  }
}

export function isAdminPath(path: string): boolean {
  return path === ADMIN_PREFIX || path.startsWith(`${ADMIN_PREFIX}/`);
}
