import type { CreateInventoryRequest } from '../../api/inventory';
import type {
  DimensionUnit,
  InventoryAuthenticityStatus,
  InventoryCompletenessStatus,
  InventoryFunctionalStatus,
  InventoryItem,
  InventoryOwnershipType,
  InventoryPackagingStatus,
  InventoryStatus,
  WeightUnit,
} from '../../domain/types';
import type { ScanHandoff } from '../appraisal/handoff';
import { parseOptionalNumber } from '../../utils/money';
import { parseAttributes, serializeAttributes, type AttributeMap } from './attributes';
import { parseOptionalValidatedNumber } from './validation';

export type InventoryEditParams = {
  id?: string;
  title?: string;
  barcode?: string;
  brand?: string;
  model?: string;
  category?: string;
  color?: string;
  photoUri?: string;
  productIdentityId?: string;
  estimatedSalePrice?: string;
  purchasePrice?: string;
  condition?: string;
  sourcingTripId?: string;
  sourcingTripStopId?: string;
};

export type InventoryFormState = {
  status: InventoryStatus;
  loadedStatus: InventoryStatus | null;
  title: string;
  description: string;
  condition: string;
  category: string;
  brand: string;
  model: string;
  colors: string[];
  sizeSystem: string;
  sizeValue: string;
  attributes: AttributeMap;
  storageLocation: string;
  accessories: string;
  missingParts: string;
  testingNotes: string;
  cleaningNotes: string;
  listingNotes: string;
  ownershipType: InventoryOwnershipType;
  functionalStatus: InventoryFunctionalStatus;
  completenessStatus: InventoryCompletenessStatus;
  authenticityStatus: InventoryAuthenticityStatus;
  packagingStatus: InventoryPackagingStatus;
  damageType: string;
  damageSeverity: string;
  damageNote: string;
  purchasePrice: string;
  estimatedSalePrice: string;
  barcode: string;
  manufacturerPartNumber: string;
  serialNumber: string;
  countryOfOrigin: string;
  manufactureYear: string;
  length: string;
  width: string;
  height: string;
  dimensionUnit: DimensionUnit;
  weight: string;
  weightUnit: WeightUnit;
  notes: string;
};

export type InventoryFormAction =
  | { type: 'set'; field: keyof InventoryFormState; value: InventoryFormState[keyof InventoryFormState] }
  | { type: 'setCategory'; category: string }
  | { type: 'setBrand'; brand: string }
  | { type: 'setSizeSystem'; sizeSystem: string }
  | { type: 'setAttribute'; key: string; value: string | string[] }
  | { type: 'hydrate'; item: InventoryItem }
  | { type: 'applyHandoff'; handoff: ScanHandoff };

export function initialInventoryFormState(params: InventoryEditParams): InventoryFormState {
  return {
    status: 'Draft',
    loadedStatus: null,
    title: params.title ?? '',
    description: '',
    condition: params.condition ?? '',
    category: params.category ?? '',
    brand: params.brand ?? '',
    model: params.model ?? '',
    colors: params.color ? [params.color] : [],
    sizeSystem: '',
    sizeValue: '',
    attributes: {},
    storageLocation: '',
    accessories: '',
    missingParts: '',
    testingNotes: '',
    cleaningNotes: '',
    listingNotes: '',
    ownershipType: 'Owned',
    functionalStatus: 'Unknown',
    completenessStatus: 'Unknown',
    authenticityStatus: 'NotAssessed',
    packagingStatus: 'NotApplicable',
    damageType: '',
    damageSeverity: '',
    damageNote: '',
    purchasePrice: params.purchasePrice ?? '',
    estimatedSalePrice: params.estimatedSalePrice ?? '',
    barcode: params.barcode ?? '',
    manufacturerPartNumber: '',
    serialNumber: '',
    countryOfOrigin: '',
    manufactureYear: '',
    length: '',
    width: '',
    height: '',
    dimensionUnit: 'Inches',
    weight: '',
    weightUnit: 'Ounces',
    notes: '',
  };
}

export function inventoryFormReducer(state: InventoryFormState, action: InventoryFormAction): InventoryFormState {
  switch (action.type) {
    case 'set':
      if (state[action.field] === action.value) return state;
      return { ...state, [action.field]: action.value };

    case 'setCategory':
      if (state.category === action.category) return state;
      return { ...state, category: action.category, attributes: {} };

    case 'setBrand':
      return { ...state, brand: action.brand, model: '' };

    case 'setSizeSystem':
      return { ...state, sizeSystem: action.sizeSystem, sizeValue: '' };

    case 'setAttribute':
      return { ...state, attributes: { ...state.attributes, [action.key]: action.value } };

    case 'hydrate': {
      const item = action.item;
      return {
        ...state,
        status: item.status,
        loadedStatus: item.status,
        title: item.title,
        description: item.description ?? '',
        condition: item.condition ?? '',
        category: item.category ?? '',
        brand: item.brand ?? '',
        model: item.model ?? '',
        colors: item.colors ?? [],
        sizeSystem: item.sizeSystem ?? '',
        sizeValue: item.sizeValue ?? '',
        attributes: parseAttributes(item.attributesJson),
        storageLocation: item.storageLocation ?? '',
        accessories: item.accessories ?? '',
        missingParts: item.missingParts ?? '',
        testingNotes: item.testingNotes ?? '',
        cleaningNotes: item.cleaningNotes ?? '',
        listingNotes: item.listingNotes ?? '',
        ownershipType: item.ownershipType ?? 'Owned',
        functionalStatus: item.functionalStatus ?? 'Unknown',
        completenessStatus: item.completenessStatus ?? 'Unknown',
        authenticityStatus: item.authenticityStatus ?? 'NotAssessed',
        packagingStatus: item.packagingStatus ?? 'NotApplicable',
        purchasePrice: item.purchasePrice != null ? String(item.purchasePrice) : '',
        estimatedSalePrice: item.estimatedSalePrice != null ? String(item.estimatedSalePrice) : '',
        barcode: item.barcode ?? '',
        manufacturerPartNumber: item.manufacturerPartNumber ?? '',
        serialNumber: item.serialNumber ?? '',
        countryOfOrigin: item.countryOfOrigin ?? '',
        manufactureYear: item.manufactureYear != null ? String(item.manufactureYear) : '',
        length: item.length != null ? String(item.length) : '',
        width: item.width != null ? String(item.width) : '',
        height: item.height != null ? String(item.height) : '',
        dimensionUnit: item.dimensionUnit ?? 'Inches',
        weight: item.weight != null ? String(item.weight) : '',
        weightUnit: item.weightUnit ?? 'Ounces',
        notes: item.notes ?? '',
      };
    }

    case 'applyHandoff': {
      const h = action.handoff;
      const apply = (cur: string, next: string | null) =>
        h.overwrite ? (next ?? cur) : cur.trim() ? cur : (next ?? cur);
      return {
        ...state,
        title: apply(state.title, h.title),
        brand: apply(state.brand, h.brand),
        model: apply(state.model, h.model),
        category: apply(state.category, h.category),
        colors: h.color && (h.overwrite || state.colors.length === 0) ? [h.color] : state.colors,
        condition: apply(state.condition, h.condition),
        barcode: apply(state.barcode, h.barcode),
        estimatedSalePrice: apply(
          state.estimatedSalePrice,
          h.estimatedSalePrice === null ? null : String(h.estimatedSalePrice),
        ),
      };
    }
  }
}

export function buildKnownFactsContext(state: InventoryFormState): string {
  const facts: string[] = [];
  if (state.brand.trim()) facts.push(`Brand: ${state.brand.trim()}`);
  if (state.title.trim()) facts.push(`Name/title: ${state.title.trim()}`);
  if (state.model.trim()) facts.push(`Model: ${state.model.trim()}`);
  if (state.manufacturerPartNumber.trim()) facts.push(`Manufacturer part number: ${state.manufacturerPartNumber.trim()}`);
  if (state.serialNumber.trim()) facts.push(`Serial number: ${state.serialNumber.trim()}`);
  if (state.barcode.trim()) facts.push(`Barcode / GTIN: ${state.barcode.trim()}`);
  if (state.category) facts.push(`Category: ${state.category}`);
  if (state.colors.length > 0) facts.push(`Color: ${state.colors.join(', ')}`);
  if (state.condition) facts.push(`Condition: ${state.condition}`);
  if (state.countryOfOrigin) facts.push(`Country of origin: ${state.countryOfOrigin}`);
  if (state.manufactureYear.trim()) facts.push(`Manufacture year: ${state.manufactureYear.trim()}`);
  const size = [state.sizeSystem, state.sizeValue.trim()].filter(Boolean).join(' ');
  if (size) facts.push(`Size: ${size}`);
  if (state.notes.trim()) facts.push(`Notes: ${state.notes.trim()}`);
  return facts.join('\n');
}

export function buildInventoryRequest(
  state: InventoryFormState,
  params: InventoryEditParams,
  isEdit: boolean,
): { body: CreateInventoryRequest; error: null } | { body: null; error: string } {
  const parsedManufactureYear = parseOptionalValidatedNumber(state.manufactureYear, 'Manufacture year', {
    integer: true,
    min: 1800,
    max: 2200,
  });
  const parsedLength = parseOptionalValidatedNumber(state.length, 'Length', { min: 0 });
  const parsedWidth = parseOptionalValidatedNumber(state.width, 'Width', { min: 0 });
  const parsedHeight = parseOptionalValidatedNumber(state.height, 'Height', { min: 0 });
  const parsedWeight = parseOptionalValidatedNumber(state.weight, 'Weight', { min: 0 });
  const validationError =
    parsedManufactureYear.error ??
    parsedLength.error ??
    parsedWidth.error ??
    parsedHeight.error ??
    parsedWeight.error;
  if (validationError) {
    return { body: null, error: validationError };
  }

  return {
    error: null,
    body: {
      title: state.title,
      category: state.category || null,
      brand: state.brand || null,
      model: state.model || null,
      colors: state.colors,
      condition: state.condition || null,
      sizeSystem: state.sizeSystem || null,
      sizeValue: state.sizeValue || null,
      attributesJson: serializeAttributes(state.attributes),
      measurementsJson: null,
      storageLocation: state.storageLocation || null,
      accessories: state.accessories || null,
      missingParts: state.missingParts || null,
      testingNotes: state.testingNotes || null,
      cleaningNotes: state.cleaningNotes || null,
      listingNotes: state.listingNotes || null,
      purchasePrice: parseOptionalNumber(state.purchasePrice),
      estimatedSalePrice: parseOptionalNumber(state.estimatedSalePrice),
      barcode: state.barcode || null,
      manufacturerPartNumber: state.manufacturerPartNumber.trim() || null,
      serialNumber: state.serialNumber.trim() || null,
      countryOfOrigin: state.countryOfOrigin || null,
      manufactureYear: parsedManufactureYear.value,
      length: parsedLength.value,
      width: parsedWidth.value,
      height: parsedHeight.value,
      dimensionUnit: state.dimensionUnit,
      weight: parsedWeight.value,
      weightUnit: state.weightUnit,
      notes: state.notes || null,
      description: state.description || null,
      productIdentityId: params.productIdentityId ?? null,
      sourcingTripId: params.sourcingTripId ?? null,
      sourcingTripStopId: params.sourcingTripStopId ?? null,
      sourceLocationId: null,
      ownershipType: state.ownershipType,
      functionalStatus: state.functionalStatus,
      completenessStatus: state.completenessStatus,
      authenticityStatus: state.authenticityStatus,
      packagingStatus: state.packagingStatus,
      status: isEdit ? null : state.status,
      sellerAskingPrice: null,
    },
  };
}
