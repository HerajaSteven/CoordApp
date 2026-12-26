import React from 'react';
import { Tabs } from 'expo-router';
import { View } from 'react-native';
import type { ReactNode } from 'react';
import { ArrowsClockwise, ChartBar, House, Plant, User } from 'phosphor-react-native';
import { Text, scaled } from '@/components/ui/typography';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useAuthStore } from '@/store/auth.store';
import { useMyQueue } from '@/store/offline.store';
import { Redirect } from 'expo-router';

function TabIcon({ focused, label, icon, count = 0 }: { focused: boolean; label: string; icon: ReactNode; count?: number }) {
  return (
    <View className="items-center justify-center pt-1">
      <View>
        {icon}
        {/* Unsent work, where the coordinator will look for it. */}
        {count > 0 && (
          <View className="absolute -top-1.5 -right-3 bg-red-500 rounded-full min-w-[18px] h-[18px] px-1 items-center justify-center">
            <Text className="text-white text-[10px] font-bold" maxFontSizeMultiplier={1}>
              {count > 99 ? '99+' : count}
            </Text>
          </View>
        )}
      </View>
      <Text
        className={`text-xs mt-0.5 ${focused ? 'text-green-500 font-semibold' : 'text-text-3'}`}
        numberOfLines={1}
      >
        {label}
      </Text>
    </View>
  );
}

export default function TabsLayout() {
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated);
  const insets = useSafeAreaInsets();
  const { pending } = useMyQueue();
  if (!isAuthenticated) return <Redirect href="/(auth)/login" />;

  // Tab bar must clear the system gesture/home indicator on every device
  const tabBarPaddingBottom = Math.max(8, insets.bottom);

  /*
    This was a flat 56. The bar's contents are an emoji and a label —
    both TEXT, both obeying the device's font-scale setting — inside a box
    that did not. Raise "Display size" on an Android phone and the icons
    grow into a bar that has not, so they clip and the labels wrap.

    The prototype never meets this: its nav items are `min-height:52px`
    around their content, and the bar takes whatever height that needs.
    `scaled()` is how a container that must state a height reaches the
    same place — it grows by exactly what the text grew by, and no further
    than the cap in typography.tsx.
  */
  /*
    62 rather than 56 because the labels grew with the type scale — see
    tailwind.config.js. A bar sized for 12dp labels clips 14dp ones, and
    the clipping is what the last build was reported as.
  */
  const tabBarHeight = scaled(62) + tabBarPaddingBottom;

  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarStyle: {
          backgroundColor: '#FFFFFF',
          borderTopColor: '#E8EDF3',
          borderTopWidth: 1,
          height: tabBarHeight,
          paddingBottom: tabBarPaddingBottom,
        },
        tabBarShowLabel: false,
      }}
    >
      <Tabs.Screen
        name="index"
        options={{
          tabBarAccessibilityLabel: 'Home',
          tabBarIcon: ({ focused }) => <TabIcon focused={focused} label="Home" icon={<House size={20} weight={focused ? "fill" : "regular"} color={focused ? "#0D7A3D" : "#5B6778"} />} />,
        }}
      />
      <Tabs.Screen
        name="farms"
        options={{
          tabBarAccessibilityLabel: 'Farms',
          tabBarIcon: ({ focused }) => <TabIcon focused={focused} label="Farms" icon={<Plant size={20} weight={focused ? "fill" : "regular"} color={focused ? "#0D7A3D" : "#5B6778"} />} />,
        }}
      />
      <Tabs.Screen
        name="monitor"
        options={{
          tabBarAccessibilityLabel: 'Monitor',
          tabBarIcon: ({ focused }) => <TabIcon focused={focused} label="Monitor" icon={<ChartBar size={20} weight={focused ? "fill" : "regular"} color={focused ? "#0D7A3D" : "#5B6778"} />} />,
        }}
      />
      <Tabs.Screen
        name="tasks"
        options={{
          /* The screen is the offline queue; "Tasks" promised a to-do list. */
          tabBarAccessibilityLabel: pending.length ? `Sync, ${pending.length} waiting to send` : 'Sync',
          tabBarIcon: ({ focused }) => <TabIcon focused={focused} label="Sync" count={pending.length} icon={<ArrowsClockwise size={20} weight={focused ? "fill" : "regular"} color={focused ? "#0D7A3D" : "#5B6778"} />} />,
        }}
      />
      <Tabs.Screen
        name="profile"
        options={{
          tabBarAccessibilityLabel: 'Profile',
          tabBarIcon: ({ focused }) => <TabIcon focused={focused} label="Profile" icon={<User size={20} weight={focused ? "fill" : "regular"} color={focused ? "#0D7A3D" : "#5B6778"} />} />,
        }}
      />
    </Tabs>
  );
}
