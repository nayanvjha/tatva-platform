import { Module } from '@nestjs/common';
import { CatalogueModule } from '../catalogue/catalogue.module';
import { SupplierAccessService } from './supplier-access.service';
import { SupplierAdminController } from './supplier-admin.controller';
import { SupplierAdminService } from './supplier-admin.service';
import { SupplierEnquiriesService } from './supplier-enquiries.service';
import { SupplierMemberController } from './supplier-member.controller';
import { SupplierPortalController } from './supplier-portal.controller';
import { SupplierPortalService } from './supplier-portal.service';

/**
 * EC-017 (TATVA-DOCS/36 Prompt 017): the supplier side of the marketplace, first stage. Supplier
 * members, their web area (`/supplier`), "Ask the supplier" enquiries and the staff screens for
 * members and profile changes. Uploads go through the catalogue's EC-005 ingestion service; the
 * public supplier page lives in the catalogue module beside the product pages.
 */
@Module({
  imports: [CatalogueModule],
  controllers: [SupplierPortalController, SupplierMemberController, SupplierAdminController],
  providers: [
    SupplierAccessService,
    SupplierPortalService,
    SupplierEnquiriesService,
    SupplierAdminService,
  ],
})
export class SupplierModule {}
