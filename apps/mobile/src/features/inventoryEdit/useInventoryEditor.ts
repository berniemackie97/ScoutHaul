import * as ImagePicker from 'expo-image-picker';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { Alert } from 'react-native';
import { api } from '../../api';
import type { InventoryReferenceData } from '../../api/inventory';
import { enqueueOperation } from '../../db/localStore';
import {
  categoryOptions,
  colorOptions,
  commerceManagedStatuses,
  conditionOptions,
  createInventoryStatusOptions,
  manualInventoryStatusOptions,
  sizeSystemOptions,
} from '../../domain/inventoryOptions';
import { readinessBlockers } from '../../domain/lifecycleReadiness';
import type { InventoryItem } from '../../domain/types';
import { takeScanHandoff } from '../appraisal/handoff';
import { invalidateResourceCache } from '../../hooks/useApiResource';
import { useHaptics } from '../../hooks/useHaptics';
import { isWorthQueueing } from '../../services/offlineWrites';
import { createLocalId } from '../../utils/id';
import { savePhoto } from '../../utils/photos';
import {
  damageFilled as countDamageFilled,
  detailsFilled as countDetailsFilled,
  essentialsFilled as countEssentialsFilled,
  physicalFilled as countPhysicalFilled,
  pricingFilled as countPricingFilled,
  projectedMargin as computeProjectedMargin,
  workFilled as countWorkFilled,
} from './completeness';
import {
  buildInventoryRequest,
  buildKnownFactsContext,
  initialInventoryFormState,
  inventoryFormReducer,
  type InventoryEditParams,
} from './formState';
import { fieldSpec, profileFor } from './itemProfiles';
import type { LocalPhoto } from './PhotoManager';
import { referenceOptions } from './referenceOptions';

function remotePhotoKey(photo: LocalPhoto): string {
  return photo.remoteId ? `id:${photo.remoteId}` : `url:${photo.uri}`;
}

export function useInventoryEditor(params: InventoryEditParams) {
  const haptics = useHaptics();
  const isEdit = Boolean(params.id);

  const [form, dispatch] = useReducer(inventoryFormReducer, params, initialInventoryFormState);
  const [isLoading, setIsLoading] = useState(isEdit);
  const [photos, setPhotos] = useState<LocalPhoto[]>([]);
  const [originalRemotePhotoRefs, setOriginalRemotePhotoRefs] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [queuedNotice, setQueuedNotice] = useState<string | null>(null);
  const [titleTouched, setTitleTouched] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [referenceData, setReferenceData] = useState<InventoryReferenceData | null>(null);

  const hasLoadedRef = useRef(false);
  const photosRef = useRef(photos);
  photosRef.current = photos;
  const formRef = useRef(form);
  formRef.current = form;

  const profile = useMemo(
    () => (referenceData ? profileFor(referenceData.profiles, form.category) : null),
    [referenceData, form.category],
  );
  const profileAttributes = useMemo(() => profile?.attributes ?? [], [profile]);
  const showsSize = profile === null || fieldSpec(profile, 'Size') !== undefined;

  const options = useMemo(
    () => ({
      categories: referenceOptions(referenceData?.categories, categoryOptions, form.category),
      conditions: referenceOptions(referenceData?.conditions, conditionOptions, form.condition),
      colors: referenceOptions(referenceData?.colors, colorOptions, form.colors),
      sizeSystems: referenceOptions(
        referenceData?.sizeSystems.filter((option) => !profile || profile.sizeSystems.includes(option.value)),
        sizeSystemOptions,
        form.sizeSystem,
      ),
      brands: referenceOptions(referenceData?.brands, [], form.brand),
      models: referenceOptions(
        referenceData?.models.filter((option) => !option.parentValue || !form.brand || option.parentValue === form.brand),
        [],
        form.model,
      ),
      sizes: referenceOptions(
        referenceData?.sizes.filter((option) => option.parentValue === form.sizeSystem),
        [],
        form.sizeValue,
      ),
      storageLocations: referenceOptions(referenceData?.storageLocations, [], form.storageLocation),
      countries: referenceOptions(referenceData?.countries, [], form.countryOfOrigin),
      statuses: isEdit ? manualInventoryStatusOptions : createInventoryStatusOptions,
    }),
    [
      referenceData,
      profile,
      isEdit,
      form.category,
      form.condition,
      form.colors,
      form.sizeSystem,
      form.brand,
      form.model,
      form.sizeValue,
      form.storageLocation,
      form.countryOfOrigin,
    ],
  );

  const isCommerceManagedStage = Boolean(form.loadedStatus && commerceManagedStatuses.includes(form.loadedStatus));

  useEffect(() => {
    let active = true;
    void api
      .inventoryReferenceData()
      .then((data) => {
        if (active) setReferenceData(data);
      })
      .catch(() => {
        /* Offline fallback remains intentionally available. */
      });
    return () => {
      active = false;
    };
  }, []);

  const counts = useMemo(
    () => ({
      essentials: countEssentialsFilled({
        title: form.title,
        condition: form.condition,
        category: form.category,
        brand: form.brand,
      }),
      pricing: countPricingFilled({ purchasePrice: form.purchasePrice, estimatedSalePrice: form.estimatedSalePrice }),
      details: countDetailsFilled({ sizeSystem: form.sizeSystem, sizeValue: form.sizeValue, attributes: form.attributes }),
      detailsTotal: (showsSize ? 2 : 0) + profileAttributes.length,
      physical: countPhysicalFilled({
        barcode: form.barcode,
        manufacturerPartNumber: form.manufacturerPartNumber,
        serialNumber: form.serialNumber,
        countryOfOrigin: form.countryOfOrigin,
        manufactureYear: form.manufactureYear,
        length: form.length,
        width: form.width,
        height: form.height,
        weight: form.weight,
      }),
      work: countWorkFilled({
        ownershipType: form.ownershipType,
        storageLocation: form.storageLocation,
        accessories: form.accessories,
        testingNotes: form.testingNotes,
        cleaningNotes: form.cleaningNotes,
        listingNotes: form.listingNotes,
        missingParts: form.missingParts,
      }),
      damage: countDamageFilled({
        damageType: form.damageType,
        damageSeverity: form.damageSeverity,
        damageNote: form.damageNote,
      }),
    }),
    [form, showsSize, profileAttributes.length],
  );

  const projectedMargin = useMemo(
    () => computeProjectedMargin(form.purchasePrice, form.estimatedSalePrice),
    [form.purchasePrice, form.estimatedSalePrice],
  );

  const readinessFacts = useMemo(
    () => ({
      profile,
      title: form.title,
      description: form.description,
      category: form.category,
      condition: form.condition,
      functionalStatus: form.functionalStatus,
      completenessStatus: form.completenessStatus,
      authenticityStatus: form.authenticityStatus,
      packagingStatus: form.packagingStatus,
      testingNotes: form.testingNotes,
      estimatedSalePrice: form.estimatedSalePrice,
      photoCount: photos.length,
    }),
    [profile, form, photos.length],
  );

  const readinessBlockingItems = useMemo(() => readinessBlockers(form.status, readinessFacts), [form.status, readinessFacts]);
  const blockedReadyToList = (form.status === 'ReadyToList' || form.status === 'Listed') && readinessBlockingItems.length > 0;

  const loadItem = useCallback(async (id: string) => {
    try {
      setIsLoading(true);
      const item = await api.inventoryItem(id);
      dispatch({ type: 'hydrate', item });
      const typedPhotos = item.photos ?? [];
      const remotePhotos =
        typedPhotos.length > 0
          ? typedPhotos.map((photo) => ({
              uri: photo.originalUrl,
              thumbnailUri: photo.thumbnailUrl,
              remoteId: photo.id,
              isHero: photo.isHero,
              isRemote: true,
            }))
          : (item.photoUrls ?? []).map((uri, index) => ({ uri, isHero: index === 0, isRemote: true }));
      setOriginalRemotePhotoRefs(remotePhotos.map(remotePhotoKey));
      setPhotos(remotePhotos);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to load item.');
    } finally {
      setIsLoading(false);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      if (params.photoUri && photosRef.current.length === 0) {
        setPhotos([{ uri: params.photoUri, isHero: true }]);
      }
    }, [params.photoUri]),
  );

  useFocusEffect(
    useCallback(() => {
      if (!isEdit || !params.id || hasLoadedRef.current) return;
      hasLoadedRef.current = true;
      void loadItem(params.id);
    }, [isEdit, params.id, loadItem]),
  );

  useFocusEffect(
    useCallback(() => {
      const h = takeScanHandoff();
      if (!h) return;
      dispatch({ type: 'applyHandoff', handoff: h });
      if (h.photoUri) {
        const uri = h.photoUri;
        setPhotos((prev) => (prev.some((p) => p.uri === uri) ? prev : [...prev, { uri, isHero: prev.length === 0 }]));
      }
      haptics.success();
    }, [haptics]),
  );

  const pickPhotos = useCallback(async () => {
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      allowsMultipleSelection: true,
      quality: 0.8,
      selectionLimit: 10,
    });
    if (result.canceled) return;
    const newPhotos: LocalPhoto[] = result.assets.map((asset) => ({ uri: asset.uri, isHero: false }));
    setPhotos((prev) => {
      const combined = [...prev, ...newPhotos];
      if (!combined.some((p) => p.isHero) && combined.length > 0) combined[0].isHero = true;
      return combined;
    });
    haptics.light();
  }, [haptics]);

  const takePhoto = useCallback(async () => {
    const perm = await ImagePicker.requestCameraPermissionsAsync();
    if (!perm.granted) return;
    const result = await ImagePicker.launchCameraAsync({ quality: 0.8 });
    if (result.canceled) return;
    setPhotos((prev) => [...prev, { uri: result.assets[0].uri, isHero: prev.length === 0 }]);
    haptics.light();
  }, [haptics]);

  const removePhoto = useCallback(
    (index: number) => {
      Alert.alert(
        'Remove this photo?',
        photosRef.current[index]?.isRemote
          ? 'It will be deleted from the item when you save.'
          : 'This photo has not been uploaded yet, so it will be lost.',
        [
          { text: 'Keep', style: 'cancel' },
          {
            text: 'Remove',
            style: 'destructive',
            onPress: () => {
              haptics.warning();
              setPhotos((prev) => {
                const next = prev.filter((_, i) => i !== index);
                if (next.length > 0 && !next.some((p) => p.isHero)) next[0].isHero = true;
                return next;
              });
            },
          },
        ],
      );
    },
    [haptics],
  );

  const setHero = useCallback(
    (index: number) => {
      haptics.selection();
      setPhotos((prev) => prev.map((p, i) => ({ ...p, isHero: i === index })));
    },
    [haptics],
  );

  const identifyItem = useCallback(() => {
    haptics.medium();
    const context = buildKnownFactsContext(formRef.current);
    router.push({
      pathname: '/scanner',
      params: { mode: 'photo', fill: '1', regenerate: '1', ...(context ? { context } : {}) },
    });
  }, [haptics]);

  const handleTitleBlur = useCallback(() => setTitleTouched(true), []);

  async function holdPhotosForSync(queueId: string) {
    for (const photo of photos.filter((candidate) => !candidate.isRemote)) {
      try {
        await savePhoto(queueId, photo.uri, photo.isHero);
      } catch (photoError) {
        console.warn('Could not hold a photo for sync:', photoError);
      }
    }
  }

  async function persistPhotoChanges(itemId: string) {
    const currentRemotePhotoRefs = photos.filter((photo) => photo.isRemote).map(remotePhotoKey);
    const removedRemotePhotoRefs = originalRemotePhotoRefs.filter((ref) => !currentRemotePhotoRefs.includes(ref));

    for (const ref of removedRemotePhotoRefs) {
      if (ref.startsWith('id:')) {
        await api.deleteInventoryPhotoById(itemId, ref.slice(3));
      } else {
        await api.deleteInventoryPhoto(itemId, ref.slice(4));
      }
    }

    const remoteHero = photos.find((photo) => photo.isHero && photo.isRemote);
    if (remoteHero && originalRemotePhotoRefs[0] !== remotePhotoKey(remoteHero)) {
      await api.setInventoryHeroPhoto(itemId, remoteHero.uri);
    }

    for (const photo of photos.filter((candidate) => !candidate.isRemote)) {
      await api.uploadInventoryPhoto(itemId, photo.uri, photo.isHero);
    }
  }

  async function persistIssueChanges(itemId: string) {
    if (!form.damageType && !form.damageSeverity && !form.damageNote.trim()) return;
    await api.createInventoryIssue(itemId, {
      issueType: form.damageType || 'Other',
      severity: form.damageSeverity || 'Minor',
      note: form.damageNote.trim() || null,
      inventoryPhotoId: photos.find((photo) => photo.isHero && photo.remoteId)?.remoteId ?? null,
      sortOrder: null,
      isResolved: false,
    });
  }

  async function save() {
    setTitleTouched(true);
    if (!form.title.trim()) {
      setError('Item title is required.');
      return;
    }
    if (blockedReadyToList) {
      haptics.error();
      setError('Resolve readiness blockers before saving as Ready to list or Listed.');
      return;
    }

    const built = buildInventoryRequest(form, params, isEdit);
    if (built.error || !built.body) {
      haptics.error();
      setError(built.error ?? 'Check form fields.');
      return;
    }

    const idempotencyKey = createLocalId('inv');
    let savedItem: InventoryItem | null = null;
    try {
      setIsSaving(true);
      setError(null);
      let item =
        isEdit && params.id
          ? await api.updateInventory(params.id, built.body, idempotencyKey)
          : await api.createInventory(built.body, idempotencyKey);
      savedItem = item;
      invalidateResourceCache('scout:');
      invalidateResourceCache('listings:');

      try {
        await persistPhotoChanges(item.id);
        await persistIssueChanges(item.id);
      } catch (attachmentError) {
        haptics.warning();
        setQueuedNotice(
          attachmentError instanceof Error
            ? `Item saved, but its photos did not finish uploading: ${attachmentError.message}`
            : 'Item saved, but its photos did not finish uploading.',
        );
        router.replace(`/inventory/${item.id}`);
        return;
      }

      if (isEdit && form.loadedStatus && form.status !== form.loadedStatus && !isCommerceManagedStage) {
        item = await api.changeInventoryStatus(item.id, form.status);
        savedItem = item;
        dispatch({ type: 'set', field: 'loadedStatus', value: item.status });
      }
      haptics.success();
      if (params.sourcingTripId) {
        router.replace({ pathname: '/active-route', params: { tripId: params.sourcingTripId } });
      } else {
        router.replace(`/inventory/${item.id}`);
      }
    } catch (e) {
      haptics.error();
      const keepForLater = !savedItem && isWorthQueueing(e);

      if (keepForLater && params.sourcingTripId) {
        const queueId = await enqueueOperation('CreateRouteStopPurchase', '/api/inventory', 'POST', built.body, idempotencyKey);
        await holdPhotosForSync(queueId);
        router.replace({ pathname: '/active-route', params: { tripId: params.sourcingTripId } });
        return;
      }

      if (keepForLater) {
        const queueId = await (isEdit && params.id
          ? enqueueOperation('UpdateInventory', `/api/inventory/${params.id}`, 'PUT', built.body, idempotencyKey)
          : enqueueOperation('CreateInventory', '/api/inventory', 'POST', built.body, idempotencyKey));
        await holdPhotosForSync(queueId);
        setQueuedNotice("Saved on this phone. It'll sync when you're back online.");
        return;
      }

      setError(e instanceof Error ? e.message : 'Unable to save item.');
    } finally {
      setIsSaving(false);
    }
  }

  return {
    isEdit,
    form,
    dispatch,
    isLoading,
    isSaving,
    photos,
    error,
    queuedNotice,
    titleError: titleTouched && !form.title.trim() ? 'Title is required' : null,
    profile,
    profileAttributes,
    options,
    counts,
    projectedMargin,
    readinessFacts,
    readinessBlockingItems,
    blockedReadyToList,
    isCommerceManagedStage,
    pickPhotos,
    takePhoto,
    removePhoto,
    setHero,
    identifyItem,
    handleTitleBlur,
    save,
  };
}
