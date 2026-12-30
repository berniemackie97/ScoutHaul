import { Ionicons } from '@expo/vector-icons';
import { memo, type Dispatch } from 'react';
import { StyleSheet, View } from 'react-native';
import type { ItemAttribute, ItemField, ItemProfile } from '../../api/inventory';
import { ExpandableSection } from '../../components/ExpandableSection';
import { MultiSelectField, SelectField, type SelectOption } from '../../components/SelectField';
import { StatusPill } from '../../components/StatusPill';
import { Text } from '../../components/Text';
import { TextField } from '../../components/TextField';
import { radius, spacing } from '../../components/theme';
import { useAppTheme } from '../../context/ThemeContext';
import {
  authenticityStatusOptions,
  completenessStatusOptions,
  damageSeverityOptions,
  damageTypeOptions,
  dimensionUnitOptions,
  functionalStatusOptions,
  ownershipOptions,
  packagingStatusOptions,
  weightUnitOptions,
} from '../../domain/inventoryOptions';
import type {
  DimensionUnit,
  InventoryAuthenticityStatus,
  InventoryCompletenessStatus,
  InventoryFunctionalStatus,
  InventoryOwnershipType,
  InventoryPackagingStatus,
  WeightUnit,
} from '../../domain/types';
import type { ProjectedMargin } from './completeness';
import { fieldSpec, isListAttribute } from './itemProfiles';
import { referenceOptions } from './referenceOptions';
import type { InventoryFormAction, InventoryFormState } from './formState';

const MAX_COLORS = 2;

function fieldVisible(profile: ItemProfile | null, field: ItemField) {
  return profile === null || fieldSpec(profile, field) !== undefined;
}

function fieldLabel(profile: ItemProfile | null, field: ItemField, fallback: string) {
  return (profile ? fieldSpec(profile, field)?.label : undefined) ?? fallback;
}

export const EssentialsSection = memo(function EssentialsSection({
  title,
  description,
  category,
  brand,
  model,
  colors,
  condition,
  titleError,
  filledCount,
  profile,
  controlledCategories,
  controlledBrands,
  controlledModels,
  controlledColors,
  controlledConditions,
  onTitleBlur,
  dispatch,
}: {
  title: string;
  description: string;
  category: string;
  brand: string;
  model: string;
  colors: string[];
  condition: string;
  titleError: string | null;
  filledCount: number;
  profile: ItemProfile | null;
  controlledCategories: SelectOption[];
  controlledBrands: SelectOption[];
  controlledModels: SelectOption[];
  controlledColors: SelectOption[];
  controlledConditions: SelectOption[];
  onTitleBlur: () => void;
  dispatch: Dispatch<InventoryFormAction>;
}) {
  return (
    <ExpandableSection title="Item Info" icon="cube-outline" defaultExpanded filledCount={filledCount} totalCount={4}>
      <TextField
        label="Title"
        value={title}
        onChangeText={(value) => dispatch({ type: 'set', field: 'title', value })}
        onBlur={onTitleBlur}
        placeholder="What is this item?"
        error={titleError}
      />
      <TextField
        label="Description"
        value={description}
        onChangeText={(value) => dispatch({ type: 'set', field: 'description', value })}
        placeholder="Details, color, size, model year..."
        multiline
      />
      <SelectField
        label="Category"
        value={category}
        options={controlledCategories}
        onChange={(value) => dispatch({ type: 'setCategory', category: value })}
        placeholder="Select category..."
        searchable
      />
      <View style={styles.row}>
        <SelectField
          label={profile?.brandLabel ?? 'Brand'}
          value={brand}
          options={controlledBrands}
          onChange={(value) => dispatch({ type: 'setBrand', brand: value })}
          placeholder="Select or search..."
          searchable
          containerStyle={styles.flex}
        />
        {fieldVisible(profile, 'Model') ? (
          <SelectField
            label={fieldLabel(profile, 'Model', 'Model')}
            value={model}
            options={controlledModels}
            onChange={(value) => dispatch({ type: 'set', field: 'model', value })}
            placeholder="Select or search..."
            searchable
            containerStyle={styles.flex}
          />
        ) : null}
      </View>
      {fieldVisible(profile, 'Color') ? (
        <MultiSelectField
          label="Colors"
          values={colors}
          options={controlledColors}
          max={MAX_COLORS}
          onChange={(value) => dispatch({ type: 'set', field: 'colors', value })}
          placeholder="Select colors..."
          searchable
        />
      ) : null}
      <SelectField
        label="Condition"
        value={condition}
        options={controlledConditions}
        onChange={(value) => dispatch({ type: 'set', field: 'condition', value })}
        placeholder="Select condition..."
        required
      />
    </ExpandableSection>
  );
});

export const ConditionSection = memo(function ConditionSection({
  functionalStatus,
  completenessStatus,
  authenticityStatus,
  packagingStatus,
  profile,
  dispatch,
}: {
  functionalStatus: InventoryFunctionalStatus;
  completenessStatus: InventoryCompletenessStatus;
  authenticityStatus: InventoryAuthenticityStatus;
  packagingStatus: InventoryPackagingStatus;
  profile: ItemProfile | null;
  dispatch: Dispatch<InventoryFormAction>;
}) {
  const controls = (
    [
      {
        field: 'FunctionalStatus' as const,
        fallback: 'Working condition',
        value: functionalStatus,
        options: functionalStatusOptions,
        answered: functionalStatus !== 'Unknown',
        onChange: (value: string) =>
          dispatch({ type: 'set', field: 'functionalStatus', value: value as InventoryFunctionalStatus }),
      },
      {
        field: 'CompletenessStatus' as const,
        fallback: 'Completeness',
        value: completenessStatus,
        options: completenessStatusOptions,
        answered: completenessStatus !== 'Unknown',
        onChange: (value: string) =>
          dispatch({ type: 'set', field: 'completenessStatus', value: value as InventoryCompletenessStatus }),
      },
      {
        field: 'AuthenticityStatus' as const,
        fallback: 'Authenticity',
        value: authenticityStatus,
        options: authenticityStatusOptions,
        answered: authenticityStatus !== 'NotAssessed',
        onChange: (value: string) =>
          dispatch({ type: 'set', field: 'authenticityStatus', value: value as InventoryAuthenticityStatus }),
      },
      {
        field: 'PackagingStatus' as const,
        fallback: 'Packaging',
        value: packagingStatus,
        options: packagingStatusOptions,
        answered: packagingStatus !== 'NotApplicable',
        onChange: (value: string) =>
          dispatch({ type: 'set', field: 'packagingStatus', value: value as InventoryPackagingStatus }),
      },
    ] as const
  )
    .filter((control) => fieldVisible(profile, control.field))
    .map((control) => ({ ...control, label: fieldLabel(profile, control.field, control.fallback) }));

  if (controls.length === 0) return null;

  return (
    <ExpandableSection
      title="Condition controls"
      icon="shield-checkmark-outline"
      filledCount={controls.filter((control) => control.answered).length}
      totalCount={controls.length}
    >
      {controls.map((control) => (
        <SelectField
          key={control.field}
          label={control.label}
          value={control.value}
          options={control.options}
          onChange={control.onChange}
          clearable={false}
        />
      ))}
    </ExpandableSection>
  );
});

export const PhysicalSection = memo(function PhysicalSection({
  barcode,
  manufacturerPartNumber,
  serialNumber,
  countryOfOrigin,
  manufactureYear,
  length,
  width,
  height,
  dimensionUnit,
  weight,
  weightUnit,
  filledCount,
  profile,
  controlledCountries,
  dispatch,
}: {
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
  filledCount: number;
  profile: ItemProfile | null;
  controlledCountries: SelectOption[];
  dispatch: Dispatch<InventoryFormAction>;
}) {
  return (
    <ExpandableSection title="Identifiers & physical data" icon="barcode-outline" filledCount={filledCount} totalCount={7}>
      <TextField
        label="Barcode / GTIN"
        value={barcode}
        onChangeText={(value) => dispatch({ type: 'set', field: 'barcode', value })}
        keyboardType="number-pad"
        placeholder="UPC, EAN, ISBN"
      />
      {fieldVisible(profile, 'ManufacturerPartNumber') || fieldVisible(profile, 'SerialNumber') ? (
        <View style={styles.row}>
          {fieldVisible(profile, 'ManufacturerPartNumber') ? (
            <TextField
              label={fieldLabel(profile, 'ManufacturerPartNumber', 'Manufacturer part #')}
              value={manufacturerPartNumber}
              onChangeText={(value) => dispatch({ type: 'set', field: 'manufacturerPartNumber', value })}
              placeholder="MPN, style code, part number"
              containerStyle={styles.flex}
            />
          ) : null}
          {fieldVisible(profile, 'SerialNumber') ? (
            <TextField
              label={fieldLabel(profile, 'SerialNumber', 'Serial number')}
              value={serialNumber}
              onChangeText={(value) => dispatch({ type: 'set', field: 'serialNumber', value })}
              placeholder="Serial, IMEI, service tag"
              containerStyle={styles.flex}
            />
          ) : null}
        </View>
      ) : null}
      {fieldVisible(profile, 'CountryOfOrigin') || fieldVisible(profile, 'ManufactureYear') ? (
        <View style={styles.row}>
          {fieldVisible(profile, 'CountryOfOrigin') ? (
            <SelectField
              label={fieldLabel(profile, 'CountryOfOrigin', 'Country of origin')}
              value={countryOfOrigin}
              options={controlledCountries}
              onChange={(value) => dispatch({ type: 'set', field: 'countryOfOrigin', value })}
              placeholder="Search countries..."
              searchable
              containerStyle={styles.flex}
            />
          ) : null}
          {fieldVisible(profile, 'ManufactureYear') ? (
            <TextField
              label={fieldLabel(profile, 'ManufactureYear', 'Manufacture year')}
              value={manufactureYear}
              onChangeText={(value) => dispatch({ type: 'set', field: 'manufactureYear', value })}
              keyboardType="number-pad"
              placeholder="YYYY"
              containerStyle={styles.flex}
            />
          ) : null}
        </View>
      ) : null}
      <View style={styles.row}>
        <TextField
          label="Length"
          value={length}
          onChangeText={(value) => dispatch({ type: 'set', field: 'length', value })}
          keyboardType="decimal-pad"
          placeholder="0"
          containerStyle={styles.flex}
        />
        <TextField
          label="Width"
          value={width}
          onChangeText={(value) => dispatch({ type: 'set', field: 'width', value })}
          keyboardType="decimal-pad"
          placeholder="0"
          containerStyle={styles.flex}
        />
        <TextField
          label="Height"
          value={height}
          onChangeText={(value) => dispatch({ type: 'set', field: 'height', value })}
          keyboardType="decimal-pad"
          placeholder="0"
          containerStyle={styles.flex}
        />
      </View>
      <SelectField
        label="Dimension unit"
        value={dimensionUnit}
        options={dimensionUnitOptions}
        onChange={(value) => dispatch({ type: 'set', field: 'dimensionUnit', value: value as DimensionUnit })}
        clearable={false}
      />
      <View style={styles.row}>
        <TextField
          label="Weight"
          value={weight}
          onChangeText={(value) => dispatch({ type: 'set', field: 'weight', value })}
          keyboardType="decimal-pad"
          placeholder="0"
          containerStyle={styles.flex}
        />
        <SelectField
          label="Weight unit"
          value={weightUnit}
          options={weightUnitOptions}
          onChange={(value) => dispatch({ type: 'set', field: 'weightUnit', value: value as WeightUnit })}
          clearable={false}
          containerStyle={styles.flex}
        />
      </View>
    </ExpandableSection>
  );
});

export const SizeDetailsSection = memo(function SizeDetailsSection({
  sizeSystem,
  sizeValue,
  attributes,
  filledCount,
  totalCount,
  profile,
  profileAttributes,
  controlledSizeSystems,
  controlledSizes,
  dispatch,
}: {
  sizeSystem: string;
  sizeValue: string;
  attributes: InventoryFormState['attributes'];
  filledCount: number;
  totalCount: number;
  profile: ItemProfile | null;
  profileAttributes: ItemAttribute[];
  controlledSizeSystems: SelectOption[];
  controlledSizes: SelectOption[];
  dispatch: Dispatch<InventoryFormAction>;
}) {
  if (totalCount <= 0) return null;

  return (
    <ExpandableSection
      title={profile && profile.key !== 'general' ? `${profile.label} details` : 'Size & details'}
      icon="resize-outline"
      filledCount={filledCount}
      totalCount={totalCount}
    >
      {fieldVisible(profile, 'Size') ? (
        <>
          <SelectField
            label="Size system"
            value={sizeSystem}
            options={controlledSizeSystems}
            onChange={(value) => dispatch({ type: 'setSizeSystem', sizeSystem: value })}
            placeholder="Select sizing..."
          />
          {sizeSystem ? (
            <SelectField
              label="Size"
              value={sizeValue}
              options={controlledSizes}
              onChange={(value) => dispatch({ type: 'set', field: 'sizeValue', value })}
              placeholder="Select size..."
              searchable
            />
          ) : null}
        </>
      ) : null}
      {profileAttributes.map((attribute) => {
        const stored = attributes[attribute.key];
        const setAttribute = (value: string | string[]) => dispatch({ type: 'setAttribute', key: attribute.key, value });
        const choices = (attribute.options ?? []).map((option) => ({ value: option, label: option }));
        if (isListAttribute(attribute)) {
          const values = Array.isArray(stored) ? stored : stored ? [stored] : [];
          return (
            <MultiSelectField
              key={attribute.key}
              label={attribute.label}
              values={values}
              options={referenceOptions(undefined, choices, values)}
              max={attribute.maxValues}
              onChange={setAttribute}
              searchable
            />
          );
        }
        const value = Array.isArray(stored) ? (stored[0] ?? '') : (stored ?? '');
        return choices.length > 0 ? (
          <SelectField
            key={attribute.key}
            label={attribute.label}
            value={value}
            options={referenceOptions(undefined, choices, value)}
            onChange={setAttribute}
            searchable={choices.length > 8}
          />
        ) : (
          <TextField key={attribute.key} label={attribute.label} value={value} onChangeText={setAttribute} />
        );
      })}
    </ExpandableSection>
  );
});

export const PricingSection = memo(function PricingSection({
  purchasePrice,
  estimatedSalePrice,
  appraisalHint,
  filledCount,
  projectedMargin,
  dispatch,
}: {
  purchasePrice: string;
  estimatedSalePrice: string;
  appraisalHint?: string;
  filledCount: number;
  projectedMargin: ProjectedMargin | null;
  dispatch: Dispatch<InventoryFormAction>;
}) {
  const { colors: c } = useAppTheme();
  return (
    <ExpandableSection
      title="Pricing"
      icon="cash-outline"
      filledCount={filledCount}
      totalCount={2}
      badge={projectedMargin ? `${projectedMargin.pct}%` : undefined}
    >
      <View style={styles.row}>
        <TextField
          label="Purchase price"
          value={purchasePrice}
          onChangeText={(value) => dispatch({ type: 'set', field: 'purchasePrice', value })}
          keyboardType="decimal-pad"
          prefix="$"
          placeholder="0.00"
          containerStyle={styles.flex}
        />
        <TextField
          label="Est. sale price"
          value={estimatedSalePrice}
          onChangeText={(value) => dispatch({ type: 'set', field: 'estimatedSalePrice', value })}
          keyboardType="decimal-pad"
          prefix="$"
          placeholder="0.00"
          containerStyle={styles.flex}
          hint={appraisalHint}
        />
      </View>
      {projectedMargin ? (
        <View style={[styles.marginBar, { backgroundColor: projectedMargin.positive ? c.successLight : c.dangerLight }]}>
          <Ionicons
            name={projectedMargin.positive ? 'trending-up' : 'trending-down'}
            size={18}
            color={projectedMargin.positive ? c.success : c.danger}
          />
          <Text variant="bodyBold" color={projectedMargin.positive ? c.successDark : c.dangerDark}>
            ${Math.abs(projectedMargin.profit).toFixed(2)} {projectedMargin.positive ? 'profit' : 'loss'}
          </Text>
          <StatusPill
            label={`${projectedMargin.pct}% margin`}
            tone={projectedMargin.positive ? 'success' : 'danger'}
            size="sm"
          />
        </View>
      ) : null}
    </ExpandableSection>
  );
});

export const WorkSection = memo(function WorkSection({
  ownershipType,
  storageLocation,
  accessories,
  missingParts,
  testingNotes,
  cleaningNotes,
  listingNotes,
  filledCount,
  controlledStorageLocations,
  dispatch,
}: {
  ownershipType: InventoryOwnershipType;
  storageLocation: string;
  accessories: string;
  missingParts: string;
  testingNotes: string;
  cleaningNotes: string;
  listingNotes: string;
  filledCount: number;
  controlledStorageLocations: SelectOption[];
  dispatch: Dispatch<InventoryFormAction>;
}) {
  return (
    <ExpandableSection title="Item Work" icon="construct-outline" filledCount={filledCount} totalCount={7}>
      <SelectField
        label="Ownership"
        value={ownershipType}
        options={ownershipOptions}
        onChange={(value) => dispatch({ type: 'set', field: 'ownershipType', value: value as InventoryOwnershipType })}
        clearable={false}
      />
      <SelectField
        label="Storage / bin location"
        value={storageLocation}
        options={controlledStorageLocations}
        onChange={(value) => dispatch({ type: 'set', field: 'storageLocation', value })}
        placeholder="Select approved storage location..."
        searchable
      />
      <TextField
        label="Accessories included"
        value={accessories}
        onChangeText={(value) => dispatch({ type: 'set', field: 'accessories', value })}
        multiline
        placeholder="Charger, box, manual, extra parts"
      />
      <TextField
        label="Missing parts"
        value={missingParts}
        onChangeText={(value) => dispatch({ type: 'set', field: 'missingParts', value })}
        multiline
        placeholder="No remote, missing laces, no box"
      />
      <TextField
        label="Testing notes"
        value={testingNotes}
        onChangeText={(value) => dispatch({ type: 'set', field: 'testingNotes', value })}
        multiline
        placeholder="Powers on, buttons tested, untested"
      />
      <TextField
        label="Cleaning notes"
        value={cleaningNotes}
        onChangeText={(value) => dispatch({ type: 'set', field: 'cleaningNotes', value })}
        multiline
        placeholder="Needs wash, wipe down, odor treatment"
      />
      <TextField
        label="Listing notes"
        value={listingNotes}
        onChangeText={(value) => dispatch({ type: 'set', field: 'listingNotes', value })}
        multiline
        placeholder="Keywords, bundle notes, listing reminders"
      />
    </ExpandableSection>
  );
});

export const DamageSection = memo(function DamageSection({
  damageType,
  damageSeverity,
  damageNote,
  filledCount,
  dispatch,
}: {
  damageType: string;
  damageSeverity: string;
  damageNote: string;
  filledCount: number;
  dispatch: Dispatch<InventoryFormAction>;
}) {
  return (
    <ExpandableSection title="Damage / Issues" icon="warning-outline" filledCount={filledCount} totalCount={3}>
      <SelectField
        label="Issue type"
        value={damageType}
        options={damageTypeOptions}
        onChange={(value) => dispatch({ type: 'set', field: 'damageType', value })}
        placeholder="Select issue type..."
      />
      <SelectField
        label="Severity"
        value={damageSeverity}
        options={damageSeverityOptions}
        onChange={(value) => dispatch({ type: 'set', field: 'damageSeverity', value })}
        placeholder="Select severity..."
      />
      <TextField
        label="Damage note"
        value={damageNote}
        onChangeText={(value) => dispatch({ type: 'set', field: 'damageNote', value })}
        multiline
        placeholder="Where it is, how visible, whether it affects function"
      />
    </ExpandableSection>
  );
});

export const NotesSection = memo(function NotesSection({
  notes,
  dispatch,
}: {
  notes: string;
  dispatch: Dispatch<InventoryFormAction>;
}) {
  return (
    <ExpandableSection title="Notes" icon="document-text-outline">
      <TextField
        label="Notes"
        value={notes}
        onChangeText={(value) => dispatch({ type: 'set', field: 'notes', value })}
        multiline
        placeholder="Anything else worth remembering"
      />
    </ExpandableSection>
  );
});

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    gap: spacing.md,
  },
  flex: {
    flex: 1,
  },
  marginBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    padding: spacing.md,
    borderRadius: radius.md,
  },
});
