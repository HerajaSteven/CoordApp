import React, { useEffect, useState } from 'react';
import {
  View,
  ScrollView,
  TouchableOpacity,
  RefreshControl,
} from 'react-native';
import { MagnifyingGlass, X } from 'phosphor-react-native';
import { Text, TextInput } from '@/components/ui/typography';
import { FlatList } from 'react-native';
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import * as Network from 'expo-network';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { farmsApi, clustersApi } from '@/services/api';
import { StatusBadge, LoadingSpinner, ErrorMessage, ProgressBar, Card, statusLabel } from '@/components/ui';
import type { FarmRegistration, ClusterFarm } from '@/types';

/**
 * Everything a coordinator is responsible for, in one place.
 *
 * Clusters used to be their own tab, which made the two halves of one
 * question — what am I looking after — sit in two places. They are
 * categories here instead, and the tab is gone.
 *
 * THE CATEGORIES ARE "FARMS" AND "CLUSTERS", not clustered and unclustered
 * farms, and that is a data limit rather than a preference. A
 * `ClusterFarmMember` carries `{ name, farmerName, size }` and no appId, and
 * a `FarmRegistration` carries no cluster field, so nothing joins the two.
 * Splitting the farm list by membership would mean matching on farm names,
 * and a coordinator filing an inspection against the wrong farm because two
 * are called "Okafor Farm" is worse than not offering the split.
 *
 * Each category keeps its own search and its own status filter, because the
 * statuses are different vocabularies: a farm is submitted or reviewing, a
 * cluster is pending or in_progress.
 */

function FarmListItem({ farm, onPress }: { farm: FarmRegistration; onPress: () => void }) {
  return (
    <TouchableOpacity
      onPress={onPress}
      activeOpacity={0.75}
      accessibilityRole="button"
      accessibilityLabel={`${farm.farmName}, ${farm.name}, ${statusLabel(farm.status)}`}
      className="bg-card mx-4 mb-3 rounded-2xl p-4 shadow-sm"
      style={{ elevation: 2 }}
    >
      <View className="flex-row items-start justify-between mb-1">
        <View className="flex-1 mr-3">
          <Text className="font-bold text-text text-base" numberOfLines={1}>
            {farm.farmName}
          </Text>
          <Text className="text-text-3 text-xs mt-0.5" numberOfLines={1}>
            {[farm.name, farm.farmLocation].filter(Boolean).join(' · ')}
          </Text>
        </View>
        <StatusBadge status={farm.status} />
      </View>

      <View className="flex-row items-center justify-between mt-2">
        <Text className="text-xs text-text-3 font-mono">{farm.appId}</Text>
        <View className="flex-row gap-2">
          {farm.farmType.slice(0, 2).map((t) => (
            <View key={t} className="bg-green-50 rounded-full px-2 py-0.5">
              <Text className="text-xs text-green-500 font-medium">{t}</Text>
            </View>
          ))}
        </View>
      </View>

      <Text className="text-xs text-text-3 mt-2" numberOfLines={1}>
        {[farm.state, farm.farmSize ? `${farm.farmSize} ${farm.farmUnit ?? ''}`.trim() : '', farm.farmerType]
          .filter(Boolean)
          .join(' · ')}
      </Text>
    </TouchableOpacity>
  );
}

const CLUSTER_STATUS: Record<string, { label: string; color: string; bg: string }> = {
  pending:     { label: 'Pending',     color: '#5B6778', bg: '#F5F7FA' },
  in_progress: { label: 'In Progress', color: '#8A6100', bg: '#FEF9E7' },
  verified:    { label: 'Verified',    color: '#0D7A3D', bg: '#E8F5EE' },
  flagged:     { label: 'Flagged',     color: '#C62828', bg: '#FEF2F2' },
};

function ClusterCard({ cluster, onPress }: { cluster: ClusterFarm; onPress: () => void }) {
  const status = CLUSTER_STATUS[cluster.status] ?? CLUSTER_STATUS.pending;
  const memberCount = cluster.memberFarms?.length ?? 0;

  return (
    <TouchableOpacity
      onPress={onPress}
      activeOpacity={0.8}
      accessibilityRole="button"
      accessibilityLabel={`${cluster.label}, ${status.label}, ${memberCount} member farm${memberCount === 1 ? '' : 's'}`}
    >
      <Card className="mb-3">
        <View className="flex-row items-center justify-between mb-1">
          <View className="flex-row items-center flex-1 mr-3">
            <View className="flex-1">
              <Text className="font-bold text-text" numberOfLines={1}>{cluster.label}</Text>
              <Text className="text-xs text-text-3 mt-0.5" numberOfLines={1}>
                {cluster.state} · {cluster.lga}
              </Text>
            </View>
          </View>
          <View className="rounded-full px-2.5 py-1" style={{ backgroundColor: status.bg }}>
            <Text className="text-xs font-semibold" style={{ color: status.color }}>{status.label}</Text>
          </View>
        </View>

        {cluster.address && (
          <Text className="text-xs text-text-3 mt-1" numberOfLines={1}>{cluster.address}</Text>
        )}

        <Text className="text-xs text-text-3 mt-2">
          {memberCount} member farm{memberCount === 1 ? '' : 's'}
        </Text>
      </Card>
    </TouchableOpacity>
  );
}

const LIMIT = 20;

type Category = 'farms' | 'clusters';

const FARM_STATUSES = ['', 'reviewing', 'verified', 'submitted', 'flagged'];
const CLUSTER_STATUSES = ['', 'pending', 'in_progress', 'verified', 'flagged'];

/*
  PICKING MODE. Home's "Inspection" and "Report incident" open this list
  to choose the farm; the choice then goes straight to that form. Without
  it, a coordinator landed on the farm screen and had to find the button a
  second time.
*/
type Pick = 'inspection' | 'incident';
const PICK_COPY: Record<Pick, string> = {
  inspection: 'Choose the farm to inspect',
  incident: 'Choose the farm the incident is on',
};

export default function FarmsScreen() {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const queryClient = useQueryClient();
  const params = useLocalSearchParams<{ pick?: string }>();
  const pick: Pick | null = params.pick === 'inspection' || params.pick === 'incident' ? params.pick : null;
  const openFarm = (appId: string) => {
    if (pick) {
      router.setParams({ pick: undefined });
      router.push(`/${pick}/${appId}`);
      return;
    }
    router.push(`/farm/${appId}`);
  };

  const [category, setCategory] = useState<Category>('farms');
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');

  /*
    Debounced in an effect. The handler used to start a timer per keystroke
    and return a cleanup nobody called, so every letter still ran its own
    search 400ms later — "okafor" was six requests, not one.
  */
  useEffect(() => {
    const t = setTimeout(() => setDebouncedSearch(search), 400);
    return () => clearTimeout(t);
  }, [search]);
  const handleSearch = setSearch;

  useEffect(() => {
    if (pick) setCategory('farms');
  }, [pick]);

  /*
    Switching category clears the filter. The two vocabularies do not
    overlap, so carrying "submitted" into the cluster list would filter
    every cluster away and look like an empty assignment.
  */
  const switchTo = (next: Category) => {
    setCategory(next);
    setStatusFilter('');
    setSearch('');
    setDebouncedSearch('');
  };

  const farmsQuery = useInfiniteQuery({
    queryKey: ['farms', debouncedSearch, statusFilter],
    queryFn: async ({ pageParam = 1 }) => {
      const cached = queryClient.getQueryData<Awaited<ReturnType<typeof farmsApi.allPages>>>(['farms']);
      const getCachedPage = () => {
        if (!cached) return null;

        const searchTerm = debouncedSearch.trim().toLowerCase();
        const matchingFarms = cached.data.data.items.filter((farm) => {
          if (statusFilter && farm.status !== statusFilter) return false;
          if (!searchTerm) return true;
          return [farm.farmName, farm.name, farm.appId]
            .some((value) => value.toLowerCase().includes(searchTerm));
        });
        const total = matchingFarms.length;

        return {
          ...cached,
          data: {
            ...cached.data,
            data: {
              ...cached.data.data,
              items: matchingFarms.slice((pageParam - 1) * LIMIT, pageParam * LIMIT),
              total,
              page: pageParam,
              limit: LIMIT,
              totalPages: Math.ceil(total / LIMIT),
            },
          },
        };
      };

      let online = true;
      try {
        const network = await Network.getNetworkStateAsync();
        online = Boolean(network.isConnected) && network.isInternetReachable !== false;
      } catch {
        // If connectivity cannot be determined, try the API before using cache.
      }

      if (!online) {
        const cachedPage = getCachedPage();
        if (cachedPage) return cachedPage;
      }

      try {
        return await farmsApi.all({
          search: debouncedSearch,
          status: statusFilter || undefined,
          page: pageParam,
          limit: LIMIT,
        });
      } catch (error) {
        const response =
          typeof error === 'object'
          && error !== null
          && 'response' in error
            ? error.response
            : undefined;
        const status =
          typeof response === 'object'
          && response !== null
          && 'status' in response
            ? response.status
            : undefined;
        const cachedPage = getCachedPage();
        if ((!response || (typeof status === 'number' && status >= 500)) && cachedPage) {
          console.warn('Using cached farms after the farm list could not be reached.', error);
          return cachedPage;
        }
        throw error;
      }
    },
    getNextPageParam: (last) => {
      const d = last.data.data;
      return d.page < d.totalPages ? d.page + 1 : undefined;
    },
    initialPageParam: 1,
    select: (d) => ({ pages: d.pages, pageParams: d.pageParams }),
    enabled: category === 'farms',
  });

  const clustersQuery = useQuery({
    queryKey: ['clusters'],
    queryFn: () => clustersApi.list(),
    select: (res) => res.data.data,
    enabled: category === 'clusters',
  });

  const farms = farmsQuery.data?.pages.flatMap((p) => p.data.data.items) ?? [];

  const allClusters = clustersQuery.data?.clusters ?? [];
  const summary = clustersQuery.data?.summary;
  const clusters = allClusters.filter((c) => {
    if (statusFilter && c.status !== statusFilter) return false;
    if (debouncedSearch) {
      const q = debouncedSearch.toLowerCase();
      return (
        c.label.toLowerCase().includes(q) ||
        c.state.toLowerCase().includes(q) ||
        c.lga.toLowerCase().includes(q)
      );
    }
    return true;
  });

  const onFarms = category === 'farms';
  const statusOptions = onFarms ? FARM_STATUSES : CLUSTER_STATUSES;
  const active = onFarms ? farmsQuery : clustersQuery;

  return (
    <View className="flex-1 bg-bg">
      <View className="bg-white pb-3 px-5 border-b border-border" style={{ paddingTop: insets.top + 12 }}>
        <Text className="text-xl font-bold text-text mb-3" accessibilityRole="header">My farms</Text>

        {pick && (
          <View className="flex-row items-center bg-green-50 border border-green-100 rounded-xl px-3 py-2.5 mb-3">
            <Text className="flex-1 text-sm font-medium text-green-600">{PICK_COPY[pick]}</Text>
            <TouchableOpacity
              onPress={() => router.setParams({ pick: undefined })}
              accessibilityRole="button"
              accessibilityLabel="Cancel choosing a farm"
              hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
            >
              <Text className="text-sm font-semibold text-green-600">Cancel</Text>
            </TouchableOpacity>
          </View>
        )}

        {/* The two categories. */}
        {/* Clusters cannot be inspected or reported on, so picking hides them. */}
        {!pick && (
        <View className="flex-row bg-bg rounded-xl p-1 mb-3" accessibilityRole="tablist">
          {([
            ['farms', 'Farms'],
            ['clusters', 'Clusters'],
          ] as const).map(([value, label]) => (
            <TouchableOpacity
              key={value}
              onPress={() => switchTo(value)}
              accessibilityRole="tab"
              accessibilityState={{ selected: category === value }}
              className={`flex-1 py-2 rounded-lg items-center ${
                category === value ? 'bg-green-500' : ''
              }`}
              activeOpacity={0.8}
            >
              <Text
                className={`text-sm font-semibold ${
                  category === value ? 'text-white' : 'text-text-3'
                }`}
              >
                {label}
              </Text>
            </TouchableOpacity>
          ))}
        </View>
        )}

        <View className="flex-row items-center bg-bg rounded-xl px-3 py-2.5 mb-3">
          <View className="mr-2"><MagnifyingGlass size={16} color="#5B6778" /></View>
          <TextInput
            accessibilityLabel={onFarms ? 'Search farms' : 'Search clusters'}
            className="flex-1 text-sm text-text"
            placeholder={
              onFarms ? 'Farm, farmer or app ID' : 'Cluster, state or LGA'
            }
            placeholderTextColor="#8896A7"
            value={search}
            onChangeText={handleSearch}
            returnKeyType="search"
          />
          {search.length > 0 && (
            <TouchableOpacity
              onPress={() => { setSearch(''); setDebouncedSearch(''); }}
              accessibilityRole="button"
              accessibilityLabel="Clear search"
              hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
              className="ml-2"
            >
              <X size={16} color="#5B6778" />
            </TouchableOpacity>
          )}
        </View>

        {/*
          Scrolls: five chips do not fit a 360dp phone once the type is
          scaled up, and the last one was simply cut off.
        */}
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          className="-mx-5"
          contentContainerStyle={{ paddingHorizontal: 20, gap: 8 }}
        >
          {statusOptions.map((s) => (
            <TouchableOpacity
              key={s || 'all'}
              onPress={() => setStatusFilter(s)}
              accessibilityRole="button"
              accessibilityLabel={`Show ${s ? (onFarms ? statusLabel(s) : CLUSTER_STATUS[s]?.label ?? s) : 'all'}`}
              accessibilityState={{ selected: statusFilter === s }}
              className={`px-3 py-2 rounded-full border ${
                statusFilter === s ? 'bg-green-500 border-green-500' : 'bg-white border-border'
              }`}
            >
              <Text className={`text-xs font-medium ${statusFilter === s ? 'text-white' : 'text-text-3'}`}>
                {s ? (onFarms ? statusLabel(s) : CLUSTER_STATUS[s]?.label ?? s) : 'All'}
              </Text>
            </TouchableOpacity>
          ))}
        </ScrollView>
      </View>

      {active.isLoading ? (
        <LoadingSpinner />
      ) : active.isError && !active.data ? (
        <ErrorMessage
          message={onFarms
            ? 'No saved farm list is available on this device. Connect once to download assigned farms for offline use.'
            : 'No saved cluster list is available on this device. Connect once to download assigned clusters for offline use.'}
          onRetry={active.refetch}
        />
      ) : onFarms ? (
        <FlatList
          data={farms}
          keyExtractor={(f) => f.appId}
          contentContainerStyle={{ paddingTop: 12, paddingBottom: 32 }}
          refreshControl={
            <RefreshControl
              refreshing={farmsQuery.isRefetching}
              onRefresh={farmsQuery.refetch}
              tintColor="#0D7A3D"
            />
          }
          onEndReached={() =>
            farmsQuery.hasNextPage && !farmsQuery.isFetchingNextPage && farmsQuery.fetchNextPage()
          }
          onEndReachedThreshold={0.4}
          renderItem={({ item }) => (
            <FarmListItem farm={item} onPress={() => openFarm(item.appId)} />
          )}
          ListEmptyComponent={
            <View className="items-center py-16">
              <Text className="text-text-3 text-center px-8">
                {debouncedSearch
                  ? `No farms match “${debouncedSearch}”.`
                  : statusFilter
                    ? `No farms are ${statusLabel(statusFilter).toLowerCase()}.`
                    : 'No farms assigned yet.'}
              </Text>
            </View>
          }
          ListFooterComponent={
            farmsQuery.isFetchingNextPage ? (
              <View className="py-4">
                <LoadingSpinner size="small" />
              </View>
            ) : null
          }
        />
      ) : (
        <>
          {summary && summary.total > 0 && (
            <View className="bg-white px-5 py-3 border-b border-border">
              <View className="flex-row items-center justify-between mb-1.5">
                <Text className="text-sm font-medium text-text">
                  {summary.verified} of {summary.total} clusters verified
                </Text>
                <Text className="text-xs text-text-3">{summary.pending} pending</Text>
              </View>
              <ProgressBar value={summary.verified} max={summary.total} />
            </View>
          )}

          <FlatList
            data={clusters}
            keyExtractor={(c) => c.clusterId}
            contentContainerStyle={{ padding: 16, paddingBottom: 32 }}
            refreshControl={
              <RefreshControl
                refreshing={clustersQuery.isRefetching}
                onRefresh={clustersQuery.refetch}
                tintColor="#0D7A3D"
              />
            }
            renderItem={({ item }) => (
              <ClusterCard
                cluster={item}
                onPress={() =>
                  router.push({ pathname: '/cluster/[clusterId]', params: { clusterId: item.clusterId } })
                }
              />
            )}
            ListEmptyComponent={
              <View className="items-center py-16">
                  <Text className="text-text-3 text-center">
                  {debouncedSearch || statusFilter
                    ? 'No clusters match.'
                    : 'No clusters assigned yet.'}
                </Text>
              </View>
            }
          />
        </>
      )}
    </View>
  );
}
