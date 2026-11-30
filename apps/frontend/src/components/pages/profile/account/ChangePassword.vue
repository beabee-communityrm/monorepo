<template>
  <UForm ref="formRef" :schema="schema" :state="state" @submit="handleSubmit">
    <AppSectionCard
      icon="i-lucide-lock"
      :title="t('accountPage.loginDetail-nuxt')"
    >
      <UFormField
        v-if="hasPassword"
        :label="t('form.currentPassword')"
        required
        name="currentPassword"
      >
        <UInput
          v-model="state.currentPassword"
          type="password"
          autocomplete="current-password"
          class="w-full"
        />
      </UFormField>

      <UFormField
        :label="t('form.newPassword')"
        required
        name="password"
        :help="t('form.passwordInfo-nuxt')"
      >
        <UInput
          v-model="state.password"
          :type="showPassword ? 'text' : 'password'"
          autocomplete="new-password"
          class="w-full"
        >
          <template #trailing>
            <UButton
              type="button"
              variant="link"
              color="neutral"
              size="sm"
              :icon="showPassword ? 'i-lucide-eye' : 'i-lucide-eye-off'"
              :aria-label="
                showPassword
                  ? t('actions.hidePassword')
                  : t('actions.showPassword')
              "
              @click="toggleShowPassword"
            />
          </template>
        </UInput>
      </UFormField>

      <UFormField
        :label="t('form.newPasswordConfirm')"
        required
        name="confirmPassword"
      >
        <UInput
          v-model="state.confirmPassword"
          :type="showConfirmPassword ? 'text' : 'password'"
          autocomplete="new-password"
          class="w-full"
        >
          <template #trailing>
            <UButton
              type="button"
              variant="link"
              color="neutral"
              size="sm"
              :icon="showConfirmPassword ? 'i-lucide-eye' : 'i-lucide-eye-off'"
              :aria-label="
                showConfirmPassword
                  ? t('actions.hidePassword')
                  : t('actions.showPassword')
              "
              @click="toggleShowConfirmPassword"
            />
          </template>
        </UInput>
      </UFormField>

      <div class="flex items-center gap-2">
        <UButton
          v-if="state.password || state.confirmPassword"
          type="button"
          variant="outline"
          color="neutral"
          @mousedown.prevent
          @click="handleCancel"
        >
          {{ t('actions.cancel') }}
        </UButton>
        <UButton type="submit" loading-auto>
          {{ t('actions.changePassword') }}
        </UButton>
      </div>
    </AppSectionCard>
  </UForm>
</template>
<script lang="ts" setup>
import { LOGIN_CODES, isPassword } from '@beabee/beabee-common';
import { AppSectionCard } from '@beabee/vue';

import { computed, reactive, ref, useTemplateRef } from 'vue';
import { useI18n } from 'vue-i18n';
import { z } from 'zod';

import { useApiSubmit } from '#composables/useApiSubmit';
import { currentUser } from '#store';
import { client } from '#utils/api';

const { t } = useI18n();

const state = reactive({
  currentPassword: '',
  password: '',
  confirmPassword: '',
});
// A snapshot, as a failed attempt answers 401, which clears currentUser
const hasPassword = ref(!!currentUser.value?.hasPassword);
const showPassword = ref(false);
const showConfirmPassword = ref(false);

function toggleShowPassword() {
  showPassword.value = !showPassword.value;
}
function toggleShowConfirmPassword() {
  showConfirmPassword.value = !showConfirmPassword.value;
}

function isValidPassword(value: string): boolean {
  return !value || isPassword(value);
}

const formRef = useTemplateRef('formRef');

// Deliberately no `v.nonEmpty(...)` "required" check here. The fields are initially
// empty so validating "required" the moment the user focuses and blurs the field
//  — even if they haven't typed anything at all — means showing an error for a
// field/form they are choosing not to fill out. (This is opposed to AccountForm.vue
// where the fields are pre-filled with the user's current data, so it's
// appropriate to validate "required" immediately.) Required-ness is instead checked
//  manually in handleSubmit below, only at actual submit time.
const schema = computed(() =>
  z
    .object({
      currentPassword: z.string(),
      password: z
        .string()
        .refine(isValidPassword, { error: t('form.errors.password.password') }),
      confirmPassword: z.string(),
    })
    .refine(
      (input) =>
        !input.confirmPassword || input.password === input.confirmPassword,
      {
        error: t('form.errors.confirmPassword.sameAs'),
        path: ['confirmPassword'],
      }
    )
);

const { submit: doSubmit } = useApiSubmit(
  async () => {
    await client.contact.update('me', {
      password: state.password,
      ...(hasPassword.value && { currentPassword: state.currentPassword }),
    });
    hasPassword.value = true;
    state.currentPassword = '';
    state.password = '';
    state.confirmPassword = '';
    formRef.value?.clear();
  },
  {
    successMessage: () => t('accountPage.savedPassword'),
    errorMessages: () => ({
      [LOGIN_CODES.LOGIN_FAILED]: t('form.errors.currentPassword.invalid'),
    }),
  }
);

async function handleSubmit() {
  if (
    (hasPassword.value && !state.currentPassword) ||
    !state.password ||
    !state.confirmPassword
  ) {
    formRef.value?.setErrors([
      ...(hasPassword.value && !state.currentPassword
        ? [
            {
              name: 'currentPassword',
              message: t('form.errors.password.required'),
            },
          ]
        : []),
      ...(!state.password
        ? [{ name: 'password', message: t('form.errors.password.required') }]
        : []),
      ...(!state.confirmPassword
        ? [
            {
              name: 'confirmPassword',
              message: t('form.errors.confirmPassword.required'),
            },
          ]
        : []),
    ]);
    return;
  }

  await doSubmit();
}

function handleCancel() {
  state.currentPassword = '';
  state.password = '';
  state.confirmPassword = '';
  formRef.value?.clear();
}
</script>
