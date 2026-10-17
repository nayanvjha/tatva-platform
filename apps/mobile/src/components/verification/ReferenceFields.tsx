import { VERIFICATION_LIMITS } from '@tatva/contracts';
import { StyleSheet, View } from 'react-native';
import { color, radius, size, space } from '@/theme';
import { PhoneField } from '../PhoneField';
import { Text } from '../Text';
import { TextField } from '../TextField';
import { VERIFICATION_COPY as C } from './copy';

/** One reference as typed: the phone is the 10-digit national number PhoneField keeps. */
export interface ReferenceDraft {
  name: string;
  phone: string;
  relation: string;
}

export type ReferenceField = keyof ReferenceDraft;
export type ReferenceErrors = Partial<Record<ReferenceField, string>>;

export const EMPTY_REFERENCE: ReferenceDraft = { name: '', phone: '', relation: '' };

const MOBILE = /^[6-9][0-9]{9}$/;

/** Whether a reference has anything typed (an untouched one is "missing", not "wrong"). */
export const referenceStarted = (r: ReferenceDraft) =>
  !!(r.name.trim() || r.phone || r.relation.trim());

/**
 * The reference rules of SRS §14.5 and D-P7-10, as the main sheet words them: name 2 to 60,
 * relation 2 to 40, a 10-digit Indian mobile, never the applicant's own number, and two
 * different people. `touched` limits the errors to fields already left (validate on blur);
 * pass every field at submit. Empty fields are left to the submit summary.
 */
export function referenceProblems(
  refs: ReferenceDraft[],
  ownPhone: string | null,
  touched: (index: number, field: ReferenceField) => boolean = () => true,
): ReferenceErrors[] {
  return refs.map((r, i) => {
    const out: ReferenceErrors = {};
    const name = r.name.trim();
    const relation = r.relation.trim();
    if (touched(i, 'name') && name && name.length < VERIFICATION_LIMITS.reference_name_min) {
      out.name = C.referenceNameShort;
    }
    if (touched(i, 'relation') && relation && relation.length < VERIFICATION_LIMITS.relation_min) {
      out.relation = C.referenceRelationShort;
    }
    if (touched(i, 'phone') && r.phone) {
      if (!MOBILE.test(r.phone)) out.phone = C.referencePhoneFormat;
      else if (ownPhone && r.phone === ownPhone.replace(/\D/g, '').slice(-10)) {
        out.phone = C.referenceOwnNumber;
      } else if (refs.slice(0, i).some((o) => o.phone === r.phone)) {
        out.phone = C.referenceSameTwice;
      }
    }
    return out;
  });
}

/**
 * ReferenceFields (pro-verification x-fieldset): "Reference N", an optional reason line (a
 * reference sent back), then Name, Mobile number (PhoneField with the counsel helper, D-P7-30)
 * and "How do they know your work?", 16 apart, each 52 high. `missing` draws the danger
 * outline after a submit with gaps. The group is named "Reference N". The typed number is
 * shown only while typing; after submit nothing is shown back.
 */
export function ReferenceFields({
  index,
  value,
  onChange,
  onBlurField,
  errors = {},
  reason,
  missing = false,
  disabled = false,
}: {
  /** 1-based, as the sheet numbers them. */
  index: number;
  value: ReferenceDraft;
  onChange: (next: ReferenceDraft) => void;
  onBlurField?: (field: ReferenceField) => void;
  errors?: ReferenceErrors;
  reason?: string;
  missing?: boolean;
  disabled?: boolean;
}) {
  const legend = `Reference ${index}`;
  return (
    <View
      accessibilityLabel={legend}
      testID={`reference-${index}`}
      style={[styles.set, missing && styles.missing]}
    >
      <Text variant="label" accessibilityRole="header">
        {legend}
      </Text>
      {reason ? (
        <Text variant="small" tone="secondary">
          {reason}
        </Text>
      ) : null}
      <TextField
        label={C.referenceName}
        testID={`reference-${index}-name`}
        value={value.name}
        placeholder={C.referenceNamePlaceholder}
        maxLength={VERIFICATION_LIMITS.reference_name_max}
        autoCapitalize="words"
        textContentType="name"
        disabled={disabled}
        error={errors.name}
        onChangeText={(name) => onChange({ ...value, name })}
        onBlur={() => onBlurField?.('name')}
      />
      <PhoneField
        label={C.referencePhone}
        testID={`reference-${index}-phone`}
        value={value.phone}
        placeholder={C.referencePhonePlaceholder}
        helper={C.referencePhoneHelper}
        disabled={disabled}
        error={errors.phone}
        onChangeText={(phone) => onChange({ ...value, phone })}
        onBlur={() => onBlurField?.('phone')}
      />
      <TextField
        label={C.referenceRelation}
        testID={`reference-${index}-relation`}
        value={value.relation}
        placeholder={C.referenceRelationPlaceholder}
        maxLength={VERIFICATION_LIMITS.relation_max}
        disabled={disabled}
        error={errors.relation}
        onChangeText={(relation) => onChange({ ...value, relation })}
        onBlur={() => onBlurField?.('relation')}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  set: { gap: space[16] },
  missing: {
    borderWidth: size.indicator,
    borderColor: color.borderError,
    borderRadius: radius.tile,
    padding: space[8],
    margin: -space[8],
  },
});
