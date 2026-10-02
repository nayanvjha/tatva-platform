import type { Href } from 'expo-router';
import { router, useFocusEffect } from 'expo-router';
import { useCallback } from 'react';
import type { ReactNode } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Button } from '@/components/Button';
import { Card } from '@/components/Display';
import { Row, Stack } from '@/components/Layout';
import { Banner, ErrorState, Skeleton } from '@/components/States';
import { TaskScreen } from '@/components/TaskScreen';
import { Text } from '@/components/Text';
import { MISSING_LABEL, MISSING_LATER, useProfessional } from '@/lib/professional';
import { color, radius, size, space } from '@/theme';

function Section({
  title,
  edit,
  empty,
  children,
}: {
  title: string;
  edit: Href;
  empty?: boolean;
  children?: ReactNode;
}) {
  return (
    <Stack gap={8}>
      <Row justify="space-between">
        <Text variant="label">{title}</Text>
        <Pressable accessibilityRole="link" hitSlop={space[8]} onPress={() => router.push(edit)}>
          <Text variant="label" tone="link">
            {empty ? 'Add' : 'Edit'}
          </Text>
        </Pressable>
      </Row>
      {empty ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Add ${title.toLowerCase()}`}
          style={styles.dashed}
          onPress={() => router.push(edit)}
        >
          <Text variant="small" tone="secondary">
            Add
          </Text>
        </Pressable>
      ) : (
        children
      )}
    </Stack>
  );
}

/**
 * P-07 Profile preview (04 P-07): the profile as homeowners will see it once verified, with an
 * edit link per section and the named items still missing. Cover photo and projects arrive in
 * P5 and P6.
 */
export default function PreviewStep() {
  const { pro, error, reload, loading } = useProfessional();
  useFocusEffect(useCallback(() => reload(), [reload]));
  return (
    <TaskScreen
      title="Your profile"
      footer={<Button label="Done" onPress={() => router.replace('/home')} />}
    >
      <Banner
        tone="info"
        title="Preview: only you can see this."
        message="Your profile goes public when you're verified."
      />
      {error ? (
        <ErrorState
          title="We couldn't load your preview."
          message="Your details are saved. Try again."
          onRetry={reload}
        />
      ) : loading || !pro ? (
        <Skeleton lines={8} />
      ) : (
        <Stack gap={24}>
          <Card>
            <Text variant="title3">{pro.display_name}</Text>
            {pro.business_name ? (
              <Text variant="body" tone="secondary">
                {pro.business_name}
              </Text>
            ) : null}
            {pro.headline ? <Text variant="body">{pro.headline}</Text> : null}
          </Card>
          <Section title="What you do" edit="/onboarding/pro/category?from=preview">
            <Text variant="body">{pro.categories.map((c) => c.name).join(', ')}</Text>
            <Text variant="small" tone="secondary">
              {[
                pro.years_experience != null
                  ? `${pro.years_experience} ${pro.years_experience === 1 ? 'year' : 'years'} of experience`
                  : null,
                pro.team_size != null ? `Team of ${pro.team_size}` : null,
              ]
                .filter(Boolean)
                .join(' · ')}
            </Text>
          </Section>
          <Section
            title="Where you work"
            edit="/onboarding/pro/area?from=preview"
            empty={pro.localities.length === 0}
          >
            <Text variant="body">
              {pro.localities.length >= 26
                ? 'All of Gurugram'
                : pro.localities.map((l) => l.name).join(', ')}
            </Text>
          </Section>
          <Section
            title="Services"
            edit="/onboarding/pro/services?from=preview"
            empty={pro.services.length === 0}
          >
            <Text variant="body">{pro.services.map((s) => s.name).join(', ')}</Text>
          </Section>
          <Section title="About" edit="/pro/profile" empty={!pro.bio}>
            <Text variant="body">{pro.bio}</Text>
          </Section>
          {pro.profile_missing_items.length > 0 ? (
            <Stack gap={8}>
              <Text variant="label">Still to do</Text>
              <View>
                {pro.profile_missing_items.map((item) => (
                  <Text key={item} variant="body">
                    {MISSING_LABEL[item]}
                    {MISSING_LATER[item] ? (
                      <Text variant="small" tone="secondary">{` ${MISSING_LATER[item]}`}</Text>
                    ) : null}
                  </Text>
                ))}
              </View>
            </Stack>
          ) : null}
        </Stack>
      )}
    </TaskScreen>
  );
}

const styles = StyleSheet.create({
  dashed: {
    borderWidth: size.hairline,
    borderStyle: 'dashed',
    borderColor: color.borderDefault,
    borderRadius: radius.tile,
    padding: space[16],
    alignItems: 'center',
  },
});
