import React, { useRef, useState } from 'react';
import {
  View,
  ScrollView,
  KeyboardAvoidingView,
  Platform,
  Alert,
  type TextInput as RNTextInput,
} from 'react-native';
import { Text } from '@/components/ui/typography';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useForm, Controller } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useAuthStore } from '@/store/auth.store';
import { Button, Input } from '@/components/ui';
import { HerajaMark } from '@/components/ui/HerajaMark';
import { getErrorMessage, getLoginErrorMessage } from '@/utils/errors';

const schema = z.object({
  email: z.string().trim().email('Enter a valid email address'),
  password: z.string().min(1, 'Enter your password'),
});
type FormData = z.infer<typeof schema>;

export default function LoginScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const login = useAuthStore((s) => s.login);
  const [loading, setLoading] = useState(false);
  /*
    On the form, not in an alert. An alert has to be dismissed before the
    password can be retyped, and then the reason is gone from the screen.
  */
  const [problem, setProblem] = useState<string | null>(null);
  const passwordRef = useRef<RNTextInput>(null);

  const { control, handleSubmit, formState: { errors } } = useForm<FormData>({
    resolver: zodResolver(schema),
    defaultValues: { email: '', password: '' },
  });

  const onSubmit = async (data: FormData) => {
    setLoading(true);
    setProblem(null);
    try {
      await login(data.email.trim(), data.password);
    } catch (err: unknown) {
      setProblem(getLoginErrorMessage(err));
      setLoading(false);
      return;
    }

    try {
      router.replace('/(tabs)');
    } catch (err: unknown) {
      const msg = getErrorMessage(
        err,
        'Login succeeded, but opening the app failed. Please restart and try again.'
      );
      Alert.alert('Navigation Error', msg);
    } finally {
      setLoading(false);
    }
  };

  return (
    <KeyboardAvoidingView
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      className="flex-1 bg-bg"
    >
      <ScrollView
        contentContainerStyle={{
          flexGrow: 1,
          paddingTop: insets.top,
          paddingBottom: insets.bottom,
        }}
        keyboardShouldPersistTaps="handled"
      >
        <View className="flex-1 justify-center px-6 py-12">
          {/* Header */}
          <View className="items-center mb-10">
            <View
              className="w-16 h-16 bg-green-500 rounded-2xl items-center justify-center mb-4"
              accessibilityElementsHidden
              importantForAccessibility="no-hide-descendants"
            >
              <Text className="text-white text-3xl font-bold">ZC</Text>
            </View>
            <Text className="text-2xl font-bold text-text" accessibilityRole="header">Zimo Field Coordinator</Text>
            <Text className="text-text-3 mt-1 text-center">
              Sign in to see your farms
            </Text>
          </View>

          {/* Form */}
          <View className="gap-4">
            <Controller
              control={control}
              name="email"
              render={({ field: { onChange, value, onBlur } }) => (
                <Input
                  label="Email address"
                  placeholder="coordinator@example.com"
                  keyboardType="email-address"
                  autoCapitalize="none"
                  autoCorrect={false}
                  autoComplete="email"
                  textContentType="username"
                  returnKeyType="next"
                  submitBehavior="submit"
                  onSubmitEditing={() => passwordRef.current?.focus()}
                  value={value}
                  onChangeText={onChange}
                  onBlur={onBlur}
                  error={errors.email?.message}
                />
              )}
            />

            <Controller
              control={control}
              name="password"
              render={({ field: { onChange, value, onBlur } }) => (
                <Input
                  ref={passwordRef}
                  label="Password"
                  secureTextEntry
                  autoComplete="current-password"
                  textContentType="password"
                  returnKeyType="go"
                  onSubmitEditing={handleSubmit(onSubmit)}
                  value={value}
                  onChangeText={onChange}
                  onBlur={onBlur}
                  error={errors.password?.message}
                />
              )}
            />

            {problem ? (
              <View className="bg-red-50 rounded-xl px-3 py-2.5" accessibilityLiveRegion="assertive" accessibilityRole="alert">
                <Text className="text-red-500 text-sm">{problem}</Text>
              </View>
            ) : null}

            <Button
              label="Sign in"
              onPress={handleSubmit(onSubmit)}
              loading={loading}
              fullWidth
              size="lg"
              style={{ marginTop: 8 }}
            />

            {/*
              A coordinator whose application was just approved has an
              account and no password yet. This is how they set one.
            */}
            <Button
              label="First time, or forgot your password?"
              onPress={() => router.push('/(auth)/forgot-password')}
              variant="ghost"
              fullWidth
            />
          </View>

          {/* Footer */}
          <Text className="text-text-3 text-xs text-center mt-8">
            No account? Ask your supervisor.
          </Text>

          {/*
            Whose system this is. A coordinator signing in on a phone
            handed to them at a cooperative office is about to photograph
            somebody's identity document — they are owed the name of the
            platform that will hold it.
          */}
          <View className="mt-6">
            <HerajaMark caption="Powered by Heraja" />
          </View>
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
