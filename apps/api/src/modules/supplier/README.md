# Supplier module (EC-017)

The supplier side of the marketplace, first stage (TATVA-DOCS/36 Prompt 017, D-EC-1701 to D-EC-1711).

- `SupplierAccessService` resolves the signed-in member's organisation on every `/supplier/*` call
  (`catalogue_supplier_members`); 404 while `supplier_onboarding` is off, 403 `SUPPLIER_NOT_MEMBER`
  otherwise. Links a staff-added number to the account on its first web sign-in.
- `SupplierPortalService`: home counts, profile proposal (published by staff), products, sources, team.
- Uploads go through `CatalogueIngestService` (EC-005 J-40): own permitted source only, check first,
  every product into review.
- `SupplierEnquiriesService`: "Ask the supplier" with consent; the supplier answers or closes.
- `SupplierAdminService`: staff add and remove members, publish or send back profile changes.

No review, rating or price is stored or answered here (D-EC-10, D-EC-0601).
