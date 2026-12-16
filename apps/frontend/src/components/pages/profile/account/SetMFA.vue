<!--
  # SetMFA
  This component is used to set up MFA for the member, via a two-step
  enable-MFA modal (scan QR code, then verify the code) and a separate
  disable-MFA modal.

  ## Props
  - `profileQuery` (LazyQuery): The member with their profile.
  - `mfaQuery` (LazyQuery): The member's multi-factor authentication.

  ## Possible improvements
  - Add support for other MFA types (e.g. SMS)

-->

<template>
  <AppSectionCard
    icon="i-lucide-shield-check"
    :title="t('accountPage.mfa.title-nuxt')"
    :description="t('accountPage.mfa.description')"
  >
    <div v-if="loaded" class="flex items-start justify-between gap-4">
      <div class="space-y-1">
        <p class="font-medium">
          {{
            isEnabled
              ? t('accountPage.mfa.statusEnabled.title')
              : t('accountPage.mfa.statusDisabled.title')
          }}
        </p>
        <p class="text-muted">
          {{
            isEnabled
              ? t('accountPage.mfa.statusEnabled.description')
              : t('accountPage.mfa.statusDisabled.description')
          }}
        </p>
      </div>
      <USwitch
        :model-value="isEnabled"
        :aria-label="t('accountPage.mfa.title-nuxt')"
        @update:model-value="onSwitchToggle"
      />
    </div>
    <LoadError v-else-if="failed" :retry="retry" />
    <AppFormSkeleton v-else :rows="1" />
  </AppSectionCard>

  <UModal
    :open="showDisableModal"
    :ui="{ header: 'min-h-[3rem]', close: 'top-2' }"
    @update:open="(open: boolean) => !open && closeDisableModal()"
    @after:leave="onDisableModalAfterLeave"
  >
    <template #body>
      <div class="flex flex-col gap-6">
        <div class="space-y-2">
          <h2>
            {{ t('accountPage.mfa.confirmDelete.title-nuxt') }}
          </h2>
          <p class="text-muted">
            {{ t('accountPage.mfa.confirmDelete.descDetail') }}
          </p>
        </div>
        <UFormField
          :label="t('accountPage.mfa.confirmDelete.descToken-nuxt')"
          :error="
            disableError ? t('accountPage.mfa.result.invalidCode') : undefined
          "
        >
          <AppCodeInput
            v-model="disableToken"
            :error="disableError"
            class="justify-start"
            autofocus
          />
        </UFormField>

        <AppModalActions
          :cancel-label="t('accountPage.mfa.confirmDelete.keepEnabled')"
          :confirm-label="t('accountPage.mfa.confirmDelete.remove')"
          confirm-color="error"
          :confirm-disabled="!isCodeComplete(disableToken)"
          :confirm-loading="disabling"
          @cancel="closeDisableModal"
          @confirm="handleDisableClick"
        />
      </div>
    </template>
  </UModal>

  <UModal
    :open="showEnableModal"
    :title="t('accountPage.mfa.modalTitle-nuxt')"
    :description="
      t('accountPage.mfa.stepIndicator', {
        step: enableStep === 'scan' ? 1 : 2,
        total: 2,
      })
    "
    @update:open="(open: boolean) => !open && closeEnableModal()"
    @after:leave="onEnableModalAfterLeave"
  >
    <template #body>
      <div class="flex flex-col gap-6">
        <div class="flex gap-1">
          <div class="h-1 flex-1 rounded-full bg-primary" />
          <div
            class="h-1 flex-1 rounded-full"
            :class="enableStep === 'verify' ? 'bg-primary' : 'bg-elevated'"
          />
        </div>

        <div class="flex flex-col items-center gap-6 text-center">
          <div class="space-y-1">
            <h3 id="mfa-step-title" class="font-medium">
              {{ stepContent[enableStep].title }}
            </h3>
            <p id="mfa-step-desc" class="text-muted">
              {{ stepContent[enableStep].desc }}
            </p>
          </div>

          <!-- Scan QR code step -->
          <div v-if="enableStep === 'scan'" class="flex w-full flex-col gap-6">
            <div class="flex flex-col gap-4">
              <div
                v-if="totpUrl"
                class="mx-auto rounded-2xl border border-default bg-white p-3 shadow-sm"
              >
                <div class="w-60">
                  <AppQRCode :qr-data="totpUrl" />
                </div>
              </div>

              <div>
                <UButton
                  variant="link"
                  color="primary"
                  size="xs"
                  icon="i-lucide-key-round"
                  @click="toggleSecret"
                >
                  {{
                    showSecret
                      ? t('accountPage.mfa.secretInput.toggleHide')
                      : t('accountPage.mfa.secretInput.toggleShow')
                  }}
                </UButton>

                <div v-if="showSecret" class="mt-2">
                  <UFormField>
                    <UInput
                      :model-value="formattedTotpSecret"
                      readonly
                      class="w-full font-mono"
                    >
                      <template #trailing>
                        <AppCopyIconButton :text="totpSecret.base32" />
                      </template>
                    </UInput>
                  </UFormField>
                </div>
              </div>
            </div>
          </div>

          <!-- Verify code step -->
          <div v-else class="flex w-full flex-col gap-6">
            <UFormField
              :error="
                enableError
                  ? t('accountPage.mfa.result.invalidCode')
                  : undefined
              "
            >
              <AppCodeInput
                v-model="enableToken"
                :error="enableError"
                class="justify-center"
                aria-labelledby="mfa-step-title"
                aria-describedby="mfa-step-desc"
                autofocus
              />
            </UFormField>
          </div>
        </div>

        <AppModalActions
          v-if="enableStep === 'scan'"
          :cancel-label="t('actions.cancel')"
          :confirm-label="t('actions.next')"
          @cancel="closeEnableModal"
          @confirm="enableStep = 'verify'"
        />
        <AppModalActions
          v-else
          :cancel-label="t('actions.back')"
          :confirm-label="t('accountPage.mfa.validateButton.label-nuxt')"
          :confirm-disabled="!isCodeComplete(enableToken)"
          :confirm-loading="enabling"
          @cancel="resetEnableState"
          @confirm="handleEnableClick"
        />
      </div>
    </template>
  </UModal>
</template>

<script lang="ts" setup>
import {
  CONTACT_MFA_TYPE,
  type GetContactDataWith,
  type GetContactMfaData,
  GetContactWith,
  LOGIN_CODES,
} from '@beabee/beabee-common';
import { UnauthorizedError } from '@beabee/client';
import {
  AppCodeInput,
  AppCopyIconButton,
  AppFormSkeleton,
  AppModalActions,
  AppQRCode,
  AppSectionCard,
  addNotification,
  isCodeComplete,
} from '@beabee/vue';

import { Secret, TOTP } from 'otpauth';
import { computed, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';

import LoadError from '#components/LoadError.vue';
import { generalContent } from '#store/index';
import type { LazyQuery } from '#type';
import type { SetMfaTotpIdentity } from '#type/set-mfa-totp-identity';
import { client } from '#utils/api';

const { t } = useI18n();

/** Used to show/hide the enable-MFA modal */
const showEnableModal = ref(false);

/** Used to show/hide the disable-MFA modal */
const showDisableModal = ref(false);

/** Is multi factor authentication enabled? */
const isEnabled = ref(false);

/** Which step of the enable-MFA modal is showing */
const enableStep = ref<'scan' | 'verify'>('scan');

/** Title and description shown above each enable-MFA step's content */
const stepContent = computed(() => ({
  scan: {
    title: t('accountPage.mfa.scan.title-nuxt'),
    desc: t('accountPage.mfa.scan.desc-nuxt'),
  },
  verify: {
    title: t('accountPage.mfa.enterCode.title-nuxt'),
    desc: t('accountPage.mfa.enterCode.desc-nuxt'),
  },
}));

/** Whether the manual-entry secret code is expanded */
const showSecret = ref(false);

/** Toggle the manual-entry secret code's visibility */
const toggleSecret = () => {
  showSecret.value = !showSecret.value;
};

/** Token entered to verify totp when enabling MFA, one digit per box */
const enableToken = ref<(number | undefined)[]>([]);

/** Loading state while confirming the enable-2FA code */
const enabling = ref(false);

/** Shown when the server rejects the entered enable token */
const enableError = ref(false);

/** Props for SetMFA */
export interface SetMFAProps {
  /** The member with their profile, for the authenticator app's label */
  profileQuery: LazyQuery<GetContactDataWith<GetContactWith.Profile>>;
  /** The member's multi-factor authentication, or null without it */
  mfaQuery: LazyQuery<GetContactMfaData | null>;
}

const props = defineProps<SetMFAProps>();

/** Authenticator app url to scan (otpauth://totp/...) */
const totpUrl = ref<string | undefined>(undefined);

/** Information about the app totp is set up for */
const totpIdentity = ref<SetMfaTotpIdentity>({
  issuer: undefined,
  label: undefined,
});

/** Secret used to generate totp */
const totpSecret = ref(new Secret());

/** Secret, displayed in groups of 4 characters for readability */
const formattedTotpSecret = computed(() =>
  totpSecret.value.base32.match(/.{1,4}/g)?.join('-')
);

/** Token entered to verify totp when disabling MFA, one digit per box */
const disableToken = ref<(number | undefined)[]>([]);

/** Shown when the server rejects the entered disable token */
const disableError = ref(false);

/** Loading state while confirming the disable-2FA code */
const disabling = ref(false);

/** Called when the status switch is toggled by the user */
const onSwitchToggle = () => {
  if (isEnabled.value) {
    showDisableModal.value = true;
  } else {
    showEnableModal.value = true;
  }
};

/** Called when the enable-MFA modal is closed */
const closeEnableModal = () => {
  showEnableModal.value = false;
};

/** Called after the enable-MFA modal's close transition finishes */
const onEnableModalAfterLeave = () => {
  blurActiveElement();
  resetEnableState();
};

/** Called when the disable-MFA modal is closed */
const closeDisableModal = () => {
  showDisableModal.value = false;
};

/** Called after the disable-MFA modal's close transition finishes */
const onDisableModalAfterLeave = () => {
  blurActiveElement();
  resetDisableState();
};

/**
 * Enable MFA for the contact
 * @returns Was enabling MFA successful?
 */
const enableMfa = async () => {
  try {
    await client.contact.mfa.create('me', {
      secret: totpSecret.value.base32,
      token: enableToken.value.join(''),
      type: CONTACT_MFA_TYPE.TOTP,
    });
  } catch (error) {
    onEnableError(error);
    return false;
  }
  return true;
};

/**
 * Disable MFA for the contact
 * @returns Was disabling MFA successful?
 */
const disableMfa = async () => {
  try {
    await client.contact.mfa.delete('me', {
      type: CONTACT_MFA_TYPE.TOTP,
      token: disableToken.value.join(''),
    });
  } catch (error) {
    onDisableError(error);
    return false;
  }
  isEnabled.value = false;
  await props.mfaQuery.refresh();
  return true;
};

/** Enable MFA and notify the user */
const enableMfaAndNotify = async () => {
  const success = await enableMfa();
  if (!success) {
    return;
  }

  isEnabled.value = true;
  await props.mfaQuery.refresh();
  closeEnableModal();
  addNotification({
    title: t('accountPage.mfa.enabledNotification'),
    variant: 'success',
  });
};

/** Disable MFA and notify the user */
const disableMfaAndNotify = async () => {
  const success = await disableMfa();
  if (!success) {
    return;
  }

  closeDisableModal();

  addNotification({
    title: t('accountPage.mfa.disabledNotification'),
    variant: 'warning',
  });
};

/**
 * Reka UI's Dialog restores focus to whatever opened it (the status switch)
 * once its close transition finishes, leaving it visibly focused. Blur it
 * once that happens.
 */
const blurActiveElement = () => {
  if (document.activeElement instanceof HTMLElement) {
    document.activeElement.blur();
  }
};

/** Called when the disable confirm button is clicked */
const handleDisableClick = async () => {
  if (disabling.value) return;

  disableError.value = false;
  disabling.value = true;
  try {
    await disableMfaAndNotify();
  } finally {
    disabling.value = false;
  }
};

/** Called when the verify step's Confirm button is clicked */
const handleEnableClick = async () => {
  if (enabling.value) return;

  enableError.value = false;
  enabling.value = true;
  try {
    await enableMfaAndNotify();
  } finally {
    enabling.value = false;
  }
};

/** Called when an error occurs while enabling MFA */
const onEnableError = (error: unknown) => {
  if (
    error instanceof UnauthorizedError &&
    error.code === LOGIN_CODES.INVALID_TOKEN
  ) {
    // If server says the token is invalid, show an inline error and let the
    // user retry on the same step
    enableError.value = true;
    return;
  }

  // Unexpected error: close the modal first, since it's teleported above
  // the toast container and would otherwise hide the notification
  closeEnableModal();
  addNotification({
    title: t('accountPage.mfa.createUnknownErrorNotification-nuxt'),
    variant: 'error',
  });
};

/** Called when an error occurs while disabling MFA */
const onDisableError = (error: unknown) => {
  if (
    error instanceof UnauthorizedError &&
    (error.code === LOGIN_CODES.INVALID_TOKEN ||
      error.code === LOGIN_CODES.MISSING_TOKEN)
  ) {
    // If server says the token is invalid, show an inline error
    disableError.value = true;
    return;
  }

  // Unexpected error: close the modal first, since it's teleported above
  // the toast container and would otherwise hide the notification
  closeDisableModal();
  addNotification({
    title: t('accountPage.mfa.deleteUnknownErrorNotification-nuxt'),
    variant: 'error',
  });
};

/** Reset the enable-MFA modal back to its first step */
const resetEnableState = () => {
  enableStep.value = 'scan';
  enableToken.value = [];
  enableError.value = false;
  showSecret.value = false;
};

/** Reset the disable-MFA modal's form state */
const resetDisableState = () => {
  disableToken.value = [];
  disableError.value = false;
};

/** Called when the totp identity changes */
const onTotpIdentityChanged = (newValue: SetMfaTotpIdentity) => {
  totpSecret.value = new Secret();
  const totp = new TOTP({
    issuer: newValue.issuer,
    label: newValue.label,
    secret: totpSecret.value,
  });
  totpUrl.value = totp.toString();
};

/** Whether the contact or their MFA failed to load */
const failed = computed(
  () => props.profileQuery.failed.value || props.mfaQuery.failed.value
);

/** Whether both have loaded */
const loaded = computed(
  () =>
    props.profileQuery.data.value !== undefined &&
    props.mfaQuery.data.value !== undefined
);

/** Loads what failed again; rejects if it still fails */
const retry = () =>
  Promise.all(
    [props.profileQuery, props.mfaQuery]
      .filter((q) => q.failed.value)
      .map((q) => q.retry())
  );

/** Set the TOTP identity from the contact */
watch(
  props.profileQuery.data,
  (data) => {
    if (!data) return;
    totpIdentity.value.issuer =
      generalContent.value.organisationName || 'beabee';
    totpIdentity.value.label = data.email;
  },
  { immediate: true }
);

/** Whether MFA is on, from the loaded MFA */
watch(
  props.mfaQuery.data,
  (data) => {
    if (data !== undefined) {
      isEnabled.value = data?.type === CONTACT_MFA_TYPE.TOTP;
    }
  },
  { immediate: true }
);

/** Watch TOTP identity changes */
watch(totpIdentity, onTotpIdentityChanged, { deep: true, immediate: true });

/** Hide the invalid-code error as soon as the user edits the token again */
watch(disableToken, () => {
  disableError.value = false;
});

/** Hide the invalid-code error as soon as the user edits the token again */
watch(enableToken, () => {
  enableError.value = false;
});
</script>
