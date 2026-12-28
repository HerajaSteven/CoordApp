import React, { useState } from 'react';
import { View, ScrollView, TouchableOpacity, Alert, Modal } from 'react-native';
import { Text } from '@/components/ui/typography';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';
import {
  boundaryDraftKey,
  boundaryDraftMatchesQueuedWalk,
  useMyQueue,
  useOfflineStore,
  type BoundaryWalkDraft,
} from '@/store/offline.store';
import { checkOnline, refreshSavedFarms, sendSavedWork, tryNow } from '@/store/fieldSync';
import { useOfflineCopy } from '@/store/offlineBootstrap';
import { useHarvestDraftStore } from '@/store/harvestDraft.store';
import { useAuthStore } from '@/store/auth.store';
import { useIsOnline } from '@/hooks/useNetworkSync';
import { SavedFarms, SignInAgain } from '@/components/OfflineStatus';
import { Card, Button, SectionHeader, Badge } from '@/components/ui';
import type { FarmRegistration, OfflineQueueItem, SyncCollection } from '@/types';

/*
  Said the way a coordinator would say it. This split the collection's
  camelCase name — "boundary Walks", "gps Centers", "field Actions" — which
  is the API's vocabulary, not theirs.
*/
const ACTIVITY_NAMES: Record<SyncCollection, string> = {
  verificationSteps: 'Verification step',
  fieldActions: 'Farm update',
  photos: 'Photo',
  documents: 'Document',
  boundaryPoints: 'Boundary points',
  boundaryWalks: 'Boundary walk',
  gpsCenters: 'Farm location',
  visits: 'Inspection',
  incidents: 'Incident report',
  sites: 'New site',
  units: 'New unit',
};

function activityName(collection: string) {
  return ACTIVITY_NAMES[collection as SyncCollection]
    ?? collection.replace(/([A-Z])/g, ' $1').trim().replace(/^./, (c) => c.toUpperCase());
}

/** "cropHealth" → "Crop health". */
function fieldName(key: string) {
  return key.replace(/([A-Z])/g, ' $1').replace(/_/g, ' ').trim().toLowerCase().replace(/^./, (c) => c.toUpperCase());
}

/*
  What was saved, as label and value — not a JSON dump. Points and other
  long lists are counted rather than printed: four hundred coordinates tell
  a coordinator nothing a count does not.
*/
function readableValue(value: unknown): string {
  if (value === null || value === undefined || value === '') return '—';
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (Array.isArray(value)) {
    if (value.every((v) => typeof v === 'string' || typeof v === 'number')) return value.join(', ') || '—';
    return `${value.length} item${value.length === 1 ? '' : 's'}`;
  }
  if (typeof value === 'object') return `${Object.keys(value).length} detail${Object.keys(value).length === 1 ? '' : 's'}`;
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(value)) {
    const date = new Date(value);
    if (!Number.isNaN(date.getTime())) return date.toLocaleString();
  }
  return String(value);
}

function ActivityDetails({
  item,
  farmName,
  onClose,
}: {
  item: OfflineQueueItem | null;
  farmName: string | null;
  onClose: () => void;
}) {
  return (
    <Modal visible={item !== null} transparent animationType="fade" onRequestClose={onClose}>
      <View className="flex-1 bg-black/50 justify-center px-5 py-8">
        <View className="bg-white rounded-2xl overflow-hidden" style={{ maxHeight: '100%' }}>
          <View className="flex-row items-center justify-between px-5 py-4 border-b border-border">
            <Text className="text-base font-bold text-text flex-1 mr-3">
              {item ? activityName(item.collection) : 'Activity details'}
            </Text>
            <TouchableOpacity
              onPress={onClose}
              accessibilityRole="button"
              accessibilityLabel="Close"
              hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
            >
              <Text className="text-text-2 text-lg">✕</Text>
            </TouchableOpacity>
          </View>
          {item && (
            <ScrollView contentContainerStyle={{ padding: 20 }}>
              <Text className="text-xs text-text-3">Farm</Text>
              <Text className="text-sm text-text mt-1">{farmName ?? item.appId}</Text>
              {farmName ? <Text className="text-xs text-text-3 font-mono mb-4">{item.appId}</Text> : <View className="mb-4" />}

              <View className="flex-row justify-between mb-4">
                <View>
                  <Text className="text-xs text-text-3">Sync status</Text>
                  <Text className="text-sm text-text mt-1">
                    {item.status === 'synced' ? 'Synced' : item.status === 'failed' ? 'Failed' : 'Pending'}
                  </Text>
                </View>
                <View className="items-end">
                  <Text className="text-xs text-text-3">Saved</Text>
                  <Text className="text-sm text-text mt-1">{new Date(item.createdAt).toLocaleString()}</Text>
                </View>
              </View>

              {item.lastError && (
                <View className="bg-red-50 rounded-xl p-3 mb-4">
                  <Text className="text-xs font-semibold text-red-500 mb-1">Why it has not sent</Text>
                  <Text className="text-xs text-red-500">{item.lastError}</Text>
                </View>
              )}

              <Text className="text-xs text-text-3 mb-2">What was saved</Text>
              <View className="bg-bg rounded-xl px-3">
                {Object.entries(item.payload ?? {})
                  .filter(([, value]) => value !== undefined)
                  .map(([key, value]) => (
                    <View key={key} className="flex-row justify-between py-2 border-b border-border">
                      <Text className="text-xs text-text-3 mr-3">{fieldName(key)}</Text>
                      <Text className="text-xs text-text flex-1 text-right">{readableValue(value)}</Text>
                    </View>
                  ))}
              </View>
            </ScrollView>
          )}
        </View>
      </View>
    </Modal>
  );
}

export default function TasksScreen() {
  const insets = useSafeAreaInsets();
  const { queue, pending: pendingItems, othersWaiting } = useMyQueue();
  const {
    boundaryDrafts,
    clearQueue,
    isSyncing,
    lastSyncAt,
    queueBoundaryDraft,
  } = useOfflineStore();
  const queryClient = useQueryClient();
  const router = useRouter();
  const isOnline = useIsOnline();
  const sessionExpired = useAuthStore((s) => s.sessionExpired);
  const downloading = useOfflineCopy((s) => s.downloading);
  const harvestDrafts = useHarvestDraftStore((s) => s.drafts);
  const [selectedActivity, setSelectedActivity] = useState<OfflineQueueItem | null>(null);
  const syncedItems = queue.filter((item) => item.status === 'synced').slice(-20).reverse();

  /* Names, from the farm list already saved for offline use. */
  const cachedFarms = queryClient.getQueryData<{ data: { data: { items: FarmRegistration[] } } }>(['farms']);
  const farmNames = new Map((cachedFarms?.data?.data?.items ?? []).map((farm) => [farm.appId, farm.farmName]));
  const farmLabel = (appId: string) => farmNames.get(appId) ?? null;

  const localBoundaryDrafts = Object.entries(boundaryDrafts).filter(
    ([key, draft]) => draft.points.length > 0 && !queue.some((item) =>
      item.collection === 'boundaryWalks'
      && boundaryDraftKey(item.appId, item.payload?.unitId, item.payload?.siteId) === key
      && boundaryDraftMatchesQueuedWalk(draft, item.payload)
    )
  );
  const pendingCount = pendingItems.length + localBoundaryDrafts.length;

  const queueSavedBoundaryWalk = (key: string, draft: BoundaryWalkDraft) => {
    const queueWalk = (markCompleted: boolean) => {
      try {
        queueBoundaryDraft(key, markCompleted);
      } catch (error) {
        Alert.alert(
          'Could not queue boundary walk',
          error instanceof Error ? error.message : 'The saved boundary walk could not be queued.'
        );
      }
    };

    if (draft.endedAt != null) {
      queueWalk(false);
      return;
    }

    Alert.alert(
      'Mark this walk complete?',
      'This will send the saved GPS points as the farm boundary. Only continue if the perimeter walk is finished.',
      [
        { text: 'Not yet', style: 'cancel' },
        { text: 'Mark complete & sync', onPress: () => queueWalk(true) },
      ]
    );
  };

  const busy = isSyncing || downloading;

  const handleSync = async () => {
    if (busy) return;
    tryNow();
    if (!(await checkOnline())) return;
    try {
      await sendSavedWork(queryClient, true);
      await refreshSavedFarms(queryClient, true);
    } catch (error) {
      console.error('Manual sync failed.', error);
      Alert.alert('Sync failed', 'Your saved work is still on this device. Try syncing again.');
    }
  };

  /*
    SAY WHAT WOULD BE DESTROYED.

    This warned that clearing "will discard all pending offline data" and
    advised doing it "only if data has already been submitted" — which
    tells somebody nothing about what is in there, and is exactly the
    wrong advice while the queue is holding work the server has not been
    able to take yet. A boundary walk is an hour in a field; it deserves
    to be named before it is deleted.
  */
  const handleClear = () => {
    const walks = pendingItems.filter((item) => item.collection === 'boundaryWalks');
    const points = walks.reduce(
      (total, item) => total + ((item.payload?.points as unknown[] | undefined)?.length ?? 0),
      0
    );

    const detail = walks.length
      ? `${walks.length} boundary walk${walks.length === 1 ? '' : 's'} (${points} GPS points) `
        + `${walks.length === 1 ? 'is' : 'are'} waiting here and ${walks.length === 1 ? 'has' : 'have'} `
        + 'NOT reached the server. Clearing deletes them permanently — the walks would have to be done again on foot.'
      : `${pendingItems.length} pending item${pendingItems.length === 1 ? '' : 's'} will be deleted permanently.`;

    Alert.alert(
      'Delete unsent work?',
      `${detail}\n\nThis cannot be undone.`,
      [
        { text: 'Keep it', style: 'cancel' },
        { text: 'Delete anyway', style: 'destructive', onPress: clearQueue },
      ]
    );
  };

  return (
    <ScrollView className="flex-1 bg-bg">
      <View className="bg-white pb-4 px-5 border-b border-border mb-4" style={{ paddingTop: insets.top + 12 }}>
        <Text className="text-xl font-bold text-text" accessibilityRole="header">Sync</Text>
        <Text className="text-text-3 text-sm mt-0.5">Work saved on this phone, waiting for a network</Text>
      </View>

      <View className="px-5">
        <SignInAgain />
        {/* Sync status card */}
        <Card className="mb-4">
          <View className="flex-row items-center justify-between mb-3">
            <Text className="font-bold text-text">Status</Text>
            <Badge
              label={
                pendingCount > 0
                  ? `${pendingCount} pending`
                  : localBoundaryDrafts.length > 0
                    ? `${localBoundaryDrafts.length} on device`
                    : 'All synced'
              }
              variant={pendingCount > 0 ? 'yellow' : 'green'}
            />
          </View>

          {lastSyncAt && (
            <Text className="text-xs text-text-3 mb-3">
              Last sync: {new Date(lastSyncAt).toLocaleString()}
            </Text>
          )}

          <Text
            className={`text-xs font-semibold mb-2 ${isOnline ? 'text-green-600' : 'text-red-500'}`}
            accessibilityLiveRegion="polite"
          >
            {isOnline ? 'Online' : 'Offline'}
          </Text>
          <SavedFarms />
          <Text className="text-xs text-text-3">
            {isSyncing
              ? 'Sending saved work…'
              : pendingCount === 0
                ? 'Nothing waiting. Sync to download the latest farm data.'
                : pendingItems.length === 0
                  ? 'These boundary walks are only on this phone. Queue them below to send.'
                : 'These send by themselves as soon as there is a network.'}
          </Text>

          <Button
            label={busy ? 'Syncing…' : !isOnline ? 'Sync when online' : `Sync now${pendingCount ? ` (${pendingCount})` : ''}`}
            onPress={handleSync}
            loading={busy}
            disabled={!isOnline || busy || sessionExpired}
            fullWidth
            style={{ marginTop: 12 }}
          />

          {pendingItems.length > 0 && (
            <Button
              label="Delete unsent work"
              onPress={handleClear}
              variant="danger"
              fullWidth
              style={{ marginTop: 8 }}
              size="sm"
            />
          )}
          {othersWaiting > 0 && (
            <Text className="text-xs text-text-3 mt-3">
              {othersWaiting} item{othersWaiting === 1 ? '' : 's'} saved by another coordinator on this phone
              {othersWaiting === 1 ? ' sends' : ' send'} when they sign in.
            </Text>
          )}
        </Card>

        {harvestDrafts.length > 0 && (
          <TouchableOpacity onPress={() => router.push('/harvest')} activeOpacity={0.8} accessibilityRole="button">
            <Card className="mb-4">
              <Text className="text-sm font-semibold text-text">
                {harvestDrafts.length} harvest pickup{harvestDrafts.length === 1 ? '' : 's'} to confirm
              </Text>
              <Text className="text-xs text-text-3 mt-0.5">
                A pickup pays the farmer, so it is sent only when you review it online.
              </Text>
            </Card>
          </TouchableOpacity>
        )}

        {/* Queue items */}
        {pendingItems.length > 0 && (
          <>
            <SectionHeader title="Waiting to send" />
            {pendingItems.map((item) => (
              <TouchableOpacity
                key={item.clientId}
                onPress={() => setSelectedActivity(item)}
                activeOpacity={0.8}
                accessibilityRole="button"
                accessibilityLabel={`${activityName(item.collection)}, ${farmLabel(item.appId) ?? item.appId}`}
                accessibilityHint="Shows what was saved"
              >
                <Card className="mb-2">
                  <View className="flex-row items-center justify-between">
                    <View className="flex-1">
                      <Text className="text-sm font-semibold text-text">
                        {activityName(item.collection)}
                      </Text>
                      <Text className="text-xs text-text-2 mt-0.5" numberOfLines={1}>
                        {farmLabel(item.appId) ?? item.appId}
                      </Text>
                      <Text className="text-xs text-text-3 mt-0.5">
                        Saved {new Date(item.createdAt).toLocaleString()}
                      </Text>
                    </View>
                    <Badge
                      label={item.status === 'failed' ? 'Not sent' : 'Waiting'}
                      variant={item.status === 'failed' ? 'red' : 'yellow'}
                    />
                  </View>
                  {item.lastError ? <Text className="text-xs text-red-500 mt-2">{item.lastError}</Text> : null}
                </Card>
              </TouchableOpacity>
            ))}
          </>
        )}

        {syncedItems.length > 0 && (
          <>
            <SectionHeader title="Sent" />
            {syncedItems.map((item) => (
              <TouchableOpacity
                key={item.clientId}
                onPress={() => setSelectedActivity(item)}
                activeOpacity={0.8}
                accessibilityRole="button"
                accessibilityLabel={`${activityName(item.collection)}, ${farmLabel(item.appId) ?? item.appId}`}
                accessibilityHint="Shows what was saved"
              >
                <Card className="mb-2">
                  <View className="flex-row items-center justify-between">
                    <View className="flex-1">
                      <Text className="text-sm font-semibold text-text">
                        {activityName(item.collection)}
                      </Text>
                      <Text className="text-xs text-text-2 mt-0.5" numberOfLines={1}>
                        {farmLabel(item.appId) ?? item.appId}
                      </Text>
                    </View>
                    <Badge label="Sent" variant="green" />
                  </View>
                </Card>
              </TouchableOpacity>
            ))}
          </>
        )}

        {localBoundaryDrafts.length > 0 && (
          <>
            <SectionHeader title="Boundary walks on this phone" />
            {localBoundaryDrafts.map(([key, draft]) => {
              const separator = key.lastIndexOf('::');
              const appId = separator >= 0 ? key.slice(0, separator) : key;
              const scope = separator >= 0 ? key.slice(separator + 2) : '';
              const siteId = scope.startsWith('site:') ? scope.slice('site:'.length) : '';
              const unitId = siteId ? '' : scope;

              return (
                <Card key={key} className="mb-2">
                  <View className="flex-row items-center justify-between">
                    <View className="flex-1">
                      <Text className="text-sm font-semibold text-text">Boundary walk</Text>
                      <Text className="text-xs text-text-2 mt-0.5" numberOfLines={1}>{farmLabel(appId) ?? appId}</Text>
                      {siteId ? (
                        <Text className="text-xs text-text-3 mt-0.5">Site: {siteId}</Text>
                      ) : unitId ? (
                        <Text className="text-xs text-text-3 mt-0.5">Unit: {unitId}</Text>
                      ) : null}
                      <Text className="text-xs text-text-3 mt-0.5">
                        {draft.points.length} GPS points · {draft.endedAt ? 'awaiting upload' : 'unfinished walk'}
                      </Text>
                    </View>
                    <Badge label="On phone" variant="yellow" />
                  </View>
                  {draft.points.length >= 3 && (
                    <Button
                      label={draft.endedAt != null ? 'Queue for sync' : 'Mark complete & sync'}
                      onPress={() => queueSavedBoundaryWalk(key, draft)}
                      size="sm"
                      fullWidth
                      style={{ marginTop: 10 }}
                    />
                  )}
                </Card>
              );
            })}
          </>
        )}

        {pendingCount === 0 && (
          <Card className="items-center py-10 mt-2">
            <Text className="font-semibold text-text">{harvestDrafts.length > 0 ? 'All farm work is sent' : 'Everything is sent'}</Text>
          </Card>
        )}
      </View>
      <ActivityDetails
        item={selectedActivity}
        farmName={selectedActivity ? farmLabel(selectedActivity.appId) : null}
        onClose={() => setSelectedActivity(null)}
      />
    </ScrollView>
  );
}
