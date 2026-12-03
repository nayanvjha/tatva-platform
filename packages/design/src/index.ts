export * from './geometry';
export * from './units';
export * from './rules';
export * from './rulebook';
export * from './scene';
export * from './outline';
export * from './library';
export * from './commands';
export * from './validate';
export * from './adapt';
export * from './nl-edit';
export * from './view3d';
export * from './quantities';
export * from './dna';
export * from './sizing';
export * from './brief';
export * from './tools';
export * from './guard';
export * from './export-dxf';
// DS-062: the shared DXF writer and layer standard (for DS-063 and DS-064 callers).
export {
  DXF_LAYER_STANDARD,
  DXF_LINETYPES,
  standardLayers,
  type DxfLayerDef,
  type DxfLayerName,
  type DxfLinetypeDef,
} from './dxf/layers';
export {
  DxfWriter,
  dxfDocument,
  dimension as dxfDimension,
  blockName as dxfBlockName,
  type DxfBlock,
  type DxfDocumentInput,
  type DxfVersion,
  DXF_VERSIONS,
  DEFAULT_DXF_VERSION,
} from './dxf/writer';
export { furnitureBlocks, furnitureBlockName, type DxfFurnitureItem } from './dxf/furniture';
export * from './export-gltf';
export * from './export/xlsx';
export * from './benchmark/index';
export * from './plan';
// SI-001: deterministic solar module (sun position and per-room sun estimate).
export * from './solar';
// SI-002: the surfaced, explainable Spatial Intelligence index assembler.
export * from './spatial';
// SI-003: plan capture (scale maths and the confirm-geometry gate).
export * from './capture';
// ARD 11: approximate room from a photo reading and typed sizes.
export * from './from-photo';
// T2-7b and T2-7c: the concept's furniture in the approximate room, and plain clearance lines.
export * from './from-concept';
export * from './clearance-lines';
// AI3-08: the dimensioned design specification (and AI3-02's room status, moved here).
export * from './design-spec';
export * from './furniture-spec';
// AI3-10: engineering checks (validation records) and the beam method.
export * from './beam';
export * from './engineering-checks';
export * from './spatial-plan';
export * from './modules';
export * from './panels';
