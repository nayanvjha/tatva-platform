import { Module } from '@nestjs/common';
import { SeoController } from './seo.controller';

/** P8 sitemap data for the public web (SEO-007). */
@Module({ controllers: [SeoController] })
export class SeoModule {}
