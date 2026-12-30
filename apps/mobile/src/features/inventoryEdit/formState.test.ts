import {
  buildInventoryRequest,
  buildKnownFactsContext,
  initialInventoryFormState,
  inventoryFormReducer,
} from './formState';

describe('inventoryEdit formState', () => {
  it('resets attributes when category changes and model when brand changes', () => {
    let state = initialInventoryFormState({ category: 'Shoes', brand: 'Nike', model: 'Air Max' });
    state = inventoryFormReducer(state, { type: 'setAttribute', key: 'material', value: 'Leather' });
    state = inventoryFormReducer(state, { type: 'setCategory', category: 'Electronics' });
    expect(state.category).toBe('Electronics');
    expect(state.attributes).toEqual({});

    state = inventoryFormReducer(state, { type: 'setBrand', brand: 'Sony' });
    expect(state.brand).toBe('Sony');
    expect(state.model).toBe('');
  });

  it('fills blanks on non-overwrite handoff and replaces on overwrite handoff', () => {
    const initial = initialInventoryFormState({ title: 'Existing Title', brand: '' });
    const handoff = {
      title: 'Scanned Title',
      brand: 'Canon',
      model: 'AE-1',
      category: 'Cameras',
      color: 'Silver',
      condition: 'Good',
      barcode: '123456',
      estimatedSalePrice: 180,
      photoUri: null,
      overwrite: false,
    };

    const filled = inventoryFormReducer(initial, { type: 'applyHandoff', handoff });
    expect(filled.title).toBe('Existing Title');
    expect(filled.brand).toBe('Canon');
    expect(filled.colors).toEqual(['Silver']);
    expect(filled.estimatedSalePrice).toBe('180');

    const overwritten = inventoryFormReducer(filled, {
      type: 'applyHandoff',
      handoff: { ...handoff, title: 'New Title', overwrite: true },
    });
    expect(overwritten.title).toBe('New Title');
  });

  it('builds known facts context and validates numeric fields on request build', () => {
    let state = initialInventoryFormState({ title: 'Camera', brand: 'Canon', color: 'Black' });
    expect(buildKnownFactsContext(state)).toContain('Brand: Canon');
    expect(buildKnownFactsContext(state)).toContain('Color: Black');

    state = inventoryFormReducer(state, { type: 'set', field: 'manufactureYear', value: '1200' });
    const invalid = buildInventoryRequest(state, {}, false);
    expect(invalid.body).toBeNull();
    expect(invalid.error).toMatch(/Manufacture year/i);
  });
});
