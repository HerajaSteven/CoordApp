import React, { useState } from 'react';
import {
  View,
  ScrollView,
  TouchableOpacity,
  Alert,
  RefreshControl,
  Modal,
} from 'react-native';
import { Text, FACE } from '@/components/ui/typography';
import { useLocalSearchParams, useRouter, Stack } from 'expo-router';
import { onlineManager, useQuery, useQueryClient } from '@tanstack/react-query';
import { useForm, Controller } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { unitsApi } from '@/services/api';
import { Card, Button, Input, LoadingSpinner, ErrorMessage, HeaderBackButton } from '@/components/ui';
import type { FarmUnit, UnitType } from '@/types';
import { getErrorMessage } from '@/utils/errors';
import { offlineSiteClientId, offlineUnitId } from '@/utils/offlineIds';
import { useOfflineStore } from '@/store/offline.store';
import { isAheadOf } from '@/features/verification/queued';
import { useIsOnline } from '@/hooks/useNetworkSync';

const UNIT_TYPES: Array<{ value: UnitType; label: string; icon: string }> = [
  { value: 'pond', label: 'Pond', icon: '🐟' },
  { value: 'plot', label: 'Crop Plot', icon: '🌽' },
  { value: 'paddock', label: 'Paddock', icon: '🐄' },
  { value: 'pen', label: 'Pen', icon: '🐖' },
  { value: 'greenhouse', label: 'Greenhouse', icon: '🏡' },
  { value: 'orchard', label: 'Orchard', icon: '🍎' },
  { value: 'other', label: 'Other', icon: '📍' },
];

// Suggested focus options per unit type — free text field, these are just
// quick-tap suggestions, coordinator can type anything.
const FOCUS_SUGGESTIONS: Record<UnitType, string[]> = {
  pond: [
    'Table-size Catfish',
    'Fingerling Catfish',
    'Tilapia Grow-out',
    'Tilapia Fingerling',
    'Mixed Species',
  ],
  plot: [
    'Maize',
    'Cassava',
    'Rice',
    'Yam',
    'Soya Beans',
    'Groundnut',
    'Cowpea (Beans)',
    'Vegetables',
  ],
  paddock: ['Beef Cattle', 'Dairy Cattle', 'Goats/Sheep Grazing'],
  pen: ['Piggery', 'Poultry (Broilers)', 'Poultry (Layers)'],
  greenhouse: ['Tomato', 'Pepper', 'Cucumber'],
  orchard: ['Mango', 'Citrus', 'Cashew', 'Plantain/Banana'],
  other: [],
};

const STATUS_CONFIG: Record<string, { label: string; color: string; bg: string }> = {
  pending:     { label: 'Pending',     color: '#5B6778', bg: '#F5F7FA' },
  in_progress: { label: 'In Progress', color: '#8A6100', bg: '#FEF9E7' },
  verified:    { label: 'Verified',    color: '#0D7A3D', bg: '#E8F5EE' },
  flagged:     { label: 'Flagged',     color: '#C62828', bg: '#FEF2F2' },
};

const createUnitSchema = z.object({
  label: z.string().min(2, 'Label must be at least 2 characters').max(200),
  unitType: z.enum(['pond', 'plot', 'paddock', 'pen', 'greenhouse', 'orchard', 'other']),
  primaryFocus: z.string().max(200).optional(),
  secondaryFocus: z.string().max(200).optional(),
  notes: z.string().max(2000).optional(),
});
type CreateUnitForm = z.infer<typeof createUnitSchema>;

function UnitCard({ unit, onPress, onFlag, syncStatus }: {
  unit: FarmUnit;
  onPress: () => void;
  /** Absent on a unit that has not synced: there is nothing to flag yet. */
  onFlag?: () => void;
  syncStatus?: 'pending' | 'failed';
}) {
  const status = STATUS_CONFIG[unit.status] ?? STATUS_CONFIG.pending;
  const typeInfo = UNIT_TYPES.find((t) => t.value === unit.unitType);

  return (
    <TouchableOpacity accessibilityRole="button" onPress={onPress} activeOpacity={0.8}>
      <Card className="mb-3">
        <View className="flex-row items-center justify-between mb-1">
          <View className="flex-row items-center flex-1 mr-3">
            <Text className="text-2xl mr-2">{typeInfo?.icon ?? '📍'}</Text>
            <View className="flex-1">
              <Text className="font-bold text-text" numberOfLines={1}>{unit.label}</Text>
              <Text className="text-xs text-text-3 font-mono mt-0.5">
                {syncStatus
                  ? syncStatus === 'failed' ? 'Sync failed · retry pending' : 'Saved on this device'
                  : unit.unitId}
              </Text>
            </View>
          </View>
          <View className="rounded-full px-2.5 py-1" style={{ backgroundColor: status.bg }}>
            <Text className="text-xs font-semibold" style={{ color: status.color }}>{status.label}</Text>
          </View>
        </View>

        {unit.primaryFocus && (
          <View className="flex-row items-center mt-1.5">
            <View className="bg-green-50 rounded-full px-2.5 py-1 mr-2">
              <Text className="text-xs text-green-500 font-medium">{unit.primaryFocus}</Text>
            </View>
            {unit.secondaryFocus && (
              <View className="bg-gray-100 rounded-full px-2.5 py-1">
                <Text className="text-xs text-text-3 font-medium">+ {unit.secondaryFocus}</Text>
              </View>
            )}
          </View>
        )}

        {unit.notes && (
          <Text className="text-xs text-text-3 mt-1.5">
            {unit.createdBy === 'farmer' ? `Farmer's answers: ${unit.notes}` : unit.notes}
          </Text>
        )}

        {unit.status === 'flagged' && unit.flagReason && (
          <Text className="text-xs mt-1.5" style={{ color: '#C62828' }}>{unit.flagReason}</Text>
        )}

        <View className="flex-row items-center justify-between mt-2">
          {onFlag && unit.status !== 'verified' ? (
            <TouchableOpacity accessibilityRole="button" onPress={onFlag} hitSlop={12}>
              <Text className="text-xs font-medium" style={{ color: '#C62828' }}>
                {unit.status === 'flagged' ? 'Change the reason' : 'Flag a problem'}
              </Text>
            </TouchableOpacity>
          ) : <View />}
          <Text className="text-xs text-green-500 font-medium">
            {unit.status === 'verified' ? '✓ Verified' : 'Tap to verify →'}
          </Text>
        </View>
      </Card>
    </TouchableOpacity>
  );
}

function FlagUnitModal({ appId, siteId, unit, onClose, onFlagged }: {
  appId: string;
  siteId: string;
  unit: FarmUnit;
  onClose: () => void;
  onFlagged: () => void;
}) {
  const [reason, setReason] = useState(unit.flagReason ?? '');
  const [loading, setLoading] = useState(false);
  const insets = useSafeAreaInsets();

  const enqueue = useOfflineStore((state) => state.enqueue);

  const submit = async () => {
    const flagReason = reason.trim();
    const keepForLater = () => {
      enqueue('fieldActions', appId, { action: 'flagUnit', unitId: unit.unitId, body: { flagReason } });
      onFlagged();
    };
    if (!onlineManager.isOnline()) {
      keepForLater();
      return;
    }

    setLoading(true);
    try {
      await unitsApi.update(appId, siteId, unit.unitId, { status: 'flagged', flagReason });
      onFlagged();
    } catch (err) {
      if (!(err as { response?: unknown }).response) {
        keepForLater();
        return;
      }
      Alert.alert('Could not flag this unit', getErrorMessage(err));
    } finally {
      setLoading(false);
    }
  };

  return (
    <Modal visible animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
      <View className="flex-1 bg-bg">
        <View className="flex-row items-center justify-between px-5 pb-4 bg-white border-b border-border" style={{ paddingTop: insets.top + 8 }}>
          <Text className="text-lg font-bold text-text" accessibilityRole="header">Flag {unit.label}</Text>
          <TouchableOpacity accessibilityRole="button" onPress={onClose}>
            <Text className="text-green-500 font-medium">Cancel</Text>
          </TouchableOpacity>
        </View>
        <ScrollView contentContainerStyle={{ padding: 16 }} keyboardShouldPersistTaps="handled">
          <Input
            label="What is wrong?"
            placeholder="e.g. The pond is dry"
            value={reason}
            onChangeText={setReason}
            multiline
            numberOfLines={4}
            maxLength={2000}
            textAlignVertical="top"
          />
          <Text className="text-xs text-text-3 mb-4">The farmer sees this and can correct the unit.</Text>
          <Button label="Flag unit" onPress={submit} loading={loading} disabled={reason.trim().length < 3} fullWidth />
        </ScrollView>
      </View>
    </Modal>
  );
}

function AddUnitModal({
  appId,
  siteId,
  visible,
  onClose,
  onCreated,
}: {
  appId: string;
  siteId: string;
  visible: boolean;
  onClose: () => void;
  onCreated: () => void;
}) {
  const [loading, setLoading] = useState(false);
  const insets = useSafeAreaInsets();
  const enqueue = useOfflineStore((state) => state.enqueue);

  const { control, handleSubmit, watch, setValue, reset, formState: { errors } } =
    useForm<CreateUnitForm>({
      resolver: zodResolver(createUnitSchema),
      defaultValues: { label: '', unitType: 'pond', primaryFocus: '', secondaryFocus: '', notes: '' },
    });

  const selectedType = watch('unitType');
  const primaryFocus = watch('primaryFocus');
  const suggestions = FOCUS_SUGGESTIONS[selectedType] ?? [];

  const submit = async (data: CreateUnitForm) => {
    setLoading(true);
    try {
      enqueue('units', appId, {
        siteId,
        siteClientId: offlineSiteClientId(siteId),
        body: {
        label: data.label,
        unitType: data.unitType,
        primaryFocus: data.primaryFocus || undefined,
        secondaryFocus: data.secondaryFocus || undefined,
        notes: data.notes || undefined,
        },
      });
      reset();
      onCreated();
    } catch (err) {
      Alert.alert('Error', getErrorMessage(err));
    } finally {
      setLoading(false);
    }
  };

  return (
    <Modal visible={visible} animationType="slide" presentationStyle="pageSheet">
      <View className="flex-1 bg-bg">
        <View className="flex-row items-center justify-between px-5 pb-4 bg-white border-b border-border" style={{ paddingTop: insets.top + 8 }}>
          <Text className="text-lg font-bold text-text" accessibilityRole="header">Add a unit</Text>
          <TouchableOpacity accessibilityRole="button" onPress={onClose}>
            <Text className="text-green-500 font-medium">Cancel</Text>
          </TouchableOpacity>
        </View>

        <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 40 }}>
          {/* Unit type */}
          <Card className="mb-4">
            <Text className="font-bold text-text mb-3">Unit Type *</Text>
            <View className="flex-row flex-wrap gap-2">
              {UNIT_TYPES.map((t) => (
                <TouchableOpacity accessibilityRole="radio"
                  accessibilityState={{ checked: selectedType === t.value }}
                  key={t.value}
                  onPress={() => { setValue('unitType', t.value); setValue('primaryFocus', ''); }}
                  className="flex-row items-center px-3 py-2 rounded-xl border"
                  style={{
                    borderColor: selectedType === t.value ? '#0D7A3D' : '#E8EDF3',
                    backgroundColor: selectedType === t.value ? '#E8F5EE' : '#fff',
                  }}
                >
                  <Text className="mr-1.5">{t.icon}</Text>
                  <Text
                    className="text-xs font-medium"
                    style={{ color: selectedType === t.value ? '#0D7A3D' : '#5B6778' }}
                  >
                    {t.label}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>
          </Card>

          {/* Label */}
          <Card className="mb-4">
            <Controller
              control={control}
              name="label"
              render={({ field: { onChange, value } }) => (
                <Input
                  label="Unit name *"
                  placeholder='e.g. "Pond 1 - North Corner"'
                  value={value}
                  onChangeText={onChange}
                  error={errors.label?.message}
                />
              )}
            />
          </Card>

          {/* Primary Focus — the key addition for specificity */}
          <Card className="mb-4">
            <Text className="font-bold text-text mb-1">Primary Focus</Text>
            <Text className="text-xs text-text-3 mb-3">
              What is this unit mainly used for? Be specific — e.g. "Table-size Catfish"
              rather than just "Fish".
            </Text>

            {suggestions.length > 0 && (
              <View className="flex-row flex-wrap gap-2 mb-3">
                {suggestions.map((s) => (
                  <TouchableOpacity accessibilityRole="radio"
                    accessibilityState={{ checked: primaryFocus === s }}
                    key={s}
                    onPress={() => setValue('primaryFocus', s)}
                    className="px-3 py-1.5 rounded-full border"
                    style={{
                      borderColor: primaryFocus === s ? '#0D7A3D' : '#E8EDF3',
                      backgroundColor: primaryFocus === s ? '#E8F5EE' : '#fff',
                    }}
                  >
                    <Text
                      className="text-xs font-medium"
                      style={{ color: primaryFocus === s ? '#0D7A3D' : '#5B6778' }}
                    >
                      {s}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>
            )}

            <Controller
              control={control}
              name="primaryFocus"
              render={({ field: { onChange, value } }) => (
                <Input
                  placeholder="Or type a custom focus..."
                  value={value ?? ''}
                  onChangeText={onChange}
                  containerStyle={{ marginBottom: 12 }}
                />
              )}
            />

            <Controller
              control={control}
              name="secondaryFocus"
              render={({ field: { onChange, value } }) => (
                <Input
                  label="Secondary focus (optional)"
                  placeholder="e.g. a smaller side activity in this unit"
                  value={value ?? ''}
                  onChangeText={onChange}
                />
              )}
            />
          </Card>

          {/* Notes */}
          <Card className="mb-6">
            <Controller
              control={control}
              name="notes"
              render={({ field: { onChange, value } }) => (
                <Input
                  label="Notes (optional)"
                  placeholder="Stocking density, size, special conditions..."
                  value={value ?? ''}
                  onChangeText={onChange}
                  multiline
                  numberOfLines={3}
                  textAlignVertical="top"
                />
              )}
            />
          </Card>

          <Button
            label={loading ? 'Creating...' : 'Create Unit'}
            onPress={handleSubmit(submit)}
            loading={loading}
            fullWidth
          />
        </ScrollView>
      </View>
    </Modal>
  );
}

export default function UnitsScreen() {
  const { appId, siteId, siteLabel } = useLocalSearchParams<{
    appId: string;
    siteId: string;
    siteLabel?: string;
  }>();
  const router = useRouter();
  const qc = useQueryClient();
  const [showAddModal, setShowAddModal] = useState(false);
  const [flagging, setFlagging] = useState<FarmUnit | null>(null);
  const isOnline = useIsOnline();
  const queue = useOfflineStore((state) => state.queue);

  const { data, isLoading, dataUpdatedAt, refetch, isRefetching } = useQuery({
    queryKey: ['units', appId, siteId],
    queryFn: () => unitsApi.list(appId, siteId),
    select: (res) => res.data.data,
  });

  /* Flags raised here that the server has not been told about yet. */
  const flags = new Map(queue
    .filter((item) => item.collection === 'fieldActions' && item.payload.action === 'flagUnit'
      && item.appId === appId && isAheadOf(item, dataUpdatedAt))
    .map((item) => [item.payload.unitId, item]));
  const units = (data?.units ?? []).map((unit) => {
    const flag = flags.get(unit.unitId);
    if (!flag) return { unit, notSent: undefined };
    const { flagReason } = flag.payload.body as { flagReason: string };
    return {
      unit: { ...unit, status: 'flagged' as const, flagReason },
      notSent: flag.status === 'synced' ? undefined : flag.status,
    };
  });
  const localUnits = queue
    .filter((item) =>
      item.collection === 'units'
      && item.appId === appId
      && item.payload.siteId === siteId
      && isAheadOf(item, dataUpdatedAt)
    )
    .map((item) => {
      const body = item.payload.body as Record<string, unknown>;
      const timestamp = item.clientTimestamp;
      const unit: FarmUnit = {
        _id: item.clientId,
        registrationId: '',
        appId,
        siteId,
        unitId: offlineUnitId(item.clientId),
        unitNumber: 0,
        label: String(body.label ?? 'New unit'),
        unitType: UNIT_TYPES.find((type) => type.value === body.unitType)?.value ?? 'other',
        primaryFocus: typeof body.primaryFocus === 'string' ? body.primaryFocus : null,
        secondaryFocus: typeof body.secondaryFocus === 'string' ? body.secondaryFocus : null,
        status: 'pending',
        notes: typeof body.notes === 'string' ? body.notes : null,
        createdBy: '',
        createdAt: timestamp,
        updatedAt: timestamp,
      };
      return { item, unit };
    });
  const summary = data?.summary;
  const isOfflineSite = offlineSiteClientId(siteId) !== null;

  const handleUnitsChanged = async () => {
    setShowAddModal(false);
    setFlagging(null);
    await qc.invalidateQueries({ queryKey: ['units', appId, siteId] });
    await qc.invalidateQueries({ queryKey: ['sites', appId] });
    await qc.invalidateQueries({ queryKey: ['farm-profile', appId] });
  };

  if (isLoading && !isOfflineSite && localUnits.length === 0) return <LoadingSpinner />;
  if (!data && !isOfflineSite && localUnits.length === 0 && isOnline) {
    return (
      <ErrorMessage
        message="This site’s units could not be loaded."
        onRetry={refetch}
      />
    );
  }

  return (
    <View className="flex-1 bg-bg">
      <Stack.Screen
        options={{
          headerShown: true,
          title: siteLabel ?? 'Units',
          headerStyle: { backgroundColor: '#0D7A3D' },
          headerTintColor: '#fff',
          headerTitleStyle: { fontFamily: FACE.bold, color: '#fff' },
          headerLeft: () => <HeaderBackButton fallbackHref={`/sites/${appId}`} />,
        }}
      />

      {summary && summary.total > 0 && (
        <View className="bg-white px-5 py-3 border-b border-border">
          <Text className="text-sm font-medium text-text">
            {summary.verified} of {summary.total} units verified in this site
          </Text>
        </View>
      )}

      <ScrollView
        contentContainerStyle={{ padding: 16, paddingBottom: 100 }}
        refreshControl={<RefreshControl refreshing={isRefetching} onRefresh={refetch} tintColor="#0D7A3D" />}
      >
        {units.length === 0 && localUnits.length === 0 ? (
          <Card className="items-center py-12 mt-4">
            <Text className="text-5xl mb-3">🗺️</Text>
            <Text className="font-bold text-text text-base mb-1">{data || isOfflineSite ? 'No units added yet' : 'Units are not on this phone'}</Text>
            <Text className="text-text-3 text-sm text-center mb-4">
              Walk to each pond or plot within this site and tap "Add Unit" to register it.
            </Text>
          </Card>
        ) : (
          <>
            {units.map(({ unit, notSent }) => (
            <UnitCard
              key={unit.unitId}
              unit={unit}
              syncStatus={notSent}
              onFlag={() => setFlagging(unit)}
              onPress={() =>
                router.push({
                  pathname: '/verification/[appId]',
                  params: {
                    appId,
                    unitId: unit.unitId,
                    unitLabel: `${siteLabel ?? ''} — ${unit.label}`,
                  },
                })
              }
            />
            ))}
            {localUnits.map(({ item, unit }) => (
              <UnitCard
                key={item.clientId}
                unit={unit}
                syncStatus={item.status === 'failed' ? 'failed' : 'pending'}
                onPress={() =>
                  router.push({
                    pathname: '/verification/[appId]',
                    params: {
                      appId,
                      unitId: unit.unitId,
                      unitLabel: `${siteLabel ?? ''} — ${unit.label}`,
                    },
                  })
                }
              />
            ))}
          </>
        )}
      </ScrollView>

      <View className="absolute bottom-8 left-5 right-5">
        <Button label="＋ Add New Unit" onPress={() => setShowAddModal(true)} fullWidth size="lg" />
      </View>

      {flagging && (
        <FlagUnitModal
          key={flagging.unitId}
          appId={appId}
          siteId={siteId}
          unit={flagging}
          onClose={() => setFlagging(null)}
          onFlagged={handleUnitsChanged}
        />
      )}

      <AddUnitModal
        appId={appId}
        siteId={siteId}
        visible={showAddModal}
        onClose={() => setShowAddModal(false)}
        onCreated={handleUnitsChanged}
      />
    </View>
  );
}
