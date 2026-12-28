import React from 'react';
import { View, ScrollView, TouchableOpacity, RefreshControl } from 'react-native';
import type { ReactNode } from 'react';
import { Leaf, MapTrifold, Package, Receipt, Siren, WifiHigh } from 'phosphor-react-native';
import { Text } from '@/components/ui/typography';
import { useQuery } from '@tanstack/react-query';
import { useRouter, type Href } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { farmsApi } from '@/services/api';
import { useAuthStore } from '@/store/auth.store';
import { SavedFarms, SignInAgain } from '@/components/OfflineStatus';
import { useMyQueue, useOfflineStore } from '@/store/offline.store';
import { Card, StatusBadge, LoadingSpinner, ErrorMessage, SectionHeader } from '@/components/ui';
import type { FarmRegistration } from '@/types';

/*
  Drawn to the prototype: a dark header carrying who they are and a strip
  of figures that SCROLLS rather than four boxes squeezed into one row,
  then the actions they actually start a day from, then today's work, then
  their farms.

  There are five worth showing and a phone is 390dp wide. Four crammed
  into one row gave each about 80dp — enough for a number and a truncated
  word, which is how "In Progress" became unreadable. A horizontal strip
  keeps each one legible and lets a sixth be added later without
  redesigning the row.

  A tile that opens nothing teaches people not to trust the grid. The
  prototype has eight; these are the ones this app can actually carry out
  today. Harvest pickup is here now that the verification service names the
  agent it acts for, so a collection is recorded against whoever stood on
  the farm. Market pickup is still absent until the same is true for it —
  recording a dispatch against the wrong person is worse than not offering
  the button.
*/

function StatPill({ label, value, colour = '#FFFFFF' }: {
  label: string;
  value: number | string;
  colour?: string;
}) {
  return (
    <View
      className="bg-white/10 rounded-xl px-4 py-3 mr-2.5 min-w-[104px]"
      accessible
      accessibilityLabel={`${label}: ${value}`}
    >
      <Text className="text-white/80 text-xs" numberOfLines={1}>{label}</Text>
      <Text className="text-xl font-bold mt-0.5" style={{ color: colour }}>{value}</Text>
    </View>
  );
}

function QuickAction({ icon, label, tone, onPress }: {
  icon: ReactNode;
  label: string;
  tone: 'green' | 'dark' | 'amber' | 'red';
  onPress: () => void;
}) {
  const tones = {
    green: 'bg-green-500',
    dark: 'bg-text',
    amber: 'bg-yellow-500',
    red: 'bg-red-500',
  } as const;
  /* White on amber is 1.9:1. Amber carries dark text instead. */
  const textTone = tone === 'amber' ? 'text-text' : 'text-white';

  return (
    <TouchableOpacity
      onPress={onPress}
      activeOpacity={0.85}
      accessibilityRole="button"
      accessibilityLabel={label}
      className={`${tones[tone]} rounded-2xl px-3 py-4 flex-1 flex-row items-center`}
    >
      <View className="mr-2">{icon}</View>
      <Text className={`${textTone} font-semibold text-sm flex-1`} numberOfLines={2}>
        {label}
      </Text>
    </TouchableOpacity>
  );
}

/*
  No progress bar. It used to read 0, 50 or 100% from the status alone —
  "50% complete" on a farm with one step of eight done, or seven. The list
  does not carry the steps, so the status badge is the whole truth here and
  the farm screen shows the real count.
*/
function FarmCard({ farm, onPress }: { farm: FarmRegistration; onPress: () => void }) {
  return (
    <TouchableOpacity
      onPress={onPress}
      activeOpacity={0.8}
      accessibilityRole="button"
      accessibilityLabel={`${farm.farmName}, ${farm.name}`}
    >
      <Card className="mb-3">
        <View className="flex-row items-start justify-between">
          <View className="flex-1 mr-3">
            <Text className="font-bold text-text" numberOfLines={1}>{farm.farmName}</Text>
            {/*
              The FARMER and what they keep — the prototype's second line.
              It is what tells two farms of one cooperative apart, now that
              every OGFMF farm carries the cooperative's name.
            */}
            <Text className="text-xs text-text-3 mt-0.5" numberOfLines={1}>
              {farm.name}
              {farm.farmType?.length ? ` · ${farm.farmType.join(', ')}` : ''}
              {farm.farmSize ? ` · ${farm.farmSize} ${farm.farmUnit ?? ''}`.trimEnd() : ''}
            </Text>
          </View>
          <StatusBadge status={farm.status} />
        </View>
      </Card>
    </TouchableOpacity>
  );
}

export default function DashboardScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const coordinator = useAuthStore((s) => s.coordinator);
  const { isSyncing, lastSyncAt } = useOfflineStore();
  const { pending: pendingQueue } = useMyQueue();

  const { data, isLoading, refetch, isRefetching } = useQuery({
    queryKey: ['farms'],
    queryFn: () => farmsApi.allPages({ limit: 100 }),
    select: (res) => res.data.data,
  });


  /*
    The dashboard used to run its own sync on mount, a second copy of what
    useNetworkSync does for the whole session. Two pollers meant the queue
    could be drained twice over and only one of them was ever fixed when the
    cold-start case was found. Syncing lives in the hook now.
  */

  const farms = data?.items ?? [];
  const verified = farms.filter((f) => f.status === 'verified').length;
  const inProgress = farms.filter((f) => ['reviewing', 'in_progress'].includes(f.status)).length;
  const awaitingVisit = farms.filter((f) => f.paymentStatus === 'paid' && f.status !== 'verified').length;
  const flagged = farms.filter((f) => f.status === 'flagged').length;
  /*
    Today's work, derived from the caseload itself.

    KYM has no caseload-wide visits endpoint — /visits is per farm — so
    inventing a due date here would be inventing a fact. What is TRUE is
    which farms are still unfinished, and that is the work.
  */
  const unfinished = farms.filter((f) => f.status !== 'verified');

  const go = (href: Href) => () => router.push(href);

  if (isLoading) return <LoadingSpinner />;
  if (!data) {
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
      <View className="bg-green-500 pb-5 px-5" style={{ paddingTop: insets.top + 16 }}>
        <Text className="text-white/80 text-xs font-semibold tracking-wide">FIELD AGENT</Text>
        <Text className="text-white text-xl font-bold mt-0.5" accessibilityRole="header">{coordinator?.name}</Text>
        <Text className="text-white/80 text-xs mt-1">
          {[coordinator?.lga, coordinator?.state].filter(Boolean).join(', ') || 'No area assigned yet'}
        </Text>

        {/*
          Status, not a control. The queue drains itself as soon as there is
          a network — see useNetworkSync — so there is nothing to tap and
          nothing a coordinator has to remember.
        */}
        {pendingQueue.length > 0 && (
          <TouchableOpacity
            onPress={() => router.push('/(tabs)/tasks')}
            activeOpacity={0.8}
            accessibilityRole="button"
            className="mt-3 flex-row items-center bg-white/20 rounded-xl px-3 py-2 self-start"
          >
            <Text className="text-white text-xs font-medium">
              {isSyncing
                ? 'Sending saved work…'
                : `${pendingQueue.length} saved on this phone · sends when online`}
            </Text>
          </TouchableOpacity>
        )}

        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          className="mt-4 -mx-5 px-5"
        >
          {/*
            "Outstanding" was every farm not yet verified — the same list as
            "Still to do" below, and the sum of two of its neighbours.
            Flagged replaces it: it is the one figure here that asks for
            something to be done about it.
          */}
          <StatPill label="Assigned" value={farms.length} />
          <StatPill label="Awaiting visit" value={awaitingVisit} />
          <StatPill label="In review" value={inProgress} colour="#FDEFC2" />
          <StatPill label="Flagged" value={flagged} colour={flagged ? '#FFD4D4' : '#FFFFFF'} />
          <StatPill label="Verified" value={verified} colour="#C3E6D1" />
        </ScrollView>
      </View>

      <View className="px-5 pt-5">
        <SignInAgain />
        <SavedFarms />
        <Text className="font-bold text-text mb-3" accessibilityRole="header">Quick actions</Text>
        <View className="mb-6" style={{ gap: 10 }}>
          <View className="flex-row" style={{ gap: 10 }}>
            <QuickAction icon={<Receipt size={20} weight="fill" color="#fff" />} label="My farms" tone="green" onPress={go('/(tabs)/farms')} />
            <QuickAction icon={<MapTrifold size={20} weight="fill" color="#fff" />} label="Farm map" tone="dark" onPress={go('/map')} />
          </View>
          <View className="flex-row" style={{ gap: 10 }}>
            {/*
              An inspection and an incident are always OF a farm, so these
              open the farm list to choose one — in picking mode, so the
              choice goes straight to the form instead of to the farm
              screen, where the coordinator had to find the button again.
            */}
            <QuickAction icon={<Leaf size={20} weight="fill" color="#1A2332" />} label="Inspection" tone="amber" onPress={go({ pathname: '/(tabs)/farms', params: { pick: 'inspection' } })} />
            <QuickAction icon={<WifiHigh size={20} weight="fill" color="#fff" />} label="Monitoring" tone="green" onPress={go('/(tabs)/monitor')} />
          </View>
          <View className="flex-row" style={{ gap: 10 }}>
            <QuickAction
              icon={<Siren size={20} weight="fill" color="#fff" />}
              label="Report incident"
              tone="red"
              onPress={go({ pathname: '/(tabs)/farms', params: { pick: 'incident' } })}
            />
            <QuickAction icon={<Package size={20} weight="fill" color="#fff" />} label="Harvest pickup" tone="green" onPress={go('/harvest')} />
          </View>

        </View>

        {unfinished.length > 0 && (
          <>
            <SectionHeader
              title="Still to do"
              action="See all"
              onAction={() => router.push('/(tabs)/farms')}
            />
            {unfinished.slice(0, 3).map((farm) => (
              <TouchableOpacity
                key={farm.appId}
                activeOpacity={0.8}
                accessibilityRole="button"
                accessibilityLabel={`${farm.farmName}, ${farm.status === 'reviewing' ? 'verification in progress' : 'not started'}`}
                onPress={() => router.push(`/farm/${farm.appId}`)}
              >
                <Card className="mb-3">
                  <View className="flex-row items-start justify-between">
                    <View className="flex-1 mr-3">
                      <Text className="font-bold text-text text-sm" numberOfLines={1}>
                        {farm.farmName}
                      </Text>
                      <Text className="text-xs text-text-3 mt-0.5" numberOfLines={1}>
                        {farm.status === 'reviewing' ? 'Verification in progress' : 'Not started'}
                        {farm.lga ? ` · ${farm.lga}` : ''}
                      </Text>
                    </View>
                    <StatusBadge status={farm.status} />
                  </View>
                </Card>
              </TouchableOpacity>
            ))}
          </>
        )}

        <SectionHeader
          title="My farms"
          action="See all"
          onAction={() => router.push('/(tabs)/farms')}
        />
        {farms.slice(0, 5).map((farm) => (
          <FarmCard
            key={farm.appId}
            farm={farm}
            onPress={() => router.push(`/farm/${farm.appId}`)}
          />
        ))}

        {farms.length === 0 && (
          <Card>
            <Text className="text-text-3 text-center py-4">No farms assigned yet.</Text>
          </Card>
        )}

        {lastSyncAt && (
          <Text className="text-xs text-text-3 text-center mt-4 mb-6">
            Last synced {new Date(lastSyncAt).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}
          </Text>
        )}
      </View>
    </ScrollView>
  );
}
