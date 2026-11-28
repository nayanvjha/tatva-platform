import { describe, expect, it } from 'vitest';
import { CATALOGUE_ROOM_SHORTCUTS } from './catalogue-browse';
import {
  CreateRoomRedesign,
  REDESIGN_RULES,
  ReviseRoomRedesign,
  redesignInstruction,
} from './room-redesign';
import {
  MATCH_LABEL_TEXT,
  ProductMatchLabel,
  RedesignProductLine,
  RedesignRoom,
  REDESIGN_ROOM_LABEL,
  redesignCategories,
  redesignProductSentence,
} from './room-redesign-products';

const ID = '00000000-0000-4000-8000-000000000001';

describe('EC-010 product-aware redesign contracts', () => {
  it('keeps the rooms equal to the products home shortcuts', () => {
    expect([...RedesignRoom.options].sort()).toEqual(
      CATALOGUE_ROOM_SHORTCUTS.map((r) => r.id).sort(),
    );
    expect(REDESIGN_ROOM_LABEL.living).toBe('Living room');
  });

  it('uses exactly the four label words of spec 2.1', () => {
    expect(ProductMatchLabel.options).toEqual(['exact', 'similar', 'approximation', 'concept']);
    expect(Object.values(MATCH_LABEL_TEXT)).toEqual([
      'Exact product',
      'Similar product',
      'Tatva AI approximation',
      'Custom concept',
    ]);
  });

  it('cuts categories by how much change (D-EC-1001)', () => {
    expect(redesignCategories(null, 'makeover', [])).toEqual([]);
    expect(redesignCategories('living', 'refresh', [])).toEqual(['rug']);
    expect(redesignCategories('living', 'makeover', ['existing_furniture'])).toEqual(['rug']);
    expect(redesignCategories('kitchen', 'moderate', [])).toEqual(['appliance']);
    expect(redesignCategories('kitchen', 'makeover', [])).toEqual([
      'kitchen_base',
      'kitchen_wall',
      'appliance',
    ]);
    expect(redesignCategories('bath', null, [])).toEqual([]);
  });

  it('names reference images by category only, after the room (D-EC-1003)', () => {
    expect(redesignProductSentence([])).toBe('');
    const s = redesignProductSentence(['sofa', 'rug']);
    expect(s).toContain('The first image is the room.');
    expect(s).toContain('image 2 is a sofa, image 3 is a rug');
    const instruction = redesignInstruction({
      description: '',
      style_name: null,
      budget: null,
      keep: [],
      area: null,
      products: ['coffee_table'],
    });
    expect(instruction.startsWith(REDESIGN_RULES)).toBe(true);
    expect(instruction).toContain('image 2 is a coffee table');
  });

  it('allows at most three distinct products on a start or a revision', () => {
    expect(CreateRoomRedesign.safeParse({ set_id: ID, product_ids: [ID, ID] }).success).toBe(false);
    const four = [1, 2, 3, 4].map((n) => `00000000-0000-4000-8000-00000000000${n}`);
    expect(CreateRoomRedesign.safeParse({ set_id: ID, product_ids: four }).success).toBe(false);
    expect(CreateRoomRedesign.parse({ set_id: ID }).product_ids).toEqual([]);
    expect(
      ReviseRoomRedesign.parse({ from_file_id: ID, description: 'x' }).product_ids,
    ).toBeUndefined();
  });

  it('never carries a product on a Tatva AI approximation or a concept', () => {
    const line = {
      label: 'approximation',
      category: 'rug',
      category_label: 'Rugs',
      product: null,
      note: 'Drawn by Tatva AI. Not a real product.',
    };
    expect(RedesignProductLine.safeParse(line).success).toBe(true);
    expect(RedesignProductLine.safeParse({ ...line, label: 'exact' }).success).toBe(false);
  });
});
