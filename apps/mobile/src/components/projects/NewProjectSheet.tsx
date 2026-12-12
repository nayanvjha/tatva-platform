import { router } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { ApiError } from '@/lib/api';
import { useOfflineGate } from '@/lib/connection';
import { SPINE_COPY, spineApi } from '@/lib/project-spine';
import { space } from '@/theme';
import { Button } from '../Button';
import { BottomSheet } from '../Overlays';
import { Banner } from '../States';
import { TextField } from '../TextField';

/**
 * G-10 screen 020: "New project", the sheet behind the Projects/Spine screen's "+". Name only
 * (required, 80 characters, `HomeProjectName`); the beginner requirements/brief/design fields
 * stay unset here and are filled later through the plan conversation, so this sheet never invents
 * fields `POST /home-projects` does not store. States: empty name blocks Create (the reason shows
 * once the field has been touched and emptied, not before a first press, same as Save to board's
 * C-04 "New board" row); offline disables Create with the shared A-15 reason; a failed create
 * shows a banner and keeps the sheet open with the name kept; success closes the sheet and opens
 * the new project's hub. `onCreated` runs just before the navigation, so a caller still mounted
 * when the member comes back (the Projects list) can refetch instead of showing a stale list.
 */
export function useNewProject(onCreated?: () => void) {
  const [visible, setVisible] = useState(false);
  const [name, setName] = useState('');
  const [touched, setTouched] = useState(false);
  const [creating, setCreating] = useState(false);
  const [failedText, setFailedText] = useState<string | null>(null);
  const gate = useOfflineGate();

  const open = () => {
    setVisible(true);
    setName('');
    setTouched(false);
    setFailedText(null);
  };
  const close = () => {
    if (creating) return;
    setVisible(false);
  };

  const trimmed = name.trim();
  const nameError = touched && trimmed.length === 0 ? SPINE_COPY.projectNameEmpty : null;

  const submit = async () => {
    if (trimmed.length === 0) {
      setTouched(true);
      return;
    }
    setCreating(true);
    setFailedText(null);
    try {
      const project = await spineApi.create(trimmed);
      setCreating(false);
      setVisible(false);
      onCreated?.();
      router.push(`/home-projects/${project.id}` as never);
    } catch (e) {
      setCreating(false);
      // DESIGN_LIMIT_REACHED (`limits.home_projects.projects_per_user`): retrying cannot help,
      // so this gets its own line rather than the generic "try again".
      setFailedText(
        e instanceof ApiError && e.code === 'DESIGN_LIMIT_REACHED'
          ? SPINE_COPY.createLimitReached(Number(e.details.limit ?? 20))
          : SPINE_COPY.createFailed,
      );
    }
  };

  const sheet = (
    <BottomSheet
      visible={visible}
      onClose={close}
      title={SPINE_COPY.newProject}
      dismissible={!creating}
    >
      <View style={styles.body}>
        {failedText ? <Banner tone="danger" title={failedText} /> : null}
        <TextField
          testID="new-project-name"
          label={SPINE_COPY.projectName}
          value={name}
          onChangeText={(t) => {
            setName(t);
            setTouched(true);
          }}
          maxLength={80}
          error={nameError}
          autoFocus
        />
        <Button
          testID="new-project-create"
          label={SPINE_COPY.create}
          loading={creating}
          loadingLabel={SPINE_COPY.creating}
          disabled={gate.disabled || trimmed.length === 0}
          reason={gate.disabled ? gate.reason : undefined}
          onPress={() => void submit()}
        />
      </View>
    </BottomSheet>
  );

  return { open, sheet };
}

const styles = StyleSheet.create({
  body: { gap: space[16] },
});
