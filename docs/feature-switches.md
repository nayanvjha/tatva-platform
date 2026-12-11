# Feature switches: intended staging and production states (MVP-T43)

Status: **proposed**, prepared 2026-12-09. Nothing here changes a switch. Generated from
`docs/feature-switches.json` by `node scripts/feature-switch-matrix.mjs doc --write`; edit the
JSON, never this page.

Production states read from /api/v1/app/features on 9 Dec 2026 (91 switches: 65 on, 14 off, 12 not set up), with the four switches outside MVP scope turned off and the registry rules applied (a switch whose requirement is off is off). Staging keeps the positions it had on 9 Dec 2026 (76 on, 12 off, 3 not set up): it is where work is tested, so the scope freeze does not turn anything off there. Not decided: the founder decides before any switch is changed.

92 switches. Intended staging: 80 on, 12 off.
Intended production: 65 on, 27 off.

Compare a live environment with this matrix (read-only):

```
node scripts/feature-switch-matrix.mjs check staging
node scripts/feature-switch-matrix.mjs check production --base https://<production API host>
```

A switch that is on but waits on something outside the code (a Tatva AI provider key, a rate
source) reads "not set up" live. The check counts it as on and lists it apart.

## Production changes the proposed scope asks for

| Switch | Title | Intended production | Why |
|---|---|---|---|
| `catalogue` | Product catalogue | off | Out of MVP scope per the 8 Dec scope review. Conflicts with the inventory, which lists F-44 Product catalogue browsing as Built and integrated (P2): founder to decide. |
| `product_search` | Product search | off | Off because it needs catalogue, which is off. |
| `product_matching` | Products matched to a design | off | Off because it needs catalogue, which is off. |
| `supplier_onboarding` | Supplier accounts | off | Supplier membership and portal are deferred beyond MVP (F-42, F-43). |
| `community` | Community posts | off | Member posts are not built (MVP-T2-4); out of MVP scope (F-13, P2). |
| `ai_workspace` | Tatva AI Redesign workspace | off | Tatva AI room designer workspace is blocked (F-24, P2) and out of MVP scope. |
| `ai_workspace_references` | Workspace reference pictures | off | Off because it needs ai_workspace, which is off. |
| `ai_workspace_edits` | Workspace change one part | off | Off because it needs ai_workspace, which is off. |
| `ai_workspace_chat` | Workspace chat | off | Off because it needs ai_workspace, which is off. |
| `ai_workspace_segmentation` | Workspace tap to select | off | Off because it needs ai_workspace_edits, which is off. |
| `ai_workspace_scene` | Workspace approximate room | off | Off because it needs ai_workspace, which is off. |
| `studio_workspace_v2` | Studio workspace tools | off | Off because it needs ai_workspace, which is off. |

A switch without a stored switch of its own (`own switch` no below) can only be turned off by a
staff override in the console, with a reason and an audit row (registry rule 3).

## Every switch

| Switch | Title | Area | Own switch | Staging | Production |
|---|---|---|---|---|---|
| `room_upload` | Room photo upload | Room photo and Tatva AI | no | on | on |
| `photo_analysis` | Room photo reading | Room photo and Tatva AI | yes | on | on |
| `ai_redesign` | Tatva AI room redesign | Room photo and Tatva AI | yes | on | on |
| `redesign_variations` | Several redesign versions | Room photo and Tatva AI | no | on | on |
| `catalogue` | Product catalogue | Products | yes | on | off |
| `product_search` | Product search | Products | no | on | off |
| `product_matching` | Products matched to a design | Products | no | on | off |
| `inspiration_feed` | Ideas feed | Ideas and boards | yes | on | on |
| `collections` | Boards | Ideas and boards | yes | on | on |
| `design_canvas` | Room designer | Room design | yes | on | on |
| `editor_2d` | 2D room editor | Room design | yes | on | on |
| `editor_3d` | 3D editor | Room design | no | off | off |
| `furniture_placement` | Placing furniture | Room design | no | on | on |
| `material_editing` | Changing materials | Room design | no | on | on |
| `vastu` | Vastu checks | House plans | no | on | on |
| `cost_estimation` | Cost estimate | House plans | no | on | on |
| `plan_generation` | House plans | House plans | yes | on | on |
| `design_exports` | Exports | Room design | yes | on | on |
| `sharing` | Sharing | Ideas and boards | no | on | on |
| `supplier_onboarding` | Supplier accounts | Products | no | on | off |
| `professional_workflows` | Professional Tatva AI drafts | People and projects | yes | on | on |
| `project_management` | Project record | People and projects | yes | on | on |
| `web_sign_in` | Web sign-in | Web | yes | on | on |
| `ai` | Tatva AI area | Tatva AI helpers | yes | on | on |
| `design_brief` | Brief from words | Tatva AI helpers | yes | on | on |
| `moodboard` | Tatva AI moodboard | Tatva AI helpers | yes | on | on |
| `design_assistant` | Design assistant | Tatva AI helpers | yes | on | on |
| `plan_ai` | Plan Tatva AI helpers | Tatva AI helpers | yes | on | on |
| `plan_generator_v2` | Plan generator version 2 | House plans | yes | on | on |
| `canvas_prefs` | Ideas preferences | Ideas and boards | yes | on | on |
| `licensed_content` | Licensed outside content | Ideas and boards | yes | off | on |
| `studio` | Design Studio browse | Design Studio | yes | on | on |
| `studio_foryou` | For you feed | Design Studio | yes | on | on |
| `studio_web` | Design Studio on the web | Design Studio | yes | on | on |
| `studio_facets` | Design Studio filters | Design Studio | yes | on | on |
| `community` | Community posts | Design Studio | yes | on | off |
| `portfolio_pairing` | Before and after pairs in portfolios | People and projects | yes | on | on |
| `plan_app_viewer` | Home plans in the phone app | House plans | yes | off | on |
| `spatial_index` | Spatial Intelligence index | House plans | yes | on | on |
| `spatial_capture` | Plan upload and confirm | House plans | yes | on | on |
| `spatial_findings` | Findings on the plan | House plans | yes | on | on |
| `spatial_recommendations` | Recommendations and rescore | House plans | yes | on | on |
| `spatial_report` | Spatial Snapshot report | House plans | yes | on | on |
| `spatial_simulation` | Sun-path and heatmaps | House plans | yes | on | on |
| `spatial_ai` | Spatial Tatva AI explanations | House plans | yes | on | on |
| `ai_workspace` | Tatva AI Redesign workspace | Room photo and Tatva AI | no | on | off |
| `ai_workspace_references` | Workspace reference pictures | Room photo and Tatva AI | no | on | off |
| `ai_workspace_edits` | Workspace change one part | Room photo and Tatva AI | no | on | off |
| `ai_workspace_chat` | Workspace chat | Room photo and Tatva AI | no | on | off |
| `ai_workspace_segmentation` | Workspace tap to select | Room photo and Tatva AI | no | on | off |
| `ai_workspace_scene` | Workspace approximate room | Room photo and Tatva AI | no | on | off |
| `ai_project_chat` | Project-aware chat | Room photo and Tatva AI | yes | on | off |
| `design_spec` | Design specification | Room photo and Tatva AI | yes | on | off |
| `furniture_spec` | Furniture spec | Room photo and Tatva AI | yes | on | off |
| `validation_records` | Engineering checks | Room photo and Tatva AI | yes | on | off |
| `spatial_plan` | Plan a room from its sizes | Room photo and Tatva AI | yes | on | off |
| `dataset_signals` | Revision reasons and preference pairs | Room photo and Tatva AI | yes | off | off |
| `studio_ux` | Studio layout | Room photo and Tatva AI | yes | on | off |
| `dark_theme` | Dark theme on the web | Web | yes | off | on |
| `web_member_shell` | Member area on the web | Web | yes | off | on |
| `site_editorial` | Editorial website | Web | yes | on | on |
| `design_collections` | Design collections | Web | yes | on | on |
| `design_collections_admin` | Collections console | Web | yes | on | on |
| `design_collections_app` | Collections in the app | Web | yes | on | on |
| `project_spine` | Projects and library | Web | yes | on | on |
| `image_edit` | Change one part of a picture | Room photo and Tatva AI | yes | off | on |
| `image_generate` | New picture from words | Room photo and Tatva AI | yes | off | on |
| `image_outpaint` | Extend a picture | Room photo and Tatva AI | yes | off | on |
| `image_enhance` | Improve a picture | Room photo and Tatva AI | yes | off | on |
| `image_upscale` | Enlarge a picture | Room photo and Tatva AI | yes | off | on |
| `studio_workspace_v2` | Studio workspace tools | Room photo and Tatva AI | yes | on | off |
| `canvas_web` | Creative Canvas | Web | yes | on | on |
| `canvas_interior_tools` | Canvas interior tools | Web | yes | on | on |
| `canvas_export` | Canvas export | Web | yes | on | on |
| `canvas_comments` | Canvas comments | Web | yes | on | on |
| `canvas_sharing` | Canvas sharing and versions | Web | yes | on | on |
| `canvas_realtime` | Canvas live editing | Web | yes | on | on |
| `canvas_phone` | Canvas on the phone | Ideas and boards | yes | on | on |
| `plan_input` | Plans from drawings | House plans | yes | on | on |
| `plan_tape_measure` | Plan wall lengths | House plans | yes | on | on |
| `plan_ceilings` | Plan ceilings and sun in 3D | House plans | yes | on | on |
| `plan_specification` | Plan exact product specification | House plans | yes | on | off |
| `plan_modules` | Plan modular kitchen cabinets | House plans | yes | on | off |
| `plan_panels` | Plan wall panels | House plans | yes | on | off |
| `estimate_fill_from_plan` | Estimate fill from plan | House plans | yes | on | off |
| `plan_saved_cameras` | Plan saved 3D views | House plans | yes | on | on |
| `plan_export_ifc` | Plan IFC4 export | House plans | yes | on | on |
| `plan_export_boq_xlsx` | Plan BOQ spreadsheet | House plans | yes | on | on |
| `credits` | Credits for Tatva AI runs | Room photo and Tatva AI | yes | off | off |
| `admin_job_failures` | Failed background jobs in the console | Web | yes | on | on |
| `board_brief` | Board to brief | Web | yes | on | off |
| `part_model` | Furniture part model | House plans | yes | on | off |

`part_model` also covers the piece exports (AHS-P03.5): `POST /plans/{id}/exports/part` (a GLB labelled "Geometry preview, not manufacturing-ready" and a STEP file labelled "Draft solid, not engineering-approved") and the web export dialog card. The web reads it from `PART_MODEL` (unset: the registry default, on in local and staging, off in production). Exports also need `features.plan_sheets`. To hide only the STEP draft, set `MANIFOLD_CAPABILITIES.step` to false in `@tatva/design`; the API then refuses it with `INVALID_STATE`.
