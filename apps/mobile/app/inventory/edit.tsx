import { Ionicons } from '@expo/vector-icons';
import { router, useLocalSearchParams } from 'expo-router';
import { StyleSheet, View } from 'react-native';
import { Button } from '../../src/components/Button';
import { ErrorBanner } from '../../src/components/ErrorBanner';
import { ExpandableSection } from '../../src/components/ExpandableSection';
import { LoadingState } from '../../src/components/LoadingState';
import { QueuedBanner } from '../../src/components/QueuedBanner';
import { Screen } from '../../src/components/Screen';
import { SelectField } from '../../src/components/SelectField';
import { Text } from '../../src/components/Text';
import { radius, spacing } from '../../src/components/theme';
import { useAppTheme } from '../../src/context/ThemeContext';
import { inventoryStatusLabel } from '../../src/domain/inventoryOptions';
import type { InventoryStatus } from '../../src/domain/types';
import { ReadinessChecklist } from '../../src/features/inventory/ReadinessChecklist';
import type { InventoryEditParams } from '../../src/features/inventoryEdit/formState';
import { PhotoManager } from '../../src/features/inventoryEdit/PhotoManager';
import {
  ConditionSection,
  DamageSection,
  EssentialsSection,
  NotesSection,
  PhysicalSection,
  PricingSection,
  SizeDetailsSection,
  WorkSection,
} from '../../src/features/inventoryEdit/Sections';
import { useInventoryEditor } from '../../src/features/inventoryEdit/useInventoryEditor';

export default function EditInventoryScreen() {
  const { colors: c } = useAppTheme();
  const params = useLocalSearchParams<InventoryEditParams>();
  const editor = useInventoryEditor(params);
  const { form, dispatch, options, counts } = editor;

  if (editor.isLoading) {
    return (
      <Screen>
        <LoadingState message="Loading item..." />
      </Screen>
    );
  }

  return (
    <Screen>
      {editor.error ? <ErrorBanner message={editor.error} onRetry={() => void editor.save()} /> : null}
      {editor.queuedNotice ? <QueuedBanner message={editor.queuedNotice} /> : null}

      <PhotoManager
        photos={editor.photos}
        onTake={() => void editor.takePhoto()}
        onPick={() => void editor.pickPhotos()}
        onIdentify={editor.identifyItem}
        onRemove={editor.removePhoto}
        onSetHero={editor.setHero}
      />

      <ExpandableSection
        title={editor.isEdit ? 'Lifecycle stage' : 'Starting stage'}
        icon="git-branch-outline"
        defaultExpanded
        badge={inventoryStatusLabel(form.status)}
      >
        {editor.isCommerceManagedStage ? (
          <View style={[styles.lifecycleNotice, { backgroundColor: c.surfaceAlt, borderColor: c.borderLight }]}>
            <View style={styles.lifecycleNoticeText}>
              <Text variant="bodyBold">Controlled by Orders</Text>
              <Text variant="caption">
                This item is {inventoryStatusLabel(form.loadedStatus)}. Sale, fulfillment, and return stages must move through the order workspace.
              </Text>
            </View>
            <Button label="Open Orders" icon="receipt-outline" size="sm" variant="secondary" onPress={() => router.push('/(tabs)/orders')} />
          </View>
        ) : (
          <>
            <SelectField
              label={editor.isEdit ? 'Current stage' : 'Starting stage'}
              value={form.status}
              options={options.statuses}
              onChange={(value) => dispatch({ type: 'set', field: 'status', value: value as InventoryStatus })}
              placeholder="Select stage..."
              searchable
              clearable={false}
            />
            <ReadinessChecklist targetStatus={form.status} facts={editor.readinessFacts} />
            {editor.blockedReadyToList ? (
              <View style={[styles.blockerBox, { borderColor: c.warning, backgroundColor: c.warningLight }]}>
                <Ionicons name="alert-circle-outline" size={16} color={c.warning} />
                <Text variant="caption" color={c.warningDark}>
                  Resolve the blocker{editor.readinessBlockingItems.length === 1 ? '' : 's'} before moving this item to Ready to list or Listed.
                </Text>
              </View>
            ) : null}
          </>
        )}
      </ExpandableSection>

      <EssentialsSection
        title={form.title}
        description={form.description}
        category={form.category}
        brand={form.brand}
        model={form.model}
        colors={form.colors}
        condition={form.condition}
        titleError={editor.titleError}
        filledCount={counts.essentials}
        profile={editor.profile}
        controlledCategories={options.categories}
        controlledBrands={options.brands}
        controlledModels={options.models}
        controlledColors={options.colors}
        controlledConditions={options.conditions}
        onTitleBlur={editor.handleTitleBlur}
        dispatch={dispatch}
      />

      <ConditionSection
        functionalStatus={form.functionalStatus}
        completenessStatus={form.completenessStatus}
        authenticityStatus={form.authenticityStatus}
        packagingStatus={form.packagingStatus}
        profile={editor.profile}
        dispatch={dispatch}
      />

      <PhysicalSection
        barcode={form.barcode}
        manufacturerPartNumber={form.manufacturerPartNumber}
        serialNumber={form.serialNumber}
        countryOfOrigin={form.countryOfOrigin}
        manufactureYear={form.manufactureYear}
        length={form.length}
        width={form.width}
        height={form.height}
        dimensionUnit={form.dimensionUnit}
        weight={form.weight}
        weightUnit={form.weightUnit}
        filledCount={counts.physical}
        profile={editor.profile}
        controlledCountries={options.countries}
        dispatch={dispatch}
      />

      <SizeDetailsSection
        sizeSystem={form.sizeSystem}
        sizeValue={form.sizeValue}
        attributes={form.attributes}
        filledCount={counts.details}
        totalCount={counts.detailsTotal}
        profile={editor.profile}
        profileAttributes={editor.profileAttributes}
        controlledSizeSystems={options.sizeSystems}
        controlledSizes={options.sizes}
        dispatch={dispatch}
      />

      <PricingSection
        purchasePrice={form.purchasePrice}
        estimatedSalePrice={form.estimatedSalePrice}
        appraisalHint={params.estimatedSalePrice ? 'From the appraisal' : undefined}
        filledCount={counts.pricing}
        projectedMargin={editor.projectedMargin}
        dispatch={dispatch}
      />

      <WorkSection
        ownershipType={form.ownershipType}
        storageLocation={form.storageLocation}
        accessories={form.accessories}
        missingParts={form.missingParts}
        testingNotes={form.testingNotes}
        cleaningNotes={form.cleaningNotes}
        listingNotes={form.listingNotes}
        filledCount={counts.work}
        controlledStorageLocations={options.storageLocations}
        dispatch={dispatch}
      />

      <DamageSection
        damageType={form.damageType}
        damageSeverity={form.damageSeverity}
        damageNote={form.damageNote}
        filledCount={counts.damage}
        dispatch={dispatch}
      />

      <NotesSection notes={form.notes} dispatch={dispatch} />

      <Button
        label={editor.isSaving ? 'Saving...' : editor.isEdit ? 'Update Item' : 'Add to Inventory'}
        icon={editor.isEdit ? 'save-outline' : 'add-circle-outline'}
        size="lg"
        fullWidth
        disabled={editor.isSaving}
        onPress={() => void editor.save()}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  lifecycleNotice: {
    borderWidth: 1,
    borderRadius: radius.md,
    padding: spacing.md,
    gap: spacing.md,
  },
  lifecycleNoticeText: { gap: spacing.xs },
  blockerBox: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    borderRadius: radius.md,
    padding: spacing.md,
    gap: spacing.sm,
  },
});
