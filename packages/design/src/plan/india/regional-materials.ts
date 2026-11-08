import { type FigureBasis } from './sources';

/**
 * DS-051 sub-task 5: short regional material notes. Each names materials commonly used in a
 * region, with a source per note; a note without a source is not included. The region groups are
 * Tatva's plain grouping for the brief (they loosely follow the zonal councils, and "coastal"
 * cuts across them). `plan_material_id` links to a `PLAN_MATERIALS` swatch where one is
 * equivalent (the DS-033 catalogue does not exist yet). No price, ever.
 */

export type MaterialRegion = 'north' | 'south' | 'east' | 'west' | 'north_east' | 'coastal';

export interface RegionalMaterialNote {
  id: string;
  region: MaterialRegion;
  /** The states the source names. */
  states: readonly string[];
  material: string;
  use: string;
  note: string;
  source: FigureBasis;
  plan_material_id: string | null;
}

export const MATERIAL_REGION_LABEL: Record<MaterialRegion, string> = {
  north: 'North',
  south: 'South',
  east: 'East',
  west: 'West',
  north_east: 'North-east',
  coastal: 'Coastal',
};

export const REGIONAL_MATERIAL_NOTES: readonly RegionalMaterialNote[] = [
  {
    id: 'RMN-N-01',
    region: 'north',
    states: ['Rajasthan'],
    material: 'Kota stone (greenish-grey limestone)',
    use: 'Flooring and cladding',
    note: 'Quarried mainly in the Kota, Jhalawar and Chittorgarh districts and widely used for floors.',
    source: { source_id: 'ibm-imy-2019-dimension-stones', clause: '3. Dimension limestone' },
    plan_material_id: 'kota-stone',
  },
  {
    id: 'RMN-N-02',
    region: 'north',
    states: ['Rajasthan'],
    material: 'Makrana marble',
    use: 'Flooring and wall finishes',
    note: 'A registered Geographical Indication for natural goods from Rajasthan.',
    source: { source_id: 'gi-405-makrana-marble' },
    plan_material_id: 'marble-white',
  },
  {
    id: 'RMN-N-03',
    region: 'north',
    states: ['Rajasthan'],
    material: 'Jaisalmer yellow limestone',
    use: 'Slabs and tiles; polishes well and is also called yellow marble',
    note: 'Quarried as blocks near Jaisalmer and sawn into slabs and tiles.',
    source: { source_id: 'ibm-imy-2019-dimension-stones', clause: '3. Dimension limestone' },
    plan_material_id: null,
  },
  {
    id: 'RMN-N-04',
    region: 'north',
    states: ['Himachal Pradesh'],
    material: 'Slate',
    use: 'Roofing tiles, flooring and cladding',
    note: 'Found in the Himalayan region; Himachal Pradesh reports slate production.',
    source: { source_id: 'ibm-imy-2019-dimension-stones', clause: '1. Slate' },
    plan_material_id: null,
  },
  {
    id: 'RMN-S-01',
    region: 'south',
    states: ['Karnataka'],
    material: 'Shahabad stone (limestone)',
    use: 'Flooring',
    note: 'Quarried in the Kalaburagi and Belagavi districts.',
    source: { source_id: 'ibm-imy-2019-dimension-stones', clause: '3. Dimension limestone' },
    plan_material_id: null,
  },
  {
    id: 'RMN-S-02',
    region: 'south',
    states: ['Andhra Pradesh'],
    material: 'Kadapa (Cuddapah) stone (limestone)',
    use: 'Flooring',
    note: 'A trade name for limestone from Andhra Pradesh, used mainly for interior floors.',
    source: { source_id: 'ibm-imy-2019-dimension-stones', clause: '3. Dimension limestone' },
    plan_material_id: null,
  },
  {
    id: 'RMN-E-01',
    region: 'east',
    states: ['Odisha'],
    material: 'Laterite',
    use: 'Bricks and blocks for house walls, and paving',
    note: 'Quarried in large quantities in Odisha and used as bricks in houses.',
    source: { source_id: 'ibm-imy-2019-dimension-stones', clause: '4. Other dimensional stones' },
    plan_material_id: null,
  },
  {
    id: 'RMN-W-01',
    region: 'west',
    states: ['Maharashtra', 'Gujarat'],
    material: 'Basalt',
    use: 'Building stone',
    note: 'Large deposits in Maharashtra and Gujarat, used as building stone since ancient times.',
    source: { source_id: 'ibm-imy-2019-dimension-stones', clause: '4. Other dimensional stones' },
    plan_material_id: null,
  },
  {
    id: 'RMN-NE-01',
    region: 'north_east',
    states: ['Assam', 'Sikkim'],
    material: 'Bamboo or timber frames with ikra reed panels (Assam-type house)',
    use: 'Light walls plastered with mud or mortar, under corrugated iron or thatch roofs',
    note: 'A traditional light house type of the region, reported to have done well in past earthquakes.',
    source: { source_id: 'whe-154-assam-type-house' },
    plan_material_id: null,
  },
  {
    id: 'RMN-C-01',
    region: 'coastal',
    states: ['Kerala', 'Karnataka', 'Goa'],
    material: 'Laterite',
    use: 'Masonry blocks for light structures, partition and boundary walls',
    note: 'Soft when quarried and hardens in air; a weak stone, so not for heavy loads (IS 3620:1979 covers laterite masonry).',
    source: { source_id: 'ibm-imy-2022-laterite', clause: 'Uses and specifications' },
    plan_material_id: null,
  },
];

/** The notes for one region. */
export function materialNotesFor(region: MaterialRegion): RegionalMaterialNote[] {
  return REGIONAL_MATERIAL_NOTES.filter((n) => n.region === region);
}
