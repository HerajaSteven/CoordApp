import React from 'react';
import { View, ScrollView, TouchableOpacity, RefreshControl } from 'react-native';
import { Text } from '@/components/ui/typography';
import { useQuery } from '@tanstack/react-query';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { farmsApi } from '@/services/api';
import { Card, SectionHeader, StatusBadge, LoadingSpinner, ErrorMessage } from '@/components/ui';
import type { FarmRegistration } from '@/types';

function AlertCard({ farm, onPress }: { farm: FarmRegistration; onPress: () => void }) {
  const isMismatch = farm.status === 'flagged';
  return (
    <TouchableOpacity
      onPress={onPress}
      activeOpacity={0.8}
      accessibilityRole="button"
      accessibilityLabel={`${farm.farmName}, ${isMismatch ? 'flagged for review' : 'paid, verification in progress'}`}
    >
      <Card className="mb-3 border-l-4" style={{ borderLeftColor: isMismatch ? '#EF4444' : '#F4B400' }}>
        <View className="flex-row items-center justify-between">
          <View className="flex-1 mr-3">
            <Text className="font-bold text-text">{farm.farmName}</Text>
            <Text className="text-xs text-text-3 mt-0.5" numberOfLines={1}>
              {[farm.farmLocation, farm.appId].filter(Boolean).join(' · ')}
            </Text>
            <Text className="text-xs font-medium mt-1" style={{ color: isMismatch ? '#C62828' : '#8A6100' }}>
              {isMismatch ? 'Flagged for review' : 'Paid · verification not finished'}
            </Text>
          </View>
          <StatusBadge status={farm.status} />
        </View>
      </Card>
    </TouchableOpacity>
  );
}

export default function MonitorScreen() {
  const insets = useSafeAreaInsets();
  const router = useRouter();

  const { data: farmsData, isLoading: farmsLoading, isError: farmsError, refetch, isRefetching } = useQuery({
    queryKey: ['farms'],
    queryFn: () => farmsApi.allPages({ limit: 100 }),
    select: (res) => res.data.data,
  });

  const farms = farmsData?.items ?? [];
  const flagged = farms.filter((f) => f.status === 'flagged');
  const inProgress = farms.filter((f) => f.status === 'reviewing');
  const unvisited = farms.filter(
    (f) =>
      String(f.paymentStatus ?? '').trim().toLowerCase() === 'paid' &&
      f.status === 'reviewing' &&
      !flagged.includes(f)
  );

  const alerts = [...flagged, ...unvisited].slice(0, 10);

  if (farmsLoading) return <LoadingSpinner />;
  if (farmsError && !farmsData) {
    return (
      <ErrorMessage
        message="No saved farm list is available on this device. Connect once to download assigned farms for offline use."
        onRetry={refetch}
      />
    );
  }

  return (
    <ScrollView
      className="flex-1 bg-bg"
      refreshControl={<RefreshControl refreshing={isRefetching} onRefresh={refetch} tintColor="#0D7A3D" />}
    >
      <View className="bg-white pb-4 px-5 border-b border-border mb-4" style={{ paddingTop: insets.top + 12 }}>
        <Text className="text-xl font-bold text-text" accessibilityRole="header">Monitoring</Text>
        <Text className="text-text-3 text-sm mt-0.5">Farms that need attention</Text>
      </View>

      <View className="px-5">
        {/* Summary stats */}
        <View className="flex-row gap-3 mb-6">
          <Card className="flex-1 items-center py-4">
            <Text className="text-2xl font-bold text-red-500">{flagged.length}</Text>
            <Text className="text-xs text-text-3 mt-1 text-center">Flagged</Text>
          </Card>
          <Card className="flex-1 items-center py-4">
            <Text className="text-2xl font-bold text-yellow-700">{inProgress.length}</Text>
            <Text className="text-xs text-text-3 mt-1 text-center">In review</Text>
          </Card>
          <Card className="flex-1 items-center py-4">
            <Text className="text-2xl font-bold text-green-500">
              {farms.filter((f) => f.status === 'verified').length}
            </Text>
            <Text className="text-xs text-text-3 mt-1 text-center">Verified</Text>
          </Card>
        </View>

        {/* Alerts */}
        {alerts.length > 0 && (
          <>
            <SectionHeader title={`Needs attention (${alerts.length})`} />
            {alerts.map((farm) => (
              <AlertCard
                key={farm.appId}
                farm={farm}
                onPress={() => router.push(`/farm/${farm.appId}`)}
              />
            ))}
          </>
        )}

        {alerts.length === 0 && (
          <Card className="items-center py-10">
            <Text className="font-semibold text-text">All clear</Text>
            <Text className="text-text-3 text-sm mt-1">No farm needs attention.</Text>
          </Card>
        )}
      </View>
    </ScrollView>
  );
}
